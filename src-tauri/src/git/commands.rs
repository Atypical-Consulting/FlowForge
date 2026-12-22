use std::path::PathBuf;
use std::sync::Mutex;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::git::error::GitError;
use crate::git::repository::{RepoStatus, RepositoryState, Untracked, file_statuses, repository_root};
use crate::git::watcher::{WatcherState, start_watching, stop_watching};

/// Quick health check result for a repository.
/// Used by the welcome screen to show status dots without affecting the active repo.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoHealth {
    pub status: String,
    pub branch_name: String,
    pub ahead: u32,
    pub behind: u32,
    pub is_dirty: bool,
}

/// Open a Git repository at the specified path.
///
/// Validates the path exists and is a git repository,
/// then stores it as the current active repository.
/// Also starts a file watcher to detect external changes.
#[tauri::command]
pub async fn open_repository<R: tauri::Runtime>(
    path: String,
    state: State<'_, RepositoryState>,
    watcher_state: State<'_, Mutex<WatcherState>>,
    app_handle: tauri::AppHandle<R>,
) -> Result<RepoStatus, GitError> {
    let path_buf = PathBuf::from(&path);

    // Validate path exists
    if !path_buf.exists() {
        return Err(GitError::PathNotFound(path_buf.display().to_string()));
    }

    // Open and validate the repository
    let status = state.open(path_buf).await?;
    // The root: a folder inside the repository may have been given.
    let root = PathBuf::from(&status.repo_path);

    // Start watching after successful open
    follow_current(&state, &watcher_state, &root, |watcher| {
        let _ = start_watching(watcher, root.clone(), app_handle);
    });

    Ok(status)
}

/// Run `start` unless another repository was opened (or this one closed) in the
/// meantime: the slower of two calls must not leave the watcher on its folder.
fn follow_current(
    state: &RepositoryState,
    watcher: &Mutex<WatcherState>,
    path: &std::path::Path,
    start: impl FnOnce(&mut WatcherState),
) {
    if let Ok(mut watcher) = watcher.lock()
        && state.is_current(path)
    {
        start(&mut watcher);
    }
}

/// Get the current repository status.
///
/// Returns branch name and dirty status for the currently open repository.
#[tauri::command]
pub async fn get_repository_status(
    state: State<'_, RepositoryState>,
) -> Result<RepoStatus, GitError> {
    state.get_status().await
}

