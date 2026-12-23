//! Keychain token storage for GitHub OAuth tokens.
//!
//! Uses the `keyring` crate for cross-platform OS keychain access:
//! - macOS: Keychain
//! - Windows: Credential Manager
//! - Linux: Secret Service (D-Bus)
//!
//! All keyring operations are blocking and run via `spawn_blocking`.
//! The token NEVER leaves Rust -- the frontend only sees AuthResult.

use std::time::Duration;

use super::client::{API, check_response_status, read_json, server};
use super::error::GitHubError;
use super::types::{AuthResult, GitHubUser};

const KEYCHAIN_SERVICE: &str = "com.flowforge.desktop.github";
const KEYCHAIN_USER: &str = "github-oauth-token";

#[cfg(test)]
tokio::task_local! {
    /// Stands in for the keychain in tests; an error is one that cannot be used.
    pub(super) static TEST_KEYCHAIN: std::cell::RefCell<Result<Option<String>, String>>;
}

/// Do `$with` on the keychain of the test, if this is one.
macro_rules! in_tests {
    ($with:expr) => {
        #[cfg(test)]
        if let Ok(done) = TEST_KEYCHAIN.try_with(|kept| {
            kept.borrow_mut().as_mut().map($with).map_err(|e| GitHubError::KeychainError(e.clone()))
        }) {
            return done.and_then(|done| done);
        }
    };
}

/// The place of the token in the OS keychain.
fn entry() -> Result<keyring::Entry, GitHubError> {
    keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).map_err(|e| {
        GitHubError::KeychainError(match e {
            // Looked for once, when the app starts.
            keyring::Error::NoDefaultStore => "There is no keyring to keep the sign-in. Install \
                GNOME Keyring or KWallet, then start FlowForge again"
                .to_string(),
            e => format!("Failed to create entry: {e}"),
        })
    })
}

/// Store an OAuth token in the OS keychain.
pub async fn store_token(token: &str) -> Result<(), GitHubError> {
    in_tests!(|kept| {
        *kept = Some(token.to_string());
        Ok(())
    });
    let token = token.to_string();
    tokio::task::spawn_blocking(move || {
        let entry = entry()?;
        entry
            .set_password(&token)
            .map_err(|e| GitHubError::KeychainError(format!("Failed to store token: {}", e)))?;
        Ok(())
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))?
}

/// Retrieve the OAuth token from the OS keychain.
/// Returns `GitHubError::NotAuthenticated` if no token is stored.
pub async fn get_token() -> Result<String, GitHubError> {
    in_tests!(|kept| kept.clone().ok_or(GitHubError::NotAuthenticated));
    tokio::task::spawn_blocking(|| {
        let entry = entry()?;
        entry.get_password().map_err(|e| match e {
            keyring::Error::NoEntry => GitHubError::NotAuthenticated,
            other => GitHubError::KeychainError(format!("Failed to get token: {}", other)),
        })
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))?
}

/// Delete the OAuth token from the OS keychain.
/// Treats `NoEntry` as success (already deleted).
pub async fn delete_token() -> Result<(), GitHubError> {
    in_tests!(|kept| {
        *kept = None;
        Ok(())
    });
    tokio::task::spawn_blocking(|| {
        let entry = entry()?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()), // Already deleted
            Err(e) => Err(GitHubError::KeychainError(format!(
                "Failed to delete token: {}",
                e
            ))),
        }
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))?
}

/// Split GitHub's comma-separated scope list.
pub fn parse_scopes(list: &str) -> Vec<String> {
    list.split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

/// Fetch the authenticated GitHub user's info from the API.
/// Used to validate tokens and retrieve username/avatar, along with the scopes
/// GitHub reports for the token.
pub async fn fetch_github_user(
    client: &reqwest::Client,
    token: &str,
) -> Result<(GitHubUser, Vec<String>), GitHubError> {
    let resp = client
        .get(server(API) + "/user")
        .header("Authorization", format!("Bearer {}", token))
        .header("User-Agent", "FlowForge-Desktop")
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    let resp = check_response_status(resp).await?;

    let scopes = resp
        .headers()
        .get("x-oauth-scopes")
        .and_then(|v| v.to_str().ok())
        .map(parse_scopes)
        .unwrap_or_default();

    let user: GitHubUser = read_json(resp).await?;
    Ok((user, scopes))
}

/// Check if the user is authenticated and return their info.
/// Validates the stored token against the GitHub API.
/// If GitHub rejects the token, auto-deletes it from the keychain. Any other
/// failure (offline, outage, rate limit) says nothing about the token: it is
/// kept and the error returned.
#[tauri::command]
pub async fn github_get_auth_status() -> Result<AuthResult, GitHubError> {
    let token = match get_token().await {
        Ok(t) => t,
        Err(GitHubError::NotAuthenticated) => {
            return Ok(AuthResult {
                authenticated: false,
                username: None,
                avatar_url: None,
                scopes: vec![],
            });
        }
        Err(e) => return Err(e),
    };

    // Validate token by calling GitHub API
    let client = crate::git::cli::http_client();
    match fetch_github_user(&client, &token).await {
        Ok((user, scopes)) => Ok(AuthResult {
            authenticated: true,
            username: Some(user.login),
            avatar_url: Some(user.avatar_url),
            scopes,
        }),
        Err(GitHubError::NotAuthenticated) => {
            // Token is invalid -- clean up and report not authenticated
            let _ = delete_token().await;
            Ok(AuthResult {
                authenticated: false,
                username: None,
                avatar_url: None,
                scopes: vec![],
            })
        }
        Err(e) => Err(e),
    }
}

/// Sign out by deleting the token from the OS keychain.
#[tauri::command]
pub async fn github_sign_out() -> Result<(), GitHubError> {
    delete_token().await
}

#[cfg(test)]
mod tests {
    use super::parse_scopes;

    #[test]
    fn splits_scopes_from_token_reply_and_header() {
        assert_eq!(parse_scopes("repo,read:org"), ["repo", "read:org"]);
        assert_eq!(parse_scopes("repo, read:org"), ["repo", "read:org"]);
        assert!(parse_scopes("").is_empty());
    }
}
