use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

use crate::git::branch::{checkout_tree_safe, switch_to_local_branch};
use crate::git::cli::{git_available, run_git};
use crate::git::error::GitError;
use crate::git::repository::{RepositoryState, patiently};

/// Information about what can be undone
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UndoInfo {
    /// Whether undo is available
    pub can_undo: bool,
    /// Description of what will be undone
    pub description: Option<String>,
    /// The reflog entry message
    pub reflog_message: Option<String>,
    /// The commit OID to revert to
    pub target_oid: Option<String>,
}

/// What undoing the last operation has to do.
#[derive(Debug, PartialEq)]
enum UndoStep {
    /// HEAD was switched away from this branch (or detached commit).
    Checkout(String),
    /// The checked out branch was moved; `target` is where it was before.
    /// `files` tells whether the operation also rewrote the working tree.
    Move { target: git2::Oid, files: bool },
}

struct LastOperation {
    step: UndoStep,
    message: String,
    /// Commit HEAD was on before the operation.
    before: git2::Oid,
}

/// Find the last operation in the HEAD reflog that can be undone.
///
/// The step is read from the entry itself. Resetting to "the previous reflog
/// entry" is only right for commits: after a checkout that entry belongs to
/// another branch, and resetting to it would throw away the current one.
fn last_operation(repo: &git2::Repository) -> Result<Option<LastOperation>, GitError> {
    // The reset would wipe the pending merge, cherry-pick or rebase.
    if repo.state() != git2::RepositoryState::Clean || repo.index()?.has_conflicts() {
        return Ok(None);
    }
    let (Ok(reflog), Ok(head)) = (repo.reflog("HEAD"), repo.head()) else {
        return Ok(None);
    };
    let message = |i: usize| -> String {
        let entry = reflog.get(i);
        let message = entry.as_ref().and_then(|e| e.message().ok().flatten());
        message.unwrap_or("").to_string()
    };

    let mut i = 0;
    while let Some(entry) = reflog.get(i) {
        let msg = message(i);
        let before = entry.id_old();

        if let Some((from, to)) = msg
            .strip_prefix("checkout: moving from ")
            .and_then(|rest| rest.split_once(" to "))
        {
            i += 1;
            if from == to {
                continue;
            }
            let step = UndoStep::Checkout(from.to_string());
            return Ok(Some(LastOperation { step, message: msg, before }));
        }
        // A rebase leaves one entry per step, the last of which changes nothing:
        // the branch's own reflog has the whole operation as a single move.
        if msg.contains("(finish)") {
            let moved = repo.reflog(head.name()?)?;
            let Some(entry) = moved.get(0).filter(|e| Some(e.id_new()) == head.target()) else {
                return Ok(None);
            };
            if entry.id_old() == entry.id_new() || entry.id_old().is_zero() {
                return Ok(None);
            }
            let before = entry.id_old();
            let step = UndoStep::Move { target: before, files: true };
            return Ok(Some(LastOperation { step, message: msg, before }));
        }
        // An aborted one put everything back: look past all of its steps.
        if msg.contains("(abort)") {
            while i < reflog.len() && !message(i).contains("(start)") {
                i += 1;
            }
            i += 1;
            continue;
        }
        // `git stash` logs "reset: moving to HEAD": nothing to undo there.
        if entry.id_old() == entry.id_new() {
            i += 1;
            continue;
        }
        if before.is_zero() || Some(entry.id_new()) != head.target() {
            return Ok(None);
        }
        let files = ["merge", "pull", "commit (merge)", "reset:"]
            .iter()
            .any(|prefix| msg.starts_with(prefix));
        let step = UndoStep::Move { target: before, files };
        return Ok(Some(LastOperation { step, message: msg, before }));
    }
    Ok(None)
}

fn undo_info(repo: &git2::Repository) -> Result<UndoInfo, GitError> {
    let last = last_operation(repo)?;
    Ok(UndoInfo {
        can_undo: last.is_some(),
        description: last.as_ref().map(|op| parse_undo_description(&op.message)),
        target_oid: last.as_ref().map(|op| op.before.to_string()),
        reflog_message: last.map(|op| op.message),
    })
}