/// Check if a path is a valid Git repository, or a folder one tracks.
///
/// Used for drag-drop and "Open Repository" validation before attempting to open.
///
/// Returns `Ok(false)` only when the folder genuinely holds no repository
/// (libgit2 `NotFound`). Any other failure — permission denied, libgit2
/// ownership validation ("dubious ownership"), corrupt metadata, ... — is a
/// real error: it is logged and returned as `Err` so the caller can tell the
/// user *why* the folder could not be opened instead of silently offering to
/// `git init` an existing repository.
#[tauri::command]
pub async fn is_git_repository(path: String) -> Result<bool, GitError> {
    let path = PathBuf::from(path);

    if !path.exists() {
        return Ok(false);
    }
    // Neither a repository nor a place for `git init`
    if !path.is_dir() {
        return Err(GitError::InvalidPath(format!("Not a folder: {}", path.display())));
    }

    tokio::task::spawn_blocking(move || match repository_root(&path) {
        Ok(root) => Ok(root.is_some()),
        Err(e) => {
            // Not "no repository here" but a genuine failure — surface it rather
            // than masquerading as "not a repo" and offering `git init`.
            eprintln!(
                "is_git_repository: failed to open {:?}: {} (class: {:?}, code: {:?})",
                path,
                e.message(),
                e.class(),
                e.code()
            );
            Err(GitError::from(e))
        }
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Close the current repository.
///
/// Stops the file watcher and clears the stored repository path.
#[tauri::command]
pub async fn close_repository(
    state: State<'_, RepositoryState>,
    watcher_state: State<'_, Mutex<WatcherState>>,
) -> Result<(), GitError> {
    // Path first, so that an open still in flight does not start watching again
    state.close().await;
    if let Ok(mut watcher) = watcher_state.lock() {
        stop_watching(&mut watcher);
    }
    Ok(())
}

/// Quick health check for a repository by path.
/// Opens a temporary repo handle — does NOT affect the active repository.
/// Returns status (clean/dirty/ahead/behind/diverged/unknown), branch name, and ahead/behind counts.
#[tauri::command]
pub async fn get_repo_health_quick(path: String) -> Result<RepoHealth, GitError> {
    let path = PathBuf::from(&path);
    if !path.exists() {
        return Err(GitError::PathNotFound(path.display().to_string()));
    }

    tokio::task::spawn_blocking(move || {
        let root = repository_root(&path)?.unwrap_or(path);
        let repo = git2::Repository::open(&root)?;

        // Get current branch name
        let head = match repo.head() {
            Ok(h) => h,
            Err(_) => {
                return Ok(RepoHealth {
                    status: "unknown".to_string(),
                    branch_name: String::new(),
                    ahead: 0,
                    behind: 0,
                    is_dirty: false,
                });
            }
        };
        let branch_name = head.shorthand().unwrap_or("HEAD").to_string();

        // Check dirty status
        let is_dirty = !file_statuses(&repo, Untracked::Folders)?.is_empty();

        // Check ahead/behind (if upstream exists)
        let (ahead, behind) =
            match repo.find_branch(&branch_name, git2::BranchType::Local) {
                Ok(local_branch) => {
                    let local_oid = match local_branch.get().peel_to_commit() {
                        Ok(c) => c.id(),
                        Err(_) => {
                            return Ok(RepoHealth {
                                status: if is_dirty { "dirty" } else { "clean" }.to_string(),
                                branch_name,
                                ahead: 0,
                                behind: 0,
                                is_dirty,
                            });
                        }
                    };
                    match local_branch.upstream() {
                        Ok(upstream) => {
                            let upstream_oid = match upstream.get().peel_to_commit() {
                                Ok(c) => c.id(),
                                Err(_) => {
                                    return Ok(RepoHealth {
                                        status: if is_dirty { "dirty" } else { "clean" }
                                            .to_string(),
                                        branch_name,
                                        ahead: 0,
                                        behind: 0,
                                        is_dirty,
                                    });
                                }
                            };
                            let (a, b) = repo.graph_ahead_behind(local_oid, upstream_oid)?;
                            (a as u32, b as u32)
                        }
                        Err(_) => (0, 0), // No upstream
                    }
                }
                Err(_) => (0, 0),
            };

        // Determine status string
        let status = if ahead > 0 && behind > 0 {
            "diverged"
        } else if ahead > 0 {
            "ahead"
        } else if behind > 0 {
            "behind"
        } else if is_dirty {
            "dirty"
        } else {
            "clean"
        };

        Ok(RepoHealth {
            status: status.to_string(),
            branch_name,
            ahead,
            behind,
            is_dirty,
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// What opens `terminal`, the first that exists. "terminal" is that of the system.
#[cfg(target_os = "linux")]
fn terminal_commands(terminal: &str, _path: &str) -> Result<Vec<std::process::Command>, GitError> {
    const OF_THE_SYSTEM: [&str; 9] = [
        "xdg-terminal-exec", "x-terminal-emulator", "gnome-terminal", "ptyxis", "konsole",
        "xfce4-terminal", "kitty", "alacritty", "xterm",
    ];
    let programs = if terminal == "terminal" { &OF_THE_SYSTEM[..] } else { &[terminal] };
    Ok(programs
        .iter()
        .map(|program| {
            let mut command = std::process::Command::new(program);
            crate::git::cli::without_app_image(&mut command);
            command
        })
        .collect())
}

/// What opens `terminal`, the first that exists. "terminal" is that of the system.
#[cfg(windows)]
fn terminal_commands(terminal: &str, path: &str) -> Result<Vec<std::process::Command>, GitError> {
    use crate::git::cli::{git_command, without_terminal};
    let windows_terminal = || {
        let mut command = std::process::Command::new("wt");
        command.args(["-d", path]);
        command
    };
    let powershell = || {
        let mut command = std::process::Command::new("powershell");
        command.arg("-NoExit");
        command
    };
    Ok(match terminal {
        "terminal" => vec![windows_terminal(), powershell()],
        "wt" => vec![windows_terminal()],
        "powershell" => vec![powershell()],
        "cmd" => {
            let mut command = std::process::Command::new("cmd");
            command.arg("/k");
            vec![command]
        }
        // Not in the PATH, only git is: <Git>/mingw64/libexec/git-core.
        "git-bash" => {
            let output = git_command().arg("--exec-path").output();
            let inside = PathBuf::from(
                output.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default(),
            );
            let folder = inside.ancestors().nth(3).unwrap_or(&inside);
            vec![std::process::Command::new(folder.join("git-bash.exe"))]
        }
        other => {
            // `start` finds what is not an .exe, but shows a message of its own
            // for what does not exist.
            if !without_terminal("where").arg(other).output().is_ok_and(|o| o.status.success()) {
                return Err(GitError::OperationFailed(format!(
                    "Failed to open terminal '{other}': it is not in the PATH"
                )));
            }
            let mut command = without_terminal("cmd");
            command.args(["/c", "start", "", other]);
            vec![command]
        }
    })
}

/// Open the user's configured terminal at the given path.
/// Spawns the terminal application with platform-specific handling.
#[tauri::command]
pub async fn open_in_terminal(path: String, terminal: String) -> Result<(), GitError> {
    let path_buf = PathBuf::from(&path);
    if !path_buf.exists() {
        return Err(GitError::PathNotFound(path_buf.display().to_string()));
    }

    let path_str = path_buf.display().to_string();

    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            let app_name = match terminal.as_str() {
                "terminal" => "Terminal",
                "iterm2" => "iTerm",
                "warp" => "Warp",
                "alacritty" => "Alacritty",
                "kitty" => "kitty",
                "hyper" => "Hyper",
                other => other,
            };
            // `open` returns at once and is what knows whether the app exists.
            let output = std::process::Command::new("open")
                .args(["-a", app_name, &path_str])
                .output()
                .map_err(|e| {
                    GitError::OperationFailed(format!(
                        "Failed to open terminal '{}': {}",
                        app_name, e
                    ))
                })?;
            if !output.status.success() {
                return Err(GitError::OperationFailed(format!(
                    "Failed to open terminal '{}': {}",
                    app_name,
                    String::from_utf8_lossy(&output.stderr).trim()
                )));
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            use std::process::Command;
            let mut last = None;
            for mut command in terminal_commands(&terminal, &path_str)? {
                match command.current_dir(&path_str).spawn() {
                    Ok(_) => return Ok(()),
                    Err(e) => last = Some((Command::get_program(&command).display().to_string(), e)),
                }
            }
            Err(GitError::OperationFailed(match last {
                Some((program, e)) if terminal != "terminal" => {
                    format!("Failed to open terminal '{program}': {e}")
                }
                _ => "No terminal was found. Choose yours in the settings".to_string(),
            }))
        }

        #[cfg(target_os = "macos")]
        Ok(())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn is_git_repository_true_for_real_repo() {
        let dir = tempfile::TempDir::new().unwrap();
        git2::Repository::init(dir.path()).unwrap();

        let result = is_git_repository(dir.path().display().to_string())
            .await
            .unwrap();
        assert!(result, "an initialized repository should be detected");
    }

    #[tokio::test]
    async fn is_git_repository_true_with_trailing_slash() {
        // Regression: the GTK "Enter location" folder chooser can hand back a
        // path with a trailing slash. libgit2 opens it fine, so detection must
        // still return true rather than offering `git init`.
        let dir = tempfile::TempDir::new().unwrap();
        git2::Repository::init(dir.path()).unwrap();

        let with_slash = format!("{}/", dir.path().display());
        let result = is_git_repository(with_slash).await.unwrap();
        assert!(result, "trailing slash should not break detection");
    }

    #[tokio::test]
    async fn is_git_repository_false_for_plain_folder() {
        let dir = tempfile::TempDir::new().unwrap();
        let result = is_git_repository(dir.path().display().to_string())
            .await
            .unwrap();
        assert!(!result, "a plain folder is not a repository");
    }

    #[tokio::test]
    async fn is_git_repository_refuses_a_file() {
        let dir = tempfile::TempDir::new().unwrap();
        let file = dir.path().join("notes.txt");
        std::fs::write(&file, "x").unwrap();
        let result = is_git_repository(file.display().to_string()).await;
        assert!(matches!(result, Err(GitError::InvalidPath(_))));
    }

    #[tokio::test]
    async fn is_git_repository_false_for_missing_path() {
        let dir = tempfile::TempDir::new().unwrap();
        let missing = dir.path().join("does-not-exist");
        let result = is_git_repository(missing.display().to_string())
            .await
            .unwrap();
        assert!(!result, "a nonexistent path is not a repository");
    }

    #[tokio::test]
    async fn a_folder_inside_a_repository_of_an_unknown_format_is_no_place_for_a_new_one() {
        crate::git::error::refuse_untested_formats();
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        for folder in ["src", "new"] {
            std::fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        crate::gitflow::test_support::commit_file(&repo, "src/a.txt", "a\n", "a");
        repo.config().unwrap().set_i32("core.repositoryformatversion", 1).unwrap();
        repo.config().unwrap().set_str("extensions.sample", "1").unwrap();
        let is_repo = |folder: &str| is_git_repository(dir.path().join(folder).display().to_string());
        // Git does not know this one either: nothing can be said.
        assert!(!is_repo("src").await.unwrap());

        repo.config().unwrap().remove("extensions.sample").unwrap();
        let moved = crate::git::cli::git_command()
            .arg("-C")
            .arg(dir.path())
            .args(["refs", "migrate", "--ref-format=reftable"])
            .output()
            .unwrap();
        if !moved.status.success() {
            return; // an older git
        }
        let refused = is_repo("src").await.unwrap_err().to_string();
        assert!(refused.contains("reftable"), "{refused}");
        assert!(!is_repo("new").await.unwrap());
    }

    #[tokio::test]
    async fn a_folder_inside_a_repository_opens_the_repository() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        for folder in ["src/app", "new", "src-other"] {
            std::fs::create_dir_all(dir.path().join(folder)).unwrap();
        }
        crate::gitflow::test_support::commit_file(&repo, "src/app/a.txt", "a\n", "a");
        let is_repo = |folder: &str| is_git_repository(dir.path().join(folder).display().to_string());

        assert!(is_repo("src/app").await.unwrap());
        assert!(is_repo("src").await.unwrap());
        // Nothing of these is versioned: `git init` stays possible.
        assert!(!is_repo("new").await.unwrap());
        assert!(!is_repo("src-other").await.unwrap());

        let state = RepositoryState::new();
        let status = state.open(dir.path().join("src/app")).await.unwrap();
        assert_eq!(status.repo_path, dir.path().display().to_string());
        assert_eq!(state.get_path().await.as_deref(), Some(dir.path()));
        let health = get_repo_health_quick(dir.path().join("src").display().to_string());
        assert_eq!(health.await.unwrap().branch_name, "main");
    }

    #[tokio::test]
    async fn the_watcher_follows_the_repository_opened_last() {
        let (first, second) = (
            tempfile::TempDir::new().unwrap(),
            tempfile::TempDir::new().unwrap(),
        );
        let state = RepositoryState::new();
        for dir in [&first, &second] {
            git2::Repository::init(dir.path()).unwrap();
            state.open(dir.path().to_path_buf()).await.unwrap();
        }
        // The first call only gets to its watcher now.
        let watcher = Mutex::new(WatcherState::new());
        let mut started = Vec::new();
        for dir in [&second, &first] {
            follow_current(&state, &watcher, dir.path(), |_| started.push(dir.path()));
        }
        assert_eq!(started, [second.path()]);
    }

    #[tokio::test]
    async fn a_terminal_that_is_not_installed_is_an_error() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().display().to_string();
        let err = open_in_terminal(path, "FlowForge No Such Terminal".to_string())
            .await
            .unwrap_err();
        assert!(err.to_string().contains("No Such Terminal"), "{err}");
    }
}
