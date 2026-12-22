//! Git clone operations with progress tracking.
//!
//! Provides repository cloning functionality with real-time progress events
//! sent via Tauri Channels for UI feedback.

use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;
use tauri::ipc::Channel;

use crate::git::cli::{git_available, git_command};
use crate::git::credentials::create_credentials_callback;
use crate::git::error::GitError;
use crate::git::remote::{PROGRESS_INTERVAL, at_most_every, transport_message};

/// Progress events for clone operations.
///
/// Uses tagged enum serialization for frontend type safety.
#[derive(Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum CloneProgress {
    /// Clone operation started
    Started { url: String },
    /// Receiving objects from remote
    Receiving {
        received: u32,
        total: u32,
        #[specta(type = Number)]
        bytes: u64,
    },
    /// Resolving deltas
    Resolving { current: u32, total: u32 },
    /// Checking out files
    Checkout {
        current: u32,
        total: u32,
        path: String,
    },
    /// Clone completed successfully
    Finished { path: String },
}

/// Extract repository name from a Git URL.
///
/// Supports both HTTPS and SSH URL formats:
/// - `https://github.com/user/repo.git` -> `repo`
/// - `git@github.com:user/repo.git` -> `repo`
/// - `https://github.com/user/repo` -> `repo`
fn extract_repo_name(url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');

    // Handle SSH format: git@host:user/repo.git
    let path_part = if url.contains('@') && url.contains(':') && !url.contains("://") {
        // SSH format
        url.split(':').next_back()?
    } else {
        // HTTPS or other URL formats
        url.split('/').next_back()?
    };

    // Get the repo name (last segment) and strip .git suffix
    let repo_name = path_part
        .split('/')
        .next_back()
        .unwrap_or(path_part)
        .trim_end_matches(".git");

    if repo_name.is_empty() {
        None
    } else {
        Some(repo_name.to_string())
    }
}

/// Replace a leading `~` with the home directory, as a shell would. The clone
/// form proposes `~/repo/<name>`, and no shell sits in between to expand it.
fn expand_home(path: &str, home: Option<PathBuf>) -> PathBuf {
    match (path.strip_prefix('~'), home) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(path),
    }
}

/// Clone a Git repository with progress tracking.
///
/// Clones a repository from a URL to a local destination path,
/// sending progress events through the provided channel.
///
/// # Arguments
/// * `url` - The repository URL (HTTPS or SSH)
/// * `destination` - Local path where the repository will be cloned
/// * `on_progress` - Channel for sending progress events
///
/// # Returns
/// The path to the cloned repository on success
#[tauri::command]
pub async fn clone_repository(
    url: String,
    destination: String,
    on_progress: Channel<CloneProgress>,
) -> Result<String, GitError> {
    // Validate destination is not empty
    if destination.trim().is_empty() {
        return Err(GitError::InvalidPath(
            "Destination path cannot be empty".to_string(),
        ));
    }

    let url = url.trim().to_string();

    // Validate URL has extractable repo name
    if extract_repo_name(&url).is_none() {
        return Err(GitError::InvalidUrl(url));
    }

    let dest_path = expand_home(destination.trim(), std::env::home_dir());
    let destination = dest_path.display().to_string();

    // Check if destination exists and is non-empty
    if dest_path.exists() {
        if dest_path.is_dir() {
            let is_empty = dest_path
                .read_dir()
                .map(|mut d| d.next().is_none())
                .unwrap_or(false);

            if !is_empty {
                return Err(GitError::PathExists(destination));
            }
        } else {
            // Destination exists but is a file
            return Err(GitError::PathExists(destination));
        }
    } else {
        // Create parent directories if they don't exist
        if let Some(parent) = dest_path.parent()
            && !parent.exists() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    GitError::OperationFailed(format!("Failed to create parent directories: {}", e))
                })?;
            }
    }

    // Send started event
    on_progress
        .send(CloneProgress::Started { url: url.clone() })
        .ok();

    let progress_channel = on_progress.clone();
    let run = CLONE_RUN.load(Ordering::SeqCst);

    let result = tokio::task::spawn_blocking(move || {
        clone_into(&url, &dest_path, progress_channel, || {
            CLONE_RUN.load(Ordering::SeqCst) != run
        })?;
        Ok::<_, GitError>(destination)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))??;

    // Send finished event
    on_progress
        .send(CloneProgress::Finished {
            path: result.clone(),
        })
        .ok();

    Ok(result)
}