fn undo_in_repo(repo: &git2::Repository) -> Result<(), GitError> {
    let last = last_operation(repo)?
        .ok_or_else(|| GitError::OperationFailed("Nothing to undo".to_string()))?;
    match last.step {
        UndoStep::Checkout(from) => {
            if repo.find_branch(&from, git2::BranchType::Local).is_ok() {
                return switch_to_local_branch(repo, &from);
            }
            // HEAD was detached: git logs the commit id instead of a name.
            let oid = git2::Oid::from_str(&from)
                .ok()
                .filter(|oid| repo.find_commit(*oid).is_ok())
                .ok_or(GitError::BranchNotFound(from))?;
            checkout_tree_safe(repo, repo.find_commit(oid)?.as_object())?;
            patiently(|| repo.set_head_detached(oid))?;
        }
        UndoStep::Move { target, files } => {
            let commit = repo.find_commit(target)?;
            // Otherwise everything the merge brought in would be left behind
            // as uncommitted changes. Local edits are carried over or, when they
            // overlap, refused; a reset can always fall back to keeping files.
            if files
                && let Err(e) = checkout_tree_safe(repo, commit.as_object())
                && !last.message.starts_with("reset:")
            {
                return Err(e);
            }
            // The index follows, working directory changes are kept. What was added
            // to a commit was staged: there the index stays, and has just that.
            let (mode, kind) = if last.message.starts_with("commit (amend)") {
                ("--soft", git2::ResetType::Soft)
            } else {
                ("--mixed", git2::ResetType::Mixed)
            };
            if git_available() {
                let target = target.to_string();
                run_git(repo, &["reset", "--quiet", mode, &target], &[], &[])
                    .map_err(GitError::OperationFailed)?;
            } else {
                repo.reset(commit.as_object(), kind, None)?;
            }
        }
    }
    Ok(())
}

