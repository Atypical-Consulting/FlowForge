//! GitHub remote URL detection and parsing.
//!
//! Detects GitHub remotes in the current repository by parsing
//! git remote URLs in both HTTPS and SSH formats.

use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};

use tauri::State;

use crate::git::RepositoryState;
use crate::git::cli::without_terminal;

use super::error::GitHubError;
use super::types::GitHubRemoteInfo;

/// The host that ssh connects to for `alias`, from `~/.ssh/config`: people with
/// several accounts give each its own name, as in `git@github-work:org/repo`.
///
/// Asked once per name and run of the application, as it is needed on every
/// refresh. A change of the file is seen after a restart.
fn ssh_host(alias: &str) -> Option<String> {
    static KNOWN: Mutex<BTreeMap<String, Option<String>>> = Mutex::new(BTreeMap::new());
    // The tests leave the configuration of the user alone.
    let args: &[&str] = if cfg!(test) { &["-F", "none"] } else { &[] };
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    known.entry(alias.to_string()).or_insert_with(|| ask_ssh(args, alias)).clone()
}

/// What `ssh -G` says about `alias`. It connects to nothing.
fn ask_ssh(args: &[&str], alias: &str) -> Option<String> {
    // The name comes from a repository that anyone may have made: it must not
    // be read as an option, nor by a shell in a `Match exec` of the user.
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    if alias.is_empty() || alias.starts_with('-') || !alias.chars().all(plain) {
        return None;
    }
    let output = without_terminal("ssh")
        .args(args)
        // Would look the name up on the network.
        .args(["-G", "-o", "CanonicalizeHostname=no", "--", alias])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().find_map(|line| line.strip_prefix("hostname ")).map(str::to_string)
}

/// Whether `host` is one of GitHub.
fn is_github(host: &str) -> bool {
    // ssh.github.com serves SSH over port 443, for networks that block 22.
    ["github.com", "www.github.com", "ssh.github.com"]
        .iter()
        .any(|known| known.eq_ignore_ascii_case(host))
}

/// Parse a git remote URL to extract GitHub owner and repo.
///
/// Handles `http(s)://`, `ssh://` and `git://` URLs, with or without user
/// name, password and port, as well as the scp-like `git@github.com:owner/repo`
/// form. The host is matched case-insensitively; owner and repo keep their
/// case. Over SSH the host may be a name from `~/.ssh/config`.
pub fn parse_github_url(url: &str) -> Option<(String, String)> {
    parse_url(url, ssh_host)
}

fn parse_url(url: &str, ssh_host: impl Fn(&str) -> Option<String>) -> Option<(String, String)> {
    let mut over_ssh = true;
    let (authority, path) = match url.split_once("://") {
        Some((scheme, rest)) => {
            over_ssh = scheme.eq_ignore_ascii_case("ssh");
            rest.split_once('/')?
        }
        None => {
            let (authority, path) = url.split_once(':')?;
            (authority, path.strip_prefix('/').unwrap_or(path))
        }
    };

    let host = authority.rsplit('@').next()?.split(':').next()?;
    // Trim a trailing slash first (covers `.../repo.git/`), then remove
    // exactly one `.git` suffix (strip_suffix avoids trim_end_matches'
    // repeated-pattern removal on names like `repo.git.git`).
    let clean = path.trim_end_matches('/');
    let clean = clean.strip_suffix(".git").unwrap_or(clean);
    let (owner, repo) = clean.split_once('/')?;

    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return None;
    }

    let on_github = is_github(host) || over_ssh && ssh_host(host).is_some_and(|real| is_github(&real));
    on_github.then(|| (owner.to_string(), repo.to_string()))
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

        for name in remotes.iter().filter_map(Result::ok) {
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
    use super::{ask_ssh, parse_github_url, parse_url};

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

    #[test]
    fn recognises_a_host_named_in_the_ssh_configuration() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("config");
        let hosts = "Host github-work github.com-me\n HostName github.com\nHost other\n HostName gitlab.com\n";
        std::fs::write(&config, hosts).unwrap();
        let config = config.to_str().unwrap();
        let parse = |url: &str| parse_url(url, |alias| ask_ssh(&["-F", config], alias));

        let expected = Some(("org".to_string(), "repo".to_string()));
        for url in [
            "git@github-work:org/repo.git",
            "github.com-me:org/repo",
            "ssh://git@github-work/org/repo.git",
        ] {
            assert_eq!(parse(url), expected, "{url}");
        }
        for url in ["git@other:org/repo", "git@unknown:org/repo", "https://github-work/org/repo"] {
            assert_eq!(parse(url), None, "{url}");
        }
        // Not an option, not for a shell, and nothing to ask.
        for alias in ["-oProxyCommand=x", "a;b", "$(a)", "a\nb", "a b", ""] {
            assert_eq!(ask_ssh(&["-F", config], alias), None, "{alias}");
        }
        let never = |alias: &str| -> Option<String> { panic!("asked about {alias}") };
        assert_eq!(parse_url("git@github.com:org/repo", never), expected);
        assert_eq!(parse_url("https://gitlab.com/org/repo", never), None);
        assert_eq!(parse_url("git@host:not/a/github/path", never), None);
    }
}
