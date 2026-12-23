//! Shared authenticated HTTP client for the GitHub REST API.
//!
//! Provides reusable helpers for making authenticated GET requests,
//! parsing pagination Link headers, and extracting rate limit info.
//! All GitHub API modules (pulls, issues, etc.) use these helpers
//! instead of building their own reqwest clients.

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::Serialize;

use super::error::GitHubError;
use super::token;

pub(super) const API: &str = "https://api.github.com";

#[cfg(test)]
tokio::task_local! {
    /// Address that tests answer at instead of GitHub.
    pub(super) static TEST_SERVER: String;
}

/// `address`, except in tests.
pub(super) fn server(address: &str) -> String {
    #[cfg(test)]
    if let Ok(server) = TEST_SERVER.try_with(String::clone) {
        return server;
    }
    address.to_string()
}

/// Make an authenticated GET request to the GitHub REST API.
///
/// Retrieves the OAuth token from the OS keychain, sets required headers,
/// and maps HTTP error statuses to typed `GitHubError` variants.
pub async fn github_get(path: &str) -> Result<reqwest::Response, GitHubError> {
    let access_token = token::get_token().await?;
    let client = crate::git::cli::http_client();

    let url = format!("{}{}", server(API), path);
    let resp = client
        .get(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .header("User-Agent", "FlowForge-Desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    check_response_status(resp).await
}

/// Make an authenticated GET request with query parameters.
///
/// Same as `github_get` but appends query parameters to the request URL.
/// Constructs the query string manually to avoid reqwest feature dependency.
pub async fn github_get_with_params(
    path: &str,
    params: &[(&str, &str)],
) -> Result<reqwest::Response, GitHubError> {
    let query_string: String = params
        .iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("&");

    let url = if query_string.is_empty() {
        format!("{}{}", server(API), path)
    } else {
        format!("{}{}?{}", server(API), path, query_string)
    };

    let access_token = token::get_token().await?;
    let client = crate::git::cli::http_client();

    let resp = client
        .get(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .header("User-Agent", "FlowForge-Desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    check_response_status(resp).await
}

/// The JSON of an answer. A connection that ends halfway is a network failure:
/// the sign-in tries again after one.
pub(super) async fn read_json<T: DeserializeOwned>(resp: reqwest::Response) -> Result<T, GitHubError> {
    let body = resp.bytes().await.map_err(|e| GitHubError::NetworkError(e.to_string()))?;
    serde_json::from_slice(&body).map_err(|e| {
        GitHubError::ApiError(format!("the answer of GitHub could not be understood ({e})"))
    })
}

/// Fetch every page of a list endpoint.
pub async fn github_get_all<T: DeserializeOwned>(path: &str) -> Result<Vec<T>, GitHubError> {
    let mut all = Vec::new();
    let mut page = Some(1);
    while let Some(number) = page {
        let number = number.to_string();
        let params = [("per_page", "100"), ("page", number.as_str())];
        let resp = github_get_with_params(path, &params).await?;
        page = next_page(&resp);
        let items: Vec<T> = read_json(resp).await?;
        all.extend(items);
    }
    Ok(all)
}

/// Number of the page following this response, from its `Link` header.
fn next_page(resp: &reqwest::Response) -> Option<u32> {
    parse_next_page(resp.headers().get("link")?.to_str().ok()?)
}

/// Make an authenticated POST request to the GitHub REST API.
///
/// Uses a 30-second timeout (longer than GET) since write operations
/// may take more time to complete on GitHub's side.
pub async fn github_post<T: Serialize>(path: &str, body: &T) -> Result<reqwest::Response, GitHubError> {
    let access_token = token::get_token().await?;
    let client = crate::git::cli::http_client();

    let url = format!("{}{}", server(API), path);
    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .header("User-Agent", "FlowForge-Desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(body)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    check_response_status(resp).await
}

/// Make an authenticated PUT request to the GitHub REST API.
///
/// Used for operations like merging pull requests.
pub async fn github_put<T: Serialize>(path: &str, body: &T) -> Result<reqwest::Response, GitHubError> {
    let access_token = token::get_token().await?;
    let client = crate::git::cli::http_client();

    let url = format!("{}{}", server(API), path);
    let resp = client
        .put(&url)
        .header("Authorization", format!("Bearer {}", access_token))
        .header("User-Agent", "FlowForge-Desktop")
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(body)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| GitHubError::NetworkError(e.to_string()))?;

    check_response_status(resp).await
}

/// Check the HTTP response status and map errors to GitHubError variants.
pub(super) async fn check_response_status(resp: reqwest::Response) -> Result<reqwest::Response, GitHubError> {
    let status = resp.status();

    if status.is_success() {
        return Ok(resp);
    }

    match status.as_u16() {
        401 => Err(GitHubError::NotAuthenticated),
        // Primary limit: no requests remaining. Secondary limits: a 429, or a
        // 403 that says how long to wait.
        403 | 429 => match rate_limit_wait(&resp) {
            Some(minutes) => Err(GitHubError::RateLimitExceeded(format!(
                "GitHub API rate limit exceeded, try again in {minutes} min"
            ))),
            None => Err(GitHubError::Forbidden(error_text(resp).await)),
        },
        404 => Err(GitHubError::NotFound(error_text(resp).await)),
        405 => Err(GitHubError::MergeNotAllowed(error_text(resp).await)),
        409 => Err(GitHubError::HeadChanged(error_text(resp).await)),
        422 => Err(GitHubError::ValidationFailed(error_text(resp).await)),
        _ => Err(GitHubError::ApiError(error_text(resp).await)),
    }
}

/// Minutes to wait if the response is a rate limit refusal.
fn rate_limit_wait(resp: &reqwest::Response) -> Option<u64> {
    let header = |name: &str| resp.headers().get(name)?.to_str().ok()?.parse::<u64>().ok();
    let seconds = if let Some(seconds) = header("retry-after") {
        seconds
    } else if header("x-ratelimit-remaining") == Some(0) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        header("x-ratelimit-reset").unwrap_or(now).saturating_sub(now)
    } else if resp.status().as_u16() == 429 {
        60 // GitHub asks for at least a minute when it gives no other hint
    } else {
        return None;
    };
    Some(seconds.div_ceil(60).max(1))
}

/// What went wrong, in words. GitHub answers errors with a JSON object holding
/// a `message` and, for validation failures, a list of `errors`.
async fn error_text(resp: reqwest::Response) -> String {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) else {
        // An HTML page from a proxy or an outage is of no use to the user.
        return format!("GitHub answered {status}");
    };

    let details: Vec<String> = json["errors"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|error| {
            let text = |key: &str| error[key].as_str();
            match (error.as_str().or(text("message")), text("field"), text("code")) {
                (Some(message), ..) => Some(message.to_string()),
                (None, Some("head"), Some("invalid")) => {
                    Some("the branch does not exist on GitHub, push it first".to_string())
                }
                (None, Some("base"), Some("invalid")) => {
                    Some("the base branch does not exist on GitHub".to_string())
                }
                (None, Some(field), Some(code)) => {
                    Some(format!("{field} is {}", code.replace('_', " ")))
                }
                _ => None,
            }
        })
        .collect();

    let message = json["message"].as_str().unwrap_or_default();
    match (message, details.is_empty()) {
        ("", true) => format!("GitHub answered {status}"),
        (message, true) => message.to_string(),
        (message, false) => format!("{message}: {}", details.join("; ")),
    }
}

/// Parse the `Link` header from a GitHub API response to extract the next page number.
///
/// GitHub returns pagination info in the format:
/// `<https://api.github.com/...?page=2>; rel="next", <...>; rel="last"`
///
/// Returns `None` if there is no next page.
pub fn parse_next_page(link_header: &str) -> Option<u32> {
    link_header.split(',').find_map(|part| {
        if part.contains(r#"rel="next""#) {
            // Extract URL between < and >
            let url_start = part.find('<')? + 1;
            let url_end = part.find('>')?;
            let url = &part[url_start..url_end];

            // Find page= parameter
            url.split('?')
                .nth(1)?
                .split('&')
                .find(|p| p.starts_with("page="))
                .and_then(|p| p.strip_prefix("page="))
                .and_then(|v| v.parse::<u32>().ok())
        } else {
            None
        }
    })
}

/// Extract rate limit information from response headers.
///
/// Returns `(remaining, limit)` as `(Option<u32>, Option<u32>)`.
#[allow(dead_code)]
pub fn extract_rate_limit(resp: &reqwest::Response) -> (Option<u32>, Option<u32>) {
    let remaining = resp
        .headers()
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u32>().ok());

    let limit = resp
        .headers()
        .get("x-ratelimit-limit")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u32>().ok());

    (remaining, limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn failure(status: u16, headers: &[(&str, &str)], body: &str) -> GitHubError {
        let mut resp = tauri::http::Response::builder().status(status);
        for (name, value) in headers {
            resp = resp.header(*name, *value);
        }
        let resp = resp.body(body.to_string()).unwrap();
        check_response_status(resp.into()).await.unwrap_err()
    }

    /// Only this variant makes the stored token be deleted.
    #[tokio::test]
    async fn only_a_401_means_the_token_is_bad() {
        assert!(matches!(
            failure(401, &[], "").await,
            GitHubError::NotAuthenticated
        ));
        for status in [403, 500, 502, 503] {
            assert!(!matches!(
                failure(status, &[], "").await,
                GitHubError::NotAuthenticated
            ));
        }
    }

    #[tokio::test]
    async fn errors_are_worded_not_raw_json() {
        let body = r#"{"message":"Validation Failed","errors":[
            {"resource":"PullRequest","code":"custom","message":"No commits between main and x"},
            {"resource":"PullRequest","field":"head","code":"invalid"}],
            "documentation_url":"https://docs.github.com"}"#;
        assert_eq!(
            failure(422, &[], body).await.to_string(),
            "Validation failed: Validation Failed: No commits between main and x; \
             the branch does not exist on GitHub, push it first"
        );
        assert_eq!(
            failure(404, &[], r#"{"message":"Not Found"}"#).await.to_string(),
            "Not found: Not Found"
        );
        assert_eq!(
            failure(502, &[], "<html>").await.to_string(),
            "API error: GitHub answered 502 Bad Gateway"
        );
    }

    #[tokio::test]
    async fn every_kind_of_rate_limit_is_recognised() {
        for (status, headers) in [
            (403, &[("x-ratelimit-remaining", "0")][..]),
            (403, &[("retry-after", "30")][..]),
            (429, &[][..]),
        ] {
            assert_eq!(
                failure(status, headers, "{}").await.to_string(),
                "Rate limit exceeded: GitHub API rate limit exceeded, try again in 1 min"
            );
        }
        let remaining = [("x-ratelimit-remaining", "12")];
        assert!(matches!(
            failure(403, &remaining, "{}").await,
            GitHubError::Forbidden(_)
        ));
    }

    #[test]
    fn next_page_is_not_confused_with_per_page() {
        let link = r#"<https://api.github.com/x?per_page=100&page=1>; rel="prev", <https://api.github.com/x?per_page=100&page=3>; rel="next""#;
        assert_eq!(parse_next_page(link), Some(3));
        assert_eq!(parse_next_page(r#"<https://api.github.com/x?page=1>; rel="prev""#), None);
    }
}