/// Get information about what can be undone, from the HEAD reflog.
#[tauri::command]
pub async fn get_undo_info(state: State<'_, RepositoryState>) -> Result<UndoInfo, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || undo_info(&git2::Repository::open(&repo_path)?))
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Undo the last operation: switch back after a checkout, otherwise put the
/// current branch back where it was.
#[tauri::command]
pub async fn undo_last_operation(state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state.with_index(|repo| undo_in_repo(repo)).await
}

/// Parse reflog message into human-readable description
fn parse_undo_description(msg: &str) -> String {
    if msg.starts_with("commit:") {
        format!("Undo commit: {}", msg.trim_start_matches("commit:").trim())
    } else if msg.starts_with("commit (amend):") {
        "Undo amend commit".to_string()
    } else if msg.starts_with("reset:") {
        "Undo reset".to_string()
    } else if msg.starts_with("checkout:") {
        "Undo checkout".to_string()
    } else if msg.starts_with("merge") || msg.starts_with("commit (merge)") {
        "Undo merge".to_string()
    } else if msg.starts_with("rebase") {
        "Undo rebase".to_string()
    } else if msg.starts_with("pull") {
        "Undo pull".to_string()
    } else {
        format!("Undo: {}", msg)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        checkout, commit_file, create_and_checkout, current_branch, init_repo, write_file,
    };

    fn tip(repo: &git2::Repository, branch: &str) -> git2::Oid {
        repo.refname_to_id(&format!("refs/heads/{branch}")).unwrap()
    }

    fn is_clean(repo: &git2::Repository) -> bool {
        let mut opts = git2::StatusOptions::new();
        repo.statuses(Some(opts.include_untracked(true))).unwrap().is_empty()
    }

    #[test]
    fn undoing_a_commit_keeps_its_changes() {
        let (dir, repo) = init_repo();
        let before = tip(&repo, "main");
        commit_file(&repo, "a.txt", "one\n", "add a");
        assert_eq!(
            undo_info(&repo).unwrap().description.as_deref(),
            Some("Undo commit: add a")
        );
        undo_in_repo(&repo).unwrap();
        assert_eq!(tip(&repo, "main"), before);
        assert!(dir.path().join("a.txt").exists());
    }

    #[test]
    fn undoing_an_amend_leaves_staged_what_was() {
        use crate::gitflow::test_support::git;
        let (_dir, repo) = init_repo();
        commit_file(&repo, "a.txt", "one\n", "add a");
        commit_file(&repo, "gone.txt", "one\n", "add gone");
        let before = tip(&repo, "main");
        write_file(&repo, "a.txt", "two\n");
        write_file(&repo, "new.txt", "new\n");
        git(&repo, &["rm", "-q", "gone.txt"]);
        git(&repo, &["add", "-A"]);
        write_file(&repo, "a.txt", "three\n");
        let status = git(&repo, &["status", "--porcelain"]);
        assert_eq!(status, "MM a.txt\nD  gone.txt\nA  new.txt");
        git(&repo, &["commit", "-q", "--amend", "-m", "more"]);

        undo_in_repo(&repo).unwrap();

        assert_eq!(tip(&repo, "main"), before);
        assert_eq!(git(&repo, &["status", "--porcelain"]), status);
        assert_eq!(git(&repo, &["show", ":a.txt"]), "two");
    }

    #[test]
    fn undoing_a_checkout_goes_back_without_moving_any_branch() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        let topic = commit_file(&repo, "a.txt", "one\n", "work");
        checkout(&repo, "main");
        let main = tip(&repo, "main");
        checkout(&repo, "topic");

        undo_in_repo(&repo).unwrap();
        assert_eq!(current_branch(&repo), "main");
        assert_eq!((tip(&repo, "main"), tip(&repo, "topic")), (main, topic));
        assert!(is_clean(&repo));

        // From a detached HEAD too.
        repo.set_head_detached(topic).unwrap();
        repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force())).unwrap();
        checkout(&repo, "main");
        undo_in_repo(&repo).unwrap();
        assert!(repo.head_detached().unwrap());
        assert_eq!(repo.head().unwrap().target(), Some(topic));
    }

    #[test]
    fn entries_that_moved_nothing_are_not_offered_for_undo() {
        let (_dir, mut repo) = init_repo();
        let before = tip(&repo, "main");
        commit_file(&repo, "a.txt", "one\n", "add a");
        write_file(&repo, "a.txt", "two\n");
        // Logged by git as "reset: moving to HEAD".
        let sig = repo.signature().unwrap();
        repo.stash_save(&sig, "wip", None).unwrap();
        let head = repo.head().unwrap().peel(git2::ObjectType::Any).unwrap();
        repo.reset(&head, git2::ResetType::Hard, None).unwrap();

        assert_eq!(
            undo_info(&repo).unwrap().description.as_deref(),
            Some("Undo commit: add a")
        );
        undo_in_repo(&repo).unwrap();
        assert_eq!(tip(&repo, "main"), before);
    }

    #[test]
    fn undoing_a_rebase_restores_the_branch() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "a.txt", "one\n", "one");
        let topic = commit_file(&repo, "b.txt", "two\n", "two");
        checkout(&repo, "main");
        commit_file(&repo, "c.txt", "three\n", "three");
        checkout(&repo, "topic");
        let git = |args: &[&str]| {
            std::process::Command::new("git")
                .args(args)
                .current_dir(repo.workdir().unwrap())
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .output()
        };
        if git(&["rebase", "main"]).is_err() {
            eprintln!("git not installed, skipping");
            return;
        }
        assert_ne!(tip(&repo, "topic"), topic);

        undo_in_repo(&repo).unwrap();
        assert_eq!(tip(&repo, "topic"), topic);
        assert_eq!(current_branch(&repo), "topic");
    }

    #[test]
    fn undoing_a_merge_also_takes_its_files_away() {
        let (dir, repo) = init_repo();
        commit_file(&repo, "mine.txt", "one\n", "mine");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "topic.txt", "topic\n", "topic");
        checkout(&repo, "main");
        for diverged in [false, true] {
            if diverged {
                commit_file(&repo, "main.txt", "main\n", "main");
            }
            let before = tip(&repo, "main");
            crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();
            write_file(&repo, "mine.txt", "edited\n");

            undo_in_repo(&repo).unwrap();
            assert_eq!(tip(&repo, "main"), before);
            assert!(!dir.path().join("topic.txt").exists());
            let edited = std::fs::read_to_string(dir.path().join("mine.txt")).unwrap();
            assert_eq!(edited, "edited\n", "local edits survive");
            write_file(&repo, "mine.txt", "one\n");
            assert!(is_clean(&repo));
        }
    }

    #[test]
    fn undo_is_not_offered_during_a_merge() {
        let (_dir, repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "a.txt", "topic\n", "topic");
        checkout(&repo, "main");
        commit_file(&repo, "a.txt", "main\n", "main");
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();

        assert!(!undo_info(&repo).unwrap().can_undo);
        undo_in_repo(&repo).unwrap_err();
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
        assert!(repo.index().unwrap().has_conflicts());
    }
}
