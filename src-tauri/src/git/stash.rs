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

fn save_stash(
    repo: &mut git2::Repository,
    message: Option<&str>,
    include_untracked: bool,
) -> Result<String, GitError> {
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
        .stash_save(&signature, message.unwrap_or("WIP"), Some(flags))
        .map_err(|e| {
            if e.code() == git2::ErrorCode::NotFound {
                GitError::NothingToStash
            } else {
                GitError::from(e)
            }
        })?;

    Ok(oid.to_string())
}

/// Save current changes to stash.
#[tauri::command]
pub async fn stash_save(
    message: Option<String>,
    include_untracked: bool,
    state: State<'_, RepositoryState>,
) -> Result<String, GitError> {
    state
        .with_index(move |repo| {
            save_stash(repo, message.as_deref(), include_untracked)
        })
        .await
}

/// Position of the stash `oid`. The UI names stashes by oid because positions
/// shift whenever another one is saved or dropped, here or in a terminal.
fn stash_index(repo: &mut git2::Repository, oid: &str) -> Result<usize, GitError> {
    let mut found = None;
    repo.stash_foreach(|index, _, id| {
        if id.to_string() == oid {
            found = Some(index);
        }
        found.is_none()
    })?;
    found.ok_or_else(|| GitError::NotFound("This stash no longer exists".to_string()))
}

/// Apply the stash `oid` and, for a pop, drop it afterwards.
///
/// When applying leaves conflicts the stash is always kept: it is the only
/// clean copy of the work until the user has resolved them. libgit2's own
/// `stash_pop` drops it regardless, unlike `git stash pop`.
fn restore_stash(
    repo: &mut git2::Repository,
    oid: &str,
    drop_after: bool,
) -> Result<(), GitError> {
    let index = stash_index(repo, oid)?;
    repo.stash_apply(index, None)?;

    let conflicts = crate::git::commit::conflicted_paths(&repo.index()?)?;
    if !conflicts.is_empty() {
        return Err(GitError::OperationFailed(format!(
            "The stash conflicts with the current files. Resolve {}; the stash was kept.",
            conflicts.join(", ")
        )));
    }
    if drop_after {
        repo.stash_drop(index)?;
    }
    Ok(())
}

/// Apply a stash without removing it.
#[tauri::command]
pub async fn stash_apply(oid: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            restore_stash(repo, &oid, false)
        })
        .await
}

/// Apply a stash and remove it from the stash list.
#[tauri::command]
pub async fn stash_pop(oid: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            restore_stash(repo, &oid, true)
        })
        .await
}

/// Drop a stash without applying it.
#[tauri::command]
pub async fn stash_drop(oid: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            let index = stash_index(repo, &oid)?;
            repo.stash_drop(index)?;
            Ok(())
        })
        .await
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
        let stash = repo.stash_save(&sig, "wip", None).unwrap().to_string();
        commit_file(&repo, "a.txt", "other\n", "other");

        let err = restore_stash(&mut repo, &stash, true).unwrap_err();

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
        let stash = repo.stash_save(&sig, "wip", None).unwrap().to_string();

        restore_stash(&mut repo, &stash, true).unwrap();

        assert_eq!(read_file(&repo, "a.txt"), "stashed\n");
        assert!(repo.find_reference("refs/stash").is_err());
    }

    #[test]
    fn stash_errors_are_typed() {
        let (_dir, mut repo) = init_repo();
        assert!(matches!(
            save_stash(&mut repo, None, true),
            Err(GitError::NothingToStash)
        ));
        assert!(matches!(
            restore_stash(&mut repo, "0123456789012345678901234567890123456789", true),
            Err(GitError::NotFound(_))
        ));
    }

    #[test]
    fn a_stash_is_found_after_its_position_changed() {
        let (_dir, mut repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        write_file(&repo, "a.txt", "first\n");
        let first = save_stash(&mut repo, Some("first"), false).unwrap();
        write_file(&repo, "a.txt", "second\n");
        save_stash(&mut repo, Some("second"), false).unwrap();

        restore_stash(&mut repo, &first, true).unwrap();

        assert_eq!(read_file(&repo, "a.txt"), "first\n");
        let mut left = Vec::new();
        repo.stash_foreach(|_, message, _| {
            left.push(message.to_string());
            true
        })
        .unwrap();
        assert_eq!(left, ["On main: second"]);
    }
}
