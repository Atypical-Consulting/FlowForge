//! GitHub remote URL detection and parsing.
//!
//! Detects GitHub remotes in the current repository by parsing
//! git remote URLs in both HTTPS and SSH formats.

use tauri::State;

use crate::git::RepositoryState;

use super::error::GitHubError;
use super::types::GitHubRemoteInfo;

/// Parse a git remote URL to extract GitHub owner and repo.
///
/// Handles `http(s)://`, `ssh://` and `git://` URLs, with or without user
/// name, password and port, as well as the scp-like `git@github.com:owner/repo`
/// form. The host is matched case-insensitively; owner and repo keep their
/// case.
pub fn parse_github_url(url: &str) -> Option<(String, String)> {
    let (authority, path) = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('/')?,
        None => {
            let (authority, path) = url.split_once(':')?;
            (authority, path.strip_prefix('/').unwrap_or(path))
        }
    };

    let host = authority.rsplit('@').next()?.split(':').next()?;
    // ssh.github.com serves SSH over port 443, for networks that block 22.
    if !["github.com", "www.github.com", "ssh.github.com"]
        .iter()
        .any(|known| known.eq_ignore_ascii_case(host))
    {
        return None;
    }

    // Trim a trailing slash first (covers `.../repo.git/`), then remove
    // exactly one `.git` suffix (strip_suffix avoids trim_end_matches'
    // repeated-pattern removal on names like `repo.git.git`).
    let clean = path.trim_end_matches('/');
    let clean = clean.strip_suffix(".git").unwrap_or(clean);
    let (owner, repo) = clean.split_once('/')?;

    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }

    Some((owner.to_string(), repo.to_string()))
}

/// Detect all GitHub remotes in the currently open repository.
///
/// Opens the git repository from RepositoryState (same pattern as
/// existing git commands) and iterates all remotes, parsing each
/// URL to find GitHub repositories.
#[tauri::command]
pub async fn github_detect_remotes(
    state: State<'_, RepositoryState>,
) -> Result<Vec<GitHubRemoteInfo>, GitHubError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitHubError::Internal("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)
            .map_err(|e| GitHubError::Internal(format!("Failed to open repo: {}", e)))?;

        let remotes = repo
            .remotes()
            .map_err(|e| GitHubError::Internal(format!("Failed to list remotes: {}", e)))?;

        let mut github_remotes = Vec::new();

        for name in remotes.iter().filter_map(|n| n.ok().flatten()) {
            if let Ok(remote) = repo.find_remote(name)
                && let Ok(url) = remote.url()
                    && let Some((owner, repo_name)) = parse_github_url(url) {
                        github_remotes.push(GitHubRemoteInfo {
                            remote_name: name.to_string(),
                            // Not the configured URL, which may hold a token
                            url: format!("https://github.com/{owner}/{repo_name}"),
                            owner,
                            repo: repo_name,
                        });
                    }
        }

        Ok(github_remotes)
    })
    .await
    .map_err(|e| GitHubError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::parse_github_url;

    #[test]
    fn parses_common_formats() {
        let expected = Some(("owner".to_string(), "repo".to_string()));
        assert_eq!(parse_github_url("https://github.com/owner/repo.git"), expected);
        assert_eq!(parse_github_url("https://github.com/owner/repo"), expected);
        assert_eq!(parse_github_url("http://github.com/owner/repo.git"), expected);
        assert_eq!(parse_github_url("ssh://git@github.com/owner/repo.git"), expected);
        assert_eq!(parse_github_url("git@github.com:owner/repo.git"), expected);
    }

    #[test]
    fn host_is_case_insensitive_but_path_preserves_case() {
        let expected = Some(("Owner".to_string(), "Repo".to_string()));
        assert_eq!(parse_github_url("https://GITHUB.COM/Owner/Repo.git"), expected);
        assert_eq!(parse_github_url("https://Github.com/Owner/Repo.git"), expected);
        assert_eq!(parse_github_url("git@Github.com:Owner/Repo.git"), expected);
        assert_eq!(parse_github_url("SSH://git@GitHub.com/Owner/Repo.git"), expected);
    }

    #[test]
    fn handles_trailing_slash() {
        let expected = Some(("owner".to_string(), "repo".to_string()));
        assert_eq!(parse_github_url("https://github.com/owner/repo.git/"), expected);
        assert_eq!(parse_github_url("https://github.com/owner/repo/"), expected);
    }

    #[test]
    fn strips_only_one_git_suffix() {
        assert_eq!(
            parse_github_url("https://github.com/owner/repo.git.git"),
            Some(("owner".to_string(), "repo.git".to_string()))
        );
    }

    #[test]
    fn rejects_non_github_and_malformed() {
        assert_eq!(parse_github_url("https://gitlab.com/owner/repo.git"), None);
        assert_eq!(parse_github_url("https://github.com/owner"), None);
        assert_eq!(parse_github_url("https://github.com//repo.git"), None);
    }

    #[test]
    fn accepts_credentials_ports_and_alternate_hosts() {
        let expected = Some(("owner".to_string(), "repo".to_string()));
        for url in [
            "https://user@github.com/owner/repo.git",
            "https://user:token@github.com/owner/repo.git",
            "https://www.github.com/owner/repo",
            "ssh://git@github.com:22/owner/repo.git",
            "ssh://git@ssh.github.com:443/owner/repo.git",
            "git://github.com/owner/repo.git",
            "github.com:owner/repo.git",
            "git@github.com:/owner/repo.git",
        ] {
            assert_eq!(parse_github_url(url), expected, "{url}");
        }
    }

    #[test]
    fn rejects_lookalike_hosts_and_deeper_paths() {
        for url in [
            "https://github.com.evil.test/owner/repo.git",
            "https://evil.test/github.com/owner/repo.git",
            "https://github.com@evil.test/owner/repo.git",
            "https://github.com/owner/repo/tree/main",
            "/srv/github.com/owner/repo.git",
        ] {
            assert_eq!(parse_github_url(url), None, "{url}");
        }
    }
}
