use git2::StashFlags;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

use crate::git::error::GitError;
use crate::git::repository::RepositoryState;

/// A stash entry representing saved work.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StashEntry {
    /// 0-based index for stash operations
    pub index: u32,
    /// Stash message
    pub message: String,
    /// Commit OID of the stash
    pub oid: String,
}

/// List all stash entries in the repository.
#[tauri::command]
pub async fn list_stashes(state: State<'_, RepositoryState>) -> Result<Vec<StashEntry>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let mut repo = git2::Repository::open(&repo_path)?;

        let mut stashes = Vec::new();

        repo.stash_foreach(|index, message, oid| {
            stashes.push(StashEntry {
                index: index as u32,
                message: message.to_string(),
                oid: oid.to_string(),
            });
            true
        })?;

        Ok(stashes)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Save current changes to stash.
#[tauri::command]
pub async fn stash_save(
    message: Option<String>,
    include_untracked: bool,
    state: State<'_, RepositoryState>,
) -> Result<String, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let mut repo = git2::Repository::open(&repo_path)?;

        let signature = repo.signature().map_err(|e| {
            GitError::SignatureError(format!(
                "Could not determine stash author. Please configure git: {}",
                e.message()
            ))
        })?;

        let flags = if include_untracked {
            StashFlags::INCLUDE_UNTRACKED
        } else {
            StashFlags::DEFAULT
        };

        let oid = repo
            .stash_save(&signature, message.as_deref().unwrap_or("WIP"), Some(flags))
            .map_err(|e| {
                if e.message().contains("no local changes to save") {
                    GitError::NothingToStash
                } else {
                    GitError::from(e)
                }
            })?;

        Ok(oid.to_string())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Apply the stash at `index` and, for a pop, drop it afterwards.
///
/// When applying leaves conflicts the stash is always kept: it is the only
/// clean copy of the work until the user has resolved them. libgit2's own
/// `stash_pop` drops it regardless, unlike `git stash pop`.
fn restore_stash(
    repo: &mut git2::Repository,
    index: u32,
    drop_after: bool,
) -> Result<(), GitError> {
    repo.stash_apply(index as usize, None)
        .map_err(|e| {
            if e.message().contains("does not exist") {
                GitError::StashNotFound(index)
            } else {
                GitError::from(e)
            }
        })?;

    let conflicts = crate::git::commit::conflicted_paths(&repo.index()?)?;
    if !conflicts.is_empty() {
        return Err(GitError::OperationFailed(format!(
            "The stash conflicts with the current files. Resolve {}; the stash was kept.",
            conflicts.join(", ")
        )));
    }
    if drop_after {
        repo.stash_drop(index as usize)?;
    }
    Ok(())
}

/// Apply a stash by index without removing it.
#[tauri::command]
pub async fn stash_apply(index: u32, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let mut repo = git2::Repository::open(&repo_path)?;

        restore_stash(&mut repo, index, false)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Apply a stash by index and remove it from the stash list.
#[tauri::command]
pub async fn stash_pop(index: u32, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let mut repo = git2::Repository::open(&repo_path)?;

        restore_stash(&mut repo, index, true)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Drop a stash by index without applying it.
#[tauri::command]
pub async fn stash_drop(index: u32, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let mut repo = git2::Repository::open(&repo_path)?;

        repo.stash_drop(index as usize).map_err(|e| {
            if e.message().contains("does not exist") {
                GitError::StashNotFound(index)
            } else {
                GitError::from(e)
            }
        })?;

        Ok(())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{commit_file, init_repo, read_file, write_file};

    #[test]
    fn pop_with_conflicts_keeps_the_stash() {
        let (_dir, mut repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        write_file(&repo, "a.txt", "stashed\n");
        let sig = repo.signature().unwrap();
        repo.stash_save(&sig, "wip", None).unwrap();
        commit_file(&repo, "a.txt", "other\n", "other");

        let err = restore_stash(&mut repo, 0, true).unwrap_err();

        assert!(err.to_string().contains("a.txt"), "got: {err}");
        assert!(read_file(&repo, "a.txt").contains("<<<<<<<"));
        assert!(repo.find_reference("refs/stash").is_ok(), "stash was dropped");
    }

    #[test]
    fn clean_pop_restores_and_drops() {
        let (_dir, mut repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        write_file(&repo, "a.txt", "stashed\n");
        let sig = repo.signature().unwrap();
        repo.stash_save(&sig, "wip", None).unwrap();

        restore_stash(&mut repo, 0, true).unwrap();

        assert_eq!(read_file(&repo, "a.txt"), "stashed\n");
        assert!(repo.find_reference("refs/stash").is_err());
    }
}
