//! NuGet package info proxy for the NuGet Package Viewer blade.
//!
//! Proxies NuGet API calls through the Rust backend so the frontend
//! never makes direct external HTTP requests (required for strict CSP).

use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use std::time::Duration;

use crate::git::error::GitError;

// ── Types ──────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NugetPackageInfo {
    pub id: String,
    pub version: String,
    pub description: String,
    pub authors: String,
    /// Exported as a TypeScript `number`: Specta refuses to emit `u64` by
    /// default (BigInt precision), but download counts fit comfortably in
    /// `Number.MAX_SAFE_INTEGER`.
    #[specta(type = Number)]
    pub total_downloads: u64,
    pub published: String,
    pub project_url: Option<String>,
    pub license_url: Option<String>,
    pub tags: Vec<String>,
    pub nuget_url: String,
}

// ── Internal API response types ────────────────────────────────────────────

#[derive(Debug, Deserialize)]
struct SearchResponse {
    data: Vec<SearchResult>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchResult {
    id: Option<String>,
    version: Option<String>,
    description: Option<String>,
    authors: Option<serde_json::Value>,
    total_downloads: Option<u64>,
    project_url: Option<String>,
    license_url: Option<String>,
    tags: Option<Vec<String>>,
    #[serde(default)]
    versions: Vec<SearchVersion>,
}

#[derive(Debug, Deserialize)]
struct SearchVersion {
    version: String,
    /// URL of the registration leaf of this version.
    #[serde(rename = "@id")]
    leaf_url: String,
}

#[derive(Debug, Deserialize)]
struct RegistrationLeaf {
    published: Option<String>,
}

impl SearchResult {
    /// Registration leaf of the version the search result describes.
    fn leaf_url(&self) -> Option<&str> {
        let version = self.version.as_deref()?;
        self.versions
            .iter()
            .find(|v| v.version == version)
            .map(|v| v.leaf_url.as_str())
    }
}

// ── Commands ───────────────────────────────────────────────────────────────

fn search_url(package_id: &str) -> String {
    format!("https://azuresearch-usnc.nuget.org/query?q=packageid:{package_id}&prerelease=true&semVerLevel=2.0.0&take=1")
}

/// Fetch NuGet package information by package ID.
///
/// Queries the NuGet Search API and Registration API, returning
/// combined package metadata.
#[tauri::command]
pub async fn fetch_nuget_info(package_id: String) -> Result<NugetPackageInfo, GitError> {
    let client = crate::git::cli::http_client();

    // 1. Search API for package metadata
    let search_url = search_url(&package_id);

    let search_resp = client
        .get(&search_url)
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .map_err(|e| GitError::OperationFailed(format!("NuGet search failed: {}", e)))?;

    if !search_resp.status().is_success() {
        return Err(GitError::OperationFailed(format!(
            "NuGet search returned {}",
            search_resp.status()
        )));
    }

    let search_data: SearchResponse = search_resp
        .json()
        .await
        .map_err(|e| GitError::OperationFailed(format!("NuGet search parse failed: {}", e)))?;

    let pkg = search_data
        .data
        .into_iter()
        .next()
        .ok_or_else(|| GitError::NotFound(format!("NuGet package not found: {}", package_id)))?;

    let leaf_url = pkg.leaf_url().map(str::to_string);
    let id = pkg.id.unwrap_or_else(|| package_id.clone());

    // 2. Registration leaf of that version for its publication date. The
    // registration *index* is no use: it is always gzipped, which the HTTP
    // client is not built to decode, and it is paged.
    let mut published = String::new();
    if let Some(leaf_url) = leaf_url
        && let Ok(resp) = client
            .get(leaf_url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
        && resp.status().is_success()
        && let Ok(leaf) = resp.json::<RegistrationLeaf>().await
    {
        published = leaf.published.unwrap_or_default();
    }

    // Parse authors (can be string or array in NuGet API)
    let authors = match pkg.authors {
        Some(serde_json::Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>()
            .join(", "),
        Some(serde_json::Value::String(s)) => s,
        _ => "Unknown".to_string(),
    };

    Ok(NugetPackageInfo {
        id: id.clone(),
        version: pkg.version.unwrap_or_default(),
        description: pkg
            .description
            .unwrap_or_else(|| "No description available".to_string()),
        authors,
        total_downloads: pkg.total_downloads.unwrap_or(0),
        published,
        project_url: pkg.project_url,
        license_url: pkg.license_url,
        tags: pkg.tags.unwrap_or_default(),
        nuget_url: format!("https://www.nuget.org/packages/{}", id),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_after_semver_2_are_asked_for() {
        // Per https://learn.microsoft.com/nuget/api/search-query-service-resource
        // they are left out otherwise.
        assert!(search_url("Demo").split('&').any(|part| part == "semVerLevel=2.0.0"));
    }

    #[test]
    fn publication_date_comes_from_the_version_shown() {
        // Trimmed copies of real answers of the NuGet API.
        let search: SearchResponse = serde_json::from_str(
            r#"{"data":[{"id":"Newtonsoft.Json","version":"13.0.3","versions":[
                {"version":"13.0.2","downloads":1,"@id":"https://api.nuget.org/a/13.0.2.json"},
                {"version":"13.0.3","downloads":2,"@id":"https://api.nuget.org/a/13.0.3.json"}]}]}"#,
        )
        .unwrap();
        assert_eq!(
            search.data[0].leaf_url(),
            Some("https://api.nuget.org/a/13.0.3.json")
        );

        let leaf: RegistrationLeaf = serde_json::from_str(
            r#"{"@id":"x","listed":true,"published":"2023-03-08T07:42:54.647+00:00"}"#,
        )
        .unwrap();
        assert_eq!(leaf.published.as_deref(), Some("2023-03-08T07:42:54.647+00:00"));
    }
}
