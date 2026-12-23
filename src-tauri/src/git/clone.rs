//! Git clone operations with progress tracking.
//!
//! Provides repository cloning functionality with real-time progress events
//! sent via Tauri Channels for UI feedback.

use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::ipc::Channel;

use crate::git::askpass::Question;
use crate::git::cli::git_available;
use crate::git::credentials::create_credentials_callback;
use crate::git::error::GitError;
use crate::git::remote::{PROGRESS_INTERVAL, at_most_every, transport_message};
use crate::git::transport::{self, Progress};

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
    /// To be answered with `answer_question`
    Question { id: u32, prompt: String },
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
        clone_into(&url, &dest_path, progress_channel, true, || {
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
/// ponytail: without git, a connection attempt cannot be interrupted.
#[tauri::command]
pub async fn cancel_clone() -> Result<(), GitError> {
    CLONE_RUN.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

fn cancelled_error() -> GitError {
    GitError::OperationFailed("Clone cancelled".to_string())
}

/// Clone with git, for its settings of all kinds and its filters (Git LFS...).
/// With `may_ask`, somebody answers the questions sent as progress.
pub(crate) fn clone_into(
    url: &str,
    destination: &Path,
    progress: Channel<CloneProgress>,
    may_ask: bool,
    cancelled: impl Fn() -> bool,
) -> Result<(), GitError> {
    if !git_available() {
        return clone_with_libgit2(url, destination, progress, cancelled);
    }
    let folder = destination.to_string_lossy();
    let ask = progress.clone();
    let on_question = move |Question { id, prompt }| {
        let _ = ask.send(CloneProgress::Question { id, prompt });
    };
    let on_progress = move |Progress { phase, current, total, bytes }: Progress| {
        let event = match phase {
            "Receiving objects" => CloneProgress::Receiving { received: current, total, bytes },
            "Resolving deltas" => CloneProgress::Resolving { current, total },
            "Updating files" | "Filtering content" => {
                CloneProgress::Checkout { current, total, path: String::new() }
            }
            _ => return,
        };
        let _ = progress.send(event);
    };
    // The app cannot open the other format, which git may prefer (as git 3 does).
    let files = "init.defaultRefFormat=files";
    let args = ["-c", files, "clone", "--progress", "--", url, &*folder];
    let (cloned, _, said) = transport::run(None, &args, on_progress, may_ask.then_some(on_question), &cancelled)
        .map_err(GitError::CloneFailed)?;
    if cancelled() {
        let _ = std::fs::remove_dir_all(destination);
        return Err(cancelled_error());
    }
    if cloned {
        return Ok(());
    }
    // Everything was received: keep it, as git does.
    if said.contains("Clone succeeded, but checkout failed") {
        return Err(GitError::CloneFailed(format!(
            "The repository was cloned to {folder}, but its files could not all be written: {said}"
        )));
    }
    Err(GitError::CloneFailed(match transport::error(&said) {
        GitError::NetworkError(m) | GitError::AuthenticationFailed(m) | GitError::OperationFailed(m) => m,
        e => e.to_string(),
    }))
}

/// Without git, see `git_available`.
fn clone_with_libgit2(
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
    let mut checkout = git2::build::CheckoutBuilder::new();
    let mut due = at_most_every(PROGRESS_INTERVAL);
    checkout.progress(move |_, current, total| {
        if due() {
            let _ = progress_channel.send(CloneProgress::Checkout {
                current: current as u32,
                total: total as u32,
                path: String::new(),
            });
        }
    });
    builder.with_checkout(checkout);

    match builder.clone(url, destination) {
        Ok(_) => Ok(()),
        Err(_) if cancelled() => Err(cancelled_error()),
        Err(e) => Err(GitError::CloneFailed(transport_message(&e))),
    }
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
            clone_into(url, &destination, Channel::new(|_| Ok(())), false, || cancel)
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
        let received = || destination.join(".git/packed-refs").exists();
        clone_into(&url, &destination, Channel::new(|_| Ok(())), false, received).unwrap_err();
        assert!(!destination.exists());
    }

    #[test]
    fn a_clone_from_a_silent_server_can_be_cancelled() {
        // Accepts connections, never says a word.
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/x.git", server.local_addr().unwrap());
        let parent = tempfile::tempdir().unwrap();
        let destination = parent.path().join("clone");
        let start = std::time::Instant::now();
        let cancelled = || start.elapsed() > std::time::Duration::from_millis(300);
        let err = clone_into(&url, &destination, Channel::new(|_| Ok(())), false, cancelled).unwrap_err();
        assert!(err.to_string().contains("Clone cancelled"), "{err}");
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
        clone_into(&url, &destination, Channel::new(|_| Ok(())), false, || false).unwrap();

        assert_eq!(std::fs::read(destination.join("a.txt")).unwrap(), b"a\0\n\0");
    }
}
