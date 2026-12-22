//! OAuth Device Flow authentication for GitHub.
//!
//! Implements the two-step device flow:
//! 1. Request device/user codes from GitHub
//! 2. Frontend polls for authorization status
//!
//! The frontend controls the polling loop via setTimeout.
//! Each poll is a single Tauri command invocation.

use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use super::client::server;
use super::error::GitHubError;
use super::token;
use super::types::{AuthResult, DeviceFlowResponse};

const GITHUB_DEVICE_CODE_URL: &str = "https://github.com/login/device/code";

// TODO: Replace with your registered GitHub OAuth App client_id.
// This is a public identifier (not a secret) and is safe to embed in source.
// Register at: https://github.com/settings/developers -> OAuth Apps -> New OAuth App
const GITHUB_CLIENT_ID: &str = "Ov23lih0tEvsx8CNhNgv";

/// Internal deserialization struct for GitHub's device code response (snake_case).
/// Separate from the IPC `DeviceFlowResponse` which uses camelCase for the frontend.
#[derive(Debug, serde::Deserialize)]
struct GitHubDeviceCodeResponse {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u32,
    interval: u32,
}

/// Internal deserialization struct for the GitHub token endpoint response.
#[derive(Debug, serde::Deserialize)]
struct GitHubTokenResponse {
    access_token: Option<String>,
    #[allow(dead_code)]
    token_type: Option<String>,
    scope: Option<String>,
    error: Option<String>,
}

/// Initiate the GitHub OAuth Device Flow.
///
/// Returns device_code, user_code, and verification_uri for the frontend
/// to display to the user. The user visits the URI and enters the code.
#[tauri::command]
pub async fn github_start_device_flow(
    scopes: Vec<String>,
) -> Result<DeviceFlowResponse, GitHubError> {
    let client = crate::git::cli::http_client();
    let scope_string = scopes.join(" ");

    let resp = client
        .post(GITHUB_DEVICE_CODE_URL)
        .header("Accept", "application/json")
        .form(&[
            ("client_id", GITHUB_CLIENT_ID),
            ("scope", scope_string.as_str()),
        ])
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(GitHubError::OAuthFailed(format!(
            "Device code request failed: {}",
            body
        )));
    }

    let raw: GitHubDeviceCodeResponse = resp
        .json()
        .await
        .map_err(|e| GitHubError::OAuthFailed(format!("Failed to parse response: {}", e)))?;

    Ok(DeviceFlowResponse {
        device_code: raw.device_code,
        user_code: raw.user_code,
        verification_uri: raw.verification_uri,
        expires_in: raw.expires_in,
        interval: raw.interval,
    })
}

/// Poll GitHub for authorization status (single attempt).
///
/// This is NOT a loop -- the frontend controls polling via setTimeout
/// and calls this command once per interval. This avoids long-running
/// Tauri commands and gives the frontend full control over the UX.
///
/// Returns `AuthResult` on success or specific error variants that
/// the frontend uses for control flow:
/// - `AuthorizationPending`: user hasn't authorized yet, keep polling
/// - `SlowDown`: increase polling interval by 5 seconds
/// - `ExpiredToken`: device code expired, need to restart flow
/// - `AccessDenied`: user denied authorization
#[tauri::command]
pub async fn github_poll_auth(
    device_code: String,
    interval: u32,
) -> Result<AuthResult, GitHubError> {
    // The interval parameter is received from the frontend but not used here
    // since this is a single-poll command. The frontend controls the timing.
    let _ = interval;
    let client = crate::git::cli::http_client();
    let (access_token, scope) = granted_token(&client, &device_code).await?;

    // Fetch user info to return username/avatar. Before storing the token:
    // a failure is reported as a failed sign-in and must not leave one behind.
    let (user, _) = token::fetch_github_user(&client, &access_token).await?;

    // Store the token in the keychain (NEVER return it to the frontend)
    token::store_token(&access_token).await?;
    *granted() = None;

    Ok(AuthResult {
        authenticated: true,
        username: Some(user.login),
        avatar_url: Some(user.avatar_url),
        scopes: token::parse_scopes(&scope),
    })
}

/// The last token given: device code, token and scopes. GitHub gives it once, and
/// what comes after can fail and be tried again.
static GRANTED: Mutex<Option<(String, String, String)>> = Mutex::new(None);

fn granted() -> MutexGuard<'static, Option<(String, String, String)>> {
    GRANTED.lock().unwrap_or_else(|e| e.into_inner())
}

/// The token for `device_code` with its scopes, once the user has agreed.
async fn granted_token(
    client: &reqwest::Client,
    device_code: &str,
) -> Result<(String, String), GitHubError> {
    if let Some((device, token, scope)) = granted().as_ref()
        && device == device_code
    {
        return Ok((token.clone(), scope.clone()));
    }

    let resp = client
        .post(server("https://github.com") + "/login/oauth/access_token")
        .header("Accept", "application/json")
        .form(&[
            ("client_id", GITHUB_CLIENT_ID),
            ("device_code", device_code),
            (
                "grant_type",
                "urn:ietf:params:oauth:grant-type:device_code",
            ),
        ])
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    if resp.status().is_server_error() {
        // An outage page, not an answer: worth another try, like no network
        return Err(GitHubError::NetworkError(format!(
            "GitHub answered {}",
            resp.status()
        )));
    }

    let data: GitHubTokenResponse = resp
        .json()
        .await
        .map_err(|e| GitHubError::OAuthFailed(format!("Failed to parse response: {}", e)))?;

    // Check for error responses (control flow for polling)
    if let Some(error) = &data.error {
        return match error.as_str() {
            "authorization_pending" => Err(GitHubError::AuthorizationPending),
            "slow_down" => Err(GitHubError::SlowDown),
            "expired_token" => Err(GitHubError::ExpiredToken),
            "access_denied" => Err(GitHubError::AccessDenied),
            other => Err(GitHubError::OAuthFailed(other.to_string())),
        };
    }

    if let Some(access_token) = data.access_token {
        let scope = data.scope.unwrap_or_default();
        *granted() = Some((device_code.to_string(), access_token.clone(), scope.clone()));
        return Ok((access_token, scope));
    }

    Err(GitHubError::OAuthFailed(
        "No access token in response".to_string(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::github::client::TEST_SERVER;
    use std::io::{BufRead, BufReader, Write};

    /// GitHub gives the token once. Only the path of `/user` can be tried here:
    /// its success would write to the keychain.
    #[tokio::test]
    async fn a_sign_in_survives_a_network_failure_after_the_user_agreed() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let mut paths = Vec::new();
            while paths.len() < 3 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut lines = Vec::new();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    lines.push(line);
                }
                let path = lines[0].split(' ').nth(1).unwrap().to_string();
                if path != "/user" {
                    let used = paths.contains(&path);
                    let body = if used {
                        r#"{"error":"bad_verification_code"}"#
                    } else {
                        r#"{"access_token":"t","scope":"repo"}"#
                    };
                    let head = format!("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {}", body.len());
                    write!(stream, "{head}\r\n\r\n{body}").unwrap();
                }
                paths.push(path); // hangs up on /user
            }
            paths
        });

        TEST_SERVER
            .scope(address, async {
                for _ in 0..2 {
                    let err = github_poll_auth("device".to_string(), 5).await.unwrap_err();
                    assert!(matches!(err, GitHubError::NetworkError(_)), "{err}");
                }
            })
            .await;

        assert_eq!(server.join().unwrap(), ["/login/oauth/access_token", "/user", "/user"]);
    }
}