/// Changes to stop every clone started before.
static CLONE_RUN: AtomicU32 = AtomicU32::new(0);

/// Stop the clone in progress; it then fails with "Clone cancelled".
///
/// ponytail: libgit2 offers no way to interrupt a connection attempt.
#[tauri::command]
pub async fn cancel_clone() -> Result<(), GitError> {
    CLONE_RUN.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

fn clone_into(
    url: &str,
    destination: &Path,
    progress_channel: Channel<CloneProgress>,
    cancelled: impl Fn() -> bool,
) -> Result<(), GitError> {
    let stop = &cancelled;
    let mut callbacks = git2::RemoteCallbacks::new();

    // Transfer progress callback for receiving/resolving phases
    let progress_transfer = progress_channel.clone();
    let mut due = at_most_every(PROGRESS_INTERVAL);
    callbacks.transfer_progress(move |stats| {
        if !due() {
            return !stop();
        }
        let received = stats.received_objects() as u32;
        let total = stats.total_objects() as u32;
        let indexed = stats.indexed_deltas() as u32;
        let total_deltas = stats.total_deltas() as u32;

        if total_deltas > 0 && indexed > 0 {
            // We're in the resolving deltas phase
            let _ = progress_transfer.send(CloneProgress::Resolving {
                current: indexed,
                total: total_deltas,
            });
        } else {
            // We're in the receiving objects phase
            let _ = progress_transfer.send(CloneProgress::Receiving {
                received,
                total,
                bytes: stats.received_bytes() as u64,
            });
        }
        !stop()
    });

    // Set up credentials callback for authentication
    callbacks.credentials(create_credentials_callback());

    // Configure fetch options with our callbacks
    let mut fetch_options = git2::FetchOptions::new();
    fetch_options.remote_callbacks(callbacks);

    // Build and execute clone
    let mut builder = git2::build::RepoBuilder::new();
    builder.fetch_options(fetch_options);
    let with_git = git_available();
    let mut checkout = git2::build::CheckoutBuilder::new();
    if with_git {
        checkout.dry_run(); // not here, see below
    } else {
        let mut due = at_most_every(PROGRESS_INTERVAL);
        let progress = progress_channel.clone();
        checkout.progress(move |_, current, total| {
            if due() {
                let _ = progress.send(CloneProgress::Checkout {
                    current: current as u32,
                    total: total as u32,
                    path: String::new(),
                });
            }
        });
    }
    builder.with_checkout(checkout);

    let cancelled_error = || GitError::OperationFailed("Clone cancelled".to_string());
    let repo = builder.clone(url, destination).map_err(|e| {
        if cancelled() {
            cancelled_error()
        } else {
            GitError::CloneFailed(transport_message(&e))
        }
    })?;
    // An empty repository has nothing to write.
    if !with_git || repo.head().is_err() {
        return Ok(());
    }
    let written = checkout_with_git(destination, progress_channel, &cancelled);
    if cancelled() {
        drop(repo);
        let _ = std::fs::remove_dir_all(destination);
        return Err(cancelled_error());
    }
    // Everything was received: keep it, as git does.
    written.map_err(|e| {
        GitError::CloneFailed(format!(
            "The repository was cloned to {}, but its files could not all be written: {e}",
            destination.display()
        ))
    })
}

/// Write the files of a new clone. Git does it for its filters (Git LFS...).
fn checkout_with_git(
    destination: &Path,
    progress: Channel<CloneProgress>,
    cancelled: impl Fn() -> bool,
) -> Result<(), String> {
    let mut child = git_command()
        .args(["checkout", "--force", "--progress"])
        .current_dir(destination)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stderr = child.stderr.take();
    // "Updating files:  45% (450/1000)", each over the previous one.
    let reader = std::thread::spawn(move || {
        let mut printed = Vec::new();
        for part in stderr.into_iter().flat_map(|e| BufReader::new(e).split(b'\r')).flatten() {
            for line in String::from_utf8_lossy(&part).lines() {
                let counts = line.rsplit_once('(').and_then(|(_, rest)| rest.split_once(')'));
                let counts = counts.and_then(|(counts, _)| counts.split_once('/'));
                match counts.map(|(current, total)| (current.parse(), total.parse())) {
                    Some((Ok(current), Ok(total))) => {
                        let path = String::new();
                        let _ = progress.send(CloneProgress::Checkout { current, total, path });
                    }
                    _ => printed.push(line.to_string()),
                }
            }
        }
        printed.join("\n")
    });
    let status = loop {
        if cancelled() {
            let _ = child.kill();
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        std::thread::sleep(Duration::from_millis(30));
    };
    if status.success() || cancelled() {
        return Ok(());
    }
    Err(reader.join().unwrap_or_default().trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_repo_name_https() {
        assert_eq!(
            extract_repo_name("https://github.com/user/repo.git"),
            Some("repo".to_string())
        );
        assert_eq!(
            extract_repo_name("https://github.com/user/repo"),
            Some("repo".to_string())
        );
        assert_eq!(
            extract_repo_name("https://gitlab.com/group/subgroup/repo.git"),
            Some("repo".to_string())
        );
    }

    #[test]
    fn test_extract_repo_name_ssh() {
        assert_eq!(
            extract_repo_name("git@github.com:user/repo.git"),
            Some("repo".to_string())
        );
        assert_eq!(
            extract_repo_name("git@gitlab.com:user/repo"),
            Some("repo".to_string())
        );
    }

    #[test]
    fn test_extract_repo_name_invalid() {
        assert_eq!(extract_repo_name(""), None);
        assert_eq!(extract_repo_name(".git"), None);
    }

    #[test]
    fn test_extract_repo_name_trailing_slash() {
        assert_eq!(
            extract_repo_name("https://github.com/user/repo/"),
            Some("repo".to_string())
        );
    }

    #[test]
    fn test_expand_home() {
        let home = || Some(PathBuf::from("/home/me"));
        assert_eq!(expand_home("~/repo/x", home()), Path::new("/home/me/repo/x"));
        assert_eq!(expand_home("~", home()), Path::new("/home/me"));
        assert_eq!(expand_home("/srv/~x", home()), Path::new("/srv/~x"));
        assert_eq!(expand_home("~other/x", home()), Path::new("~other/x"));
    }

    #[test]
    fn a_clone_that_fails_or_is_cancelled_leaves_nothing_behind() {
        let (source, repo) = crate::gitflow::test_support::init_repo();
        crate::gitflow::test_support::commit_file(&repo, "a.txt", "a\n", "a");
        let parent = tempfile::tempdir().unwrap();
        let destination = parent.path().join("clone");
        // file:///tmp/x, or file:///C:/x on Windows
        let path = source.path().to_string_lossy().replace('\\', "/");
        let url = format!("file:///{}", path.trim_start_matches('/'));
        let clone = |url: &str, cancel: bool| {
            clone_into(url, &destination, Channel::new(|_| Ok(())), || cancel)
        };

        let err = clone(&url, true).unwrap_err();
        assert!(err.to_string().contains("Clone cancelled"), "{err}");
        assert!(!destination.exists());
        clone(&format!("{url}-missing"), false).unwrap_err();
        assert!(!destination.exists());
        clone(&url, false).unwrap();
        assert!(destination.join("a.txt").exists());
        std::fs::remove_dir_all(&destination).unwrap();

        // Cancelled once everything is received, while the files are written.
        let received = || destination.join(".git/refs/remotes/origin/main").exists();
        clone_into(&url, &destination, Channel::new(|_| Ok(())), received).unwrap_err();
        assert!(!destination.exists());
    }

    #[test]
    fn cloned_files_are_written_the_way_git_writes_them() {
        let (source, repo) = crate::gitflow::test_support::init_repo();
        let commit = |name, text| {
            crate::gitflow::test_support::commit_file(&repo, name, text, name);
        };
        commit("a.txt", "a\n");
        commit(".gitattributes", "*.txt working-tree-encoding=UTF-16LE\n");
        let parent = tempfile::tempdir().unwrap();
        let destination = parent.path().join("clone");

        let url = source.path().display().to_string();
        clone_into(&url, &destination, Channel::new(|_| Ok(())), || false).unwrap();

        assert_eq!(std::fs::read(destination.join("a.txt")).unwrap(), b"a\0\n\0");
    }
}
