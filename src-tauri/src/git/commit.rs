use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::State;

use crate::git::cli::{commit_needs_git, commit_with_git};
use crate::git::error::GitError;
use crate::git::history::commit_text;
use crate::git::repository::{RepositoryState, patiently};

/// Information about a created commit.
///
/// Returned after successful commit creation to confirm
/// the commit was made and provide its identifiers.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    /// Full commit OID (40 hex characters)
    pub oid: String,
    /// Short commit OID (7 characters)
    pub short_oid: String,
    /// Commit message
    pub message: String,
}

/// Last commit message with subject and body parsed separately.
///
/// Used for amend commit pre-fill functionality.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LastCommitMessage {
    /// First line of the commit message
    pub subject: String,
    /// Everything after the first blank line (if exists)
    pub body: Option<String>,
    /// Full commit message
    pub full_message: String,
}

/// Get the last commit message for amend pre-fill.
///
/// Returns the HEAD commit's message parsed into subject and body components.
#[tauri::command]
pub async fn get_last_commit_message(
    state: State<'_, RepositoryState>,
) -> Result<LastCommitMessage, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        last_commit_message(&git2::Repository::open(&repo_path)?)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

fn last_commit_message(repo: &git2::Repository) -> Result<LastCommitMessage, GitError> {
    let head = repo.head().map_err(|_| GitError::EmptyRepository)?;
    let commit = head.peel_to_commit().map_err(|_| GitError::EmptyRepository)?;
    let full_message = commit_text(&commit, commit.message_bytes());
    let (subject, body) = parse_commit_message(&full_message);
    Ok(LastCommitMessage { subject, body, full_message })
}

/// Parse a commit message into subject and body.
///
/// Subject is the first line (before first newline).
/// Body is everything after the first blank line, trimmed.
fn parse_commit_message(message: &str) -> (String, Option<String>) {
    let lines: Vec<&str> = message.lines().collect();

    if lines.is_empty() {
        return (String::new(), None);
    }

    let subject = lines[0].to_string();

    // Find the body (after first blank line)
    let mut body_start = None;
    for (i, line) in lines.iter().enumerate().skip(1) {
        if line.trim().is_empty() {
            // Found blank line, body starts after this
            if i + 1 < lines.len() {
                body_start = Some(i + 1);
            }
            break;
        }
    }

    let body = body_start.map(|start| {
        lines[start..]
            .join("\n")
            .trim()
            .to_string()
    }).filter(|b| !b.is_empty());

    (subject, body)
}

/// Create a new commit from staged changes.
///
/// Creates a commit with the given message from the current index (staged changes).
/// If `amend` is true, replaces the last commit instead of creating a new one.
///
/// When a merge is in progress (`.git/MERGE_HEAD` exists) the commit records
/// HEAD *and* every MERGE_HEAD as parents, i.e. it completes the merge exactly
/// like `git commit` would, and the merge state files are removed afterwards.
/// During a cherry-pick or revert (single or a `git cherry-pick a..b`
/// sequence) the commit is a plain single-parent commit and only
/// CHERRY_PICK_HEAD / REVERT_HEAD and MERGE_MSG are removed, so the sequence
/// can be continued with `git cherry-pick --continue`.
///
/// # Errors
/// - `NoStagedChanges` if index is empty (nothing staged)
/// - `UnresolvedConflicts` if the index still has conflict entries
/// - `AmendDuringMerge` if `amend` is requested while a merge is in progress
/// - `SignatureError` if git config lacks user.name/email
/// - Various git2 errors for other failures
#[tauri::command]
pub async fn create_commit(
    message: String,
    amend: bool,
    state: State<'_, RepositoryState>,
) -> Result<CommitInfo, GitError> {
    state
        .with_index(move |repo| {
            create_commit_in_repo(repo, &message, amend)
        })
        .await
}

/// Which in-progress operation (if any) the next commit will complete.
#[derive(Debug, Clone, PartialEq, Eq)]
enum PendingOperation {
    None,
    /// A merge: the commit gets HEAD plus these MERGE_HEAD oids as parents.
    Merge(Vec<git2::Oid>),
    /// A cherry-pick (single, or one step of a `git cherry-pick a..b`
    /// sequence): single parent; CHERRY_PICK_HEAD is removed once committed.
    CherryPick,
    /// A revert (single or one step of a sequence): single parent; REVERT_HEAD
    /// is removed once committed.
    Revert,
    /// A rebase stopped on a conflict in REBASE_HEAD, continued with git.
    RebaseStep,
}

fn pending_operation(repo: &git2::Repository) -> Result<PendingOperation, GitError> {
    Ok(match repo.state() {
        git2::RepositoryState::Merge => {
            PendingOperation::Merge(crate::git::repository::merge_head_oids(repo)?)
        }
        git2::RepositoryState::CherryPick | git2::RepositoryState::CherryPickSequence => {
            PendingOperation::CherryPick
        }
        git2::RepositoryState::Revert | git2::RepositoryState::RevertSequence => {
            PendingOperation::Revert
        }
        // Rebases keep their own state directory and are driven by git itself.
        // Only a stop on a conflict leaves a message for the commit to make.
        _ if repo.path().join("rebase-apply").exists() => {
            // The patch and its author are in there, and only git empties it.
            let am = repo.path().join("rebase-apply/applying").exists();
            return Err(GitError::OperationFailed(format!(
                "Stage the resolved files, then run `git {} --continue` in a terminal: it makes \
                 this commit with its original author",
                if am { "am" } else { "rebase" }
            )));
        }
        state
            if state != git2::RepositoryState::Clean
                && ["REBASE_HEAD", "MERGE_MSG"].iter().all(|f| repo.path().join(f).exists()) =>
        {
            PendingOperation::RebaseStep
        }
        _ => PendingOperation::None,
    })
}

/// Remove a file under `.git/`, treating "already gone" as success.
fn remove_state_file(repo: &git2::Repository, name: &str) -> Result<(), GitError> {
    match std::fs::remove_file(repo.path().join(name)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(GitError::Internal(format!("could not remove .git/{name}: {e}"))),
    }
}

/// Whether the sequencer's todo list has no step left after the current one,
/// i.e. the commit just made was the last pick/revert of the sequence.
///
/// Mirrors git's `have_finished_the_last_pick`: `.git/sequencer/todo` starts
/// with the step in progress, so a single-line file means nothing follows.
/// A missing todo (single `git cherry-pick x`, no sequencer) is not "finished"
/// here because there is nothing to remove.
fn sequencer_finished(repo: &git2::Repository) -> bool {
    match std::fs::read_to_string(repo.path().join("sequencer").join("todo")) {
        Ok(todo) => match todo.find('\n') {
            None => true,
            Some(eol) => todo[eol + 1..].is_empty(),
        },
        Err(_) => false,
    }
}

/// Post-commit cleanup for a cherry-pick or revert, as `git commit` does it:
/// drop the `*_HEAD` marker and MERGE_MSG only, leaving `.git/sequencer` in
/// place so `git cherry-pick --continue` / `git revert --continue` can carry
/// on with the remaining steps. Once the last step is committed the sequencer
/// directory is removed too, otherwise git would refuse to start a new
/// cherry-pick ("a cherry-pick or revert is already in progress").
fn finish_sequencer_step(repo: &git2::Repository, head_file: &str) -> Result<(), GitError> {
    remove_state_file(repo, head_file)?;
    remove_state_file(repo, "MERGE_MSG")?;
    remove_state_file(repo, "AUTO_MERGE")?;
    if sequencer_finished(repo) {
        let sequencer = repo.path().join("sequencer");
        std::fs::remove_dir_all(&sequencer).map_err(|e| {
            GitError::Internal(format!("could not remove .git/sequencer: {e}"))
        })?;
    }
    Ok(())
}

/// Files announced with `git add -N` whose content is not staged yet.
pub(crate) fn intent_to_add_paths(index: &git2::Index) -> Vec<std::path::PathBuf> {
    let flag = git2::IndexEntryExtendedFlag::INTENT_TO_ADD.bits();
    index
        .iter()
        .filter(|entry| entry.flags_extended & flag != 0)
        .map(|entry| String::from_utf8_lossy(&entry.path).to_string().into())
        .collect()
}

/// Paths that still have conflict entries in the index.
pub(crate) fn conflicted_paths(index: &git2::Index) -> Result<Vec<String>, GitError> {
    let mut paths = Vec::new();
    for conflict in index.conflicts()?.flatten() {
        let entry = conflict.our.or(conflict.their).or(conflict.ancestor);
        if let Some(entry) = entry {
            paths.push(String::from_utf8_lossy(&entry.path).to_string());
        }
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
}

/// The author of `commit` for a new commit, which is written in UTF-8.
fn author_in_utf8(commit: &git2::Commit<'_>) -> git2::Signature<'static> {
    let author = commit.author();
    let (name, email) = (commit_text(commit, author.name_bytes()), commit_text(commit, author.email_bytes()));
    git2::Signature::new(&name, &email, &author.when()).unwrap_or_else(|_| author.to_owned())
}

/// Synchronous core of [`create_commit`], operating on an open repository.
pub(crate) fn create_commit_in_repo(
    repo: &git2::Repository,
    message: &str,
    amend: bool,
) -> Result<CommitInfo, GitError> {
    let pending = pending_operation(repo)?;

    if amend && matches!(pending, PendingOperation::Merge(_)) {
        return Err(GitError::AmendDuringMerge);
    }
    if amend && pending != PendingOperation::None {
        // Would fold the picked changes into the previous commit; git refuses.
        return Err(GitError::OperationFailed(
            "Cannot amend while a cherry-pick, revert or rebase is in progress; commit it first".to_string(),
        ));
    }

    // Get signature from git config
    let sig = repo.signature().map_err(|e| {
        GitError::SignatureError(format!(
            "Could not determine commit author. Please configure git: {}",
            e.message()
        ))
    })?;

    // Get the index and write tree. A conflicted index cannot be written as a
    // tree; refuse with the list of files that still need resolving.
    let mut index = repo.index()?;
    if index.has_conflicts() {
        return Err(GitError::UnresolvedConflicts(
            conflicted_paths(&index)?.join(", "),
        ));
    }
    // `git add -N` only announces a file; its (empty) entry is never committed.
    // The index file itself is left alone.
    for path in intent_to_add_paths(&index) {
        index.remove_path(&path)?;
    }
    let tree_oid = index.write_tree()?;
    let tree = repo.find_tree(tree_oid)?;

    // Check if there are staged changes by comparing tree to HEAD. A merge
    // commit is meaningful even when its tree equals HEAD's (e.g. every
    // conflict was resolved by keeping "ours"), so skip the check then.
    let has_staged_changes = if matches!(pending, PendingOperation::Merge(_)) {
        true
    } else if amend {
        // For amend, compare new tree to parent's tree (if exists)
        match repo.head() {
            Ok(head) => {
                let head_commit = head.peel_to_commit()?;
                if head_commit.parent_count() == 1 {
                    let parent = head_commit.parent(0)?;
                    tree_oid != parent.tree_id()
                } else {
                    // First commit or merge commit being amended - always allow
                    true
                }
            }
            Err(_) => true, // No HEAD, allow commit
        }
    } else {
        // For normal commit, compare tree to HEAD tree
        match repo.head() {
            Ok(head) => {
                let head_commit = head.peel_to_commit()?;
                tree_oid != head_commit.tree_id()
            }
            Err(e) if e.code() == git2::ErrorCode::UnbornBranch => {
                // First commit - check if tree has any entries
                !tree.is_empty()
            }
            Err(e) => return Err(e.into()),
        }
    };

    if !has_staged_changes {
        return Err(GitError::NoStagedChanges);
    }

    // A picked commit still belongs to whoever wrote it.
    let picked = match pending {
        PendingOperation::CherryPick => {
            Some(repo.revparse_single("CHERRY_PICK_HEAD")?.peel_to_commit()?)
        }
        PendingOperation::RebaseStep => Some(repo.revparse_single("REBASE_HEAD")?.peel_to_commit()?),
        _ => None,
    };
    let picked_author = picked.as_ref().map(author_in_utf8);

    let oid = if commit_needs_git(repo) {
        let options: &[&str] = if amend { &["--amend"] } else { &[] };
        commit_with_git(repo, message, picked_author.as_ref(), options)?
    } else if amend {
        // Like git, amending changes the committer but keeps the author.
        let head = repo.head()?.peel_to_commit()?;
        // Not in the encoding that the commit had: everything is UTF-8 now.
        let encoding = head.message_encoding().ok().flatten().map(|_| "UTF-8");
        let author = author_in_utf8(&head);
        patiently(|| {
            head.amend(Some("HEAD"), Some(&author), Some(&sig), encoding, Some(message), Some(&tree))
        })?
    } else {
        // Normal commit: HEAD is the first parent (if it exists), followed by
        // every MERGE_HEAD when completing a merge.
        match repo.head() {
            Ok(head) => {
                let mut parents = vec![head.peel_to_commit()?];
                if let PendingOperation::Merge(merge_heads) = &pending {
                    for merge_oid in merge_heads {
                        parents.push(repo.find_commit(*merge_oid)?);
                    }
                }
                let parent_refs: Vec<&git2::Commit> = parents.iter().collect();
                let author = picked_author.as_ref().unwrap_or(&sig);
                patiently(|| repo.commit(Some("HEAD"), author, &sig, message, &tree, &parent_refs))?
            }
            Err(e) if e.code() == git2::ErrorCode::UnbornBranch => {
                // First commit - no parent
                patiently(|| repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[]))?
            }
            Err(e) => return Err(e.into()),
        }
    };

    // The operation is now recorded in the commit: drop its state files so git
    // no longer reports it in progress. A cherry-pick/revert must NOT go
    // through `cleanup_state`, which would also wipe `.git/sequencer` and with
    // it the remaining steps of a multi-commit sequence.
    match pending {
        PendingOperation::None => {}
        PendingOperation::Merge(_) => repo.cleanup_state()?,
        PendingOperation::CherryPick => finish_sequencer_step(repo, "CHERRY_PICK_HEAD")?,
        PendingOperation::Revert => finish_sequencer_step(repo, "REVERT_HEAD")?,
        PendingOperation::RebaseStep => remove_state_file(repo, "MERGE_MSG")?,
    }

    // Git would offer it again as the message of the next commit.
    remove_state_file(repo, "SQUASH_MSG")?;

    Ok(CommitInfo {
        oid: oid.to_string(),
        short_oid: format!("{:.7}", oid),
        message: message.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        checkout, commit_file, create_and_checkout, init_repo, stage_file, write_file,
    };

    /// Start merging `topic` into `main` where both sides edited `shared.txt`.
    /// Returns the tip of `topic`; the repo is left in the Merge state with a
    /// conflicted index, exactly as after `git merge topic` reports conflicts.
    fn start_conflicting_merge(repo: &git2::Repository) -> git2::Oid {
        commit_file(repo, "shared.txt", "base\n", "base");
        create_and_checkout(repo, "topic");
        let topic_oid = commit_file(repo, "shared.txt", "topic\n", "topic edit");
        checkout(repo, "main");
        commit_file(repo, "shared.txt", "main\n", "main edit");
        let annotated = repo.find_annotated_commit(topic_oid).unwrap();
        repo.merge(&[&annotated], None, None).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
        assert!(repo.index().unwrap().has_conflicts());
        topic_oid
    }

    fn head_oid(repo: &git2::Repository) -> git2::Oid {
        repo.head().unwrap().peel_to_commit().unwrap().id()
    }

    fn find_commit<'r>(repo: &'r git2::Repository, info: &CommitInfo) -> git2::Commit<'r> {
        repo.find_commit(git2::Oid::from_str(&info.oid).unwrap())
            .unwrap()
    }

    #[test]
    fn commit_during_merge_creates_two_parent_commit_and_clears_merge_state() {
        let (_dir, repo) = init_repo();
        let topic_oid = start_conflicting_merge(&repo);
        let pre_merge_head = head_oid(&repo);

        // Resolve the conflict the way the conflict resolver does: write + stage.
        write_file(&repo, "shared.txt", "resolved\n");
        stage_file(&repo, "shared.txt");
        assert!(!repo.index().unwrap().has_conflicts());

        let info = create_commit_in_repo(&repo, "Merge branch 'topic'", false).unwrap();

        let commit = find_commit(&repo, &info);
        let parents: Vec<git2::Oid> = commit.parent_ids().collect();
        assert_eq!(
            parents,
            vec![pre_merge_head, topic_oid],
            "expected a real merge commit"
        );
        assert_eq!(head_oid(&repo), commit.id());

        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        assert!(!repo.path().join("MERGE_HEAD").exists());
        assert!(!repo.path().join("MERGE_MSG").exists());
        assert!(
            repo.graph_descendant_of(commit.id(), topic_oid).unwrap(),
            "main should now contain topic"
        );
    }

    #[test]
    fn commit_during_merge_with_unresolved_conflicts_is_refused() {
        let (_dir, repo) = init_repo();
        let topic_oid = start_conflicting_merge(&repo);
        let head_before = head_oid(&repo);

        let err = create_commit_in_repo(&repo, "Merge branch 'topic'", false).unwrap_err();

        assert!(
            matches!(err, GitError::UnresolvedConflicts(ref files) if files == "shared.txt"),
            "got {err:?}"
        );
        // Nothing was committed and the merge is still in progress.
        assert_eq!(head_oid(&repo), head_before);
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
        assert!(repo.path().join("MERGE_HEAD").exists());
        assert_eq!(
            crate::git::repository::merge_head_oids(&repo).unwrap(),
            vec![topic_oid]
        );
    }

    #[test]
    fn amend_during_merge_is_refused() {
        let (_dir, repo) = init_repo();
        start_conflicting_merge(&repo);
        write_file(&repo, "shared.txt", "resolved\n");
        stage_file(&repo, "shared.txt");
        let head_before = head_oid(&repo);

        let err = create_commit_in_repo(&repo, "oops", true).unwrap_err();

        assert!(matches!(err, GitError::AmendDuringMerge), "got {err:?}");
        assert_eq!(head_oid(&repo), head_before);
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
    }

    #[test]
    fn merge_commit_is_allowed_even_when_tree_matches_head() {
        // Resolving every conflict by keeping "ours" leaves the tree identical to
        // HEAD's; git still creates the merge commit, and so must we.
        let (_dir, repo) = init_repo();
        let topic_oid = start_conflicting_merge(&repo);
        write_file(&repo, "shared.txt", "main\n");
        stage_file(&repo, "shared.txt");

        let info = create_commit_in_repo(&repo, "Merge branch 'topic'", false).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(commit.parent_count(), 2);
        assert_eq!(commit.parent_id(1).unwrap(), topic_oid);
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn plain_commit_still_has_a_single_parent() {
        let (_dir, repo) = init_repo();
        let head_before = head_oid(&repo);
        write_file(&repo, "a.txt", "hello\n");
        stage_file(&repo, "a.txt");

        let info = create_commit_in_repo(&repo, "add a", false).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), vec![head_before]);
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn plain_commit_with_nothing_staged_is_refused() {
        let (_dir, repo) = init_repo();
        let err = create_commit_in_repo(&repo, "empty", false).unwrap_err();
        assert!(matches!(err, GitError::NoStagedChanges), "got {err:?}");
    }

    #[test]
    fn commit_during_cherry_pick_clears_cherry_pick_state() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        let picked = commit_file(&repo, "picked.txt", "picked\n", "picked commit");
        checkout(&repo, "main");
        let head_before = head_oid(&repo);
        let picked_commit = repo.find_commit(picked).unwrap();
        repo.cherrypick(&picked_commit, None).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::CherryPick);

        let info = create_commit_in_repo(&repo, "picked commit", false).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), vec![head_before]);
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        assert!(!repo.path().join("CHERRY_PICK_HEAD").exists());
        assert!(!repo.path().join("MERGE_MSG").exists());
    }

    /// Two commits on `topic` to pick/revert; returns their oids in order.
    fn two_topic_commits(repo: &git2::Repository) -> (git2::Oid, git2::Oid) {
        create_and_checkout(repo, "topic");
        let first = commit_file(repo, "one.txt", "one\n", "first pick");
        let second = commit_file(repo, "two.txt", "two\n", "second pick");
        checkout(repo, "main");
        (first, second)
    }

    /// Lay down the `.git/sequencer` directory git creates for a multi-commit
    /// `git cherry-pick a..b` / `git revert a..b`, with `todo` listing the
    /// step in progress first, exactly as git's `save_todo` writes it.
    fn write_sequencer(repo: &git2::Repository, action: &str, steps: &[git2::Oid]) {
        let dir = repo.path().join("sequencer");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("head"), format!("{}\n", head_oid(repo))).unwrap();
        let todo: String = steps
            .iter()
            .map(|oid| format!("{action} {oid:.7} subject\n"))
            .collect();
        std::fs::write(dir.join("todo"), todo).unwrap();
    }

    #[test]
    fn commit_during_cherry_pick_sequence_keeps_sequencer_for_continue() {
        let (_dir, repo) = init_repo();
        let (first, second) = two_topic_commits(&repo);
        let head_before = head_oid(&repo);

        // `git cherry-pick topic~1..topic` stopped on the first step.
        repo.cherrypick(&repo.find_commit(first).unwrap(), None).unwrap();
        write_sequencer(&repo, "pick", &[first, second]);
        assert_eq!(repo.state(), git2::RepositoryState::CherryPickSequence);
        assert!(repo.path().join("MERGE_MSG").exists());

        let info = create_commit_in_repo(&repo, "first pick", false).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), vec![head_before]);
        assert!(!repo.path().join("CHERRY_PICK_HEAD").exists());
        assert!(!repo.path().join("MERGE_MSG").exists());
        // The remaining step is still there for `git cherry-pick --continue`.
        assert!(repo.path().join("sequencer").join("todo").exists());
        assert!(repo.path().join("sequencer").join("head").exists());
        // Without CHERRY_PICK_HEAD libgit2 no longer reports a pick in progress.
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn commit_of_last_cherry_pick_in_sequence_removes_sequencer_like_git() {
        let (_dir, repo) = init_repo();
        let (_first, second) = two_topic_commits(&repo);

        // Only the last step is left in todo.
        repo.cherrypick(&repo.find_commit(second).unwrap(), None).unwrap();
        write_sequencer(&repo, "pick", &[second]);
        assert_eq!(repo.state(), git2::RepositoryState::CherryPickSequence);

        create_commit_in_repo(&repo, "second pick", false).unwrap();

        assert!(!repo.path().join("CHERRY_PICK_HEAD").exists());
        assert!(!repo.path().join("sequencer").exists());
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn commit_during_revert_sequence_keeps_sequencer_for_continue() {
        let (_dir, repo) = init_repo();
        let first = commit_file(&repo, "one.txt", "one\n", "first");
        let second = commit_file(&repo, "two.txt", "two\n", "second");
        let head_before = head_oid(&repo);

        // `git revert HEAD~2..HEAD` reverts `second` first, then `first`.
        repo.revert(&repo.find_commit(second).unwrap(), None).unwrap();
        write_sequencer(&repo, "revert", &[second, first]);
        assert_eq!(repo.state(), git2::RepositoryState::RevertSequence);

        let info = create_commit_in_repo(&repo, "Revert \"second\"", false).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), vec![head_before]);
        assert!(!repo.path().join("REVERT_HEAD").exists());
        assert!(!repo.path().join("MERGE_MSG").exists());
        assert!(repo.path().join("sequencer").join("todo").exists());
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        assert!(!repo.workdir().unwrap().join("two.txt").exists());
    }

    /// Run the real `git` binary in the repo's working tree, isolated from the
    /// user's global config. Returns `None` when git is not installed.
    fn real_git(repo: &git2::Repository, args: &[&str]) -> Option<std::process::Output> {
        std::process::Command::new("git")
            .args(args)
            .current_dir(repo.workdir().unwrap())
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_EDITOR", "true")
            .output()
            .ok()
    }

    #[test]
    fn real_git_cherry_pick_continue_resumes_after_app_commit() {
        // End-to-end: `git cherry-pick a..b` stops on a conflict, the user
        // resolves and commits in the app, then `git cherry-pick --continue`
        // must pick up the remaining commit.
        let (_dir, repo) = init_repo();
        commit_file(&repo, "shared.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "shared.txt", "topic\n", "first pick");
        commit_file(&repo, "two.txt", "two\n", "second pick");
        checkout(&repo, "main");
        commit_file(&repo, "shared.txt", "main\n", "main edit");

        let Some(pick) = real_git(&repo, &["cherry-pick", "main..topic"]) else {
            eprintln!("git not installed, skipping");
            return;
        };
        assert!(!pick.status.success(), "first pick should conflict");
        assert_eq!(repo.state(), git2::RepositoryState::CherryPickSequence);

        write_file(&repo, "shared.txt", "resolved\n");
        stage_file(&repo, "shared.txt");
        create_commit_in_repo(&repo, "first pick (resolved)", false).unwrap();
        assert!(repo.path().join("sequencer").exists());

        let cont = real_git(&repo, &["cherry-pick", "--continue"]).unwrap();
        assert!(
            cont.status.success(),
            "continue failed: {}",
            String::from_utf8_lossy(&cont.stderr)
        );
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.message().unwrap().trim(), "second pick");
        assert!(repo.workdir().unwrap().join("two.txt").exists());
        assert!(!repo.path().join("sequencer").exists());
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn sequencer_finished_only_when_todo_has_a_single_step() {
        let (_dir, repo) = init_repo();
        assert!(!sequencer_finished(&repo), "no sequencer at all");

        let dir = repo.path().join("sequencer");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("todo"), "pick aaaaaaa one\npick bbbbbbb two\n").unwrap();
        assert!(!sequencer_finished(&repo));

        std::fs::write(dir.join("todo"), "pick bbbbbbb two\n").unwrap();
        assert!(sequencer_finished(&repo));

        std::fs::write(dir.join("todo"), "pick bbbbbbb two").unwrap();
        assert!(sequencer_finished(&repo));
    }

    #[test]
    fn amend_replaces_the_last_commit_and_keeps_its_author() {
        let (_dir, repo) = init_repo();
        let parent = head_oid(&repo);
        write_file(&repo, "a.txt", "one\n");
        stage_file(&repo, "a.txt");
        let bob = git2::Signature::new("Bob", "bob@x.y", &git2::Time::new(1_000_000, 60)).unwrap();
        let tree = repo.index().unwrap().write_tree().unwrap();
        let parent_commit = repo.find_commit(parent).unwrap();
        let me = repo.signature().unwrap();
        repo.commit(Some("HEAD"), &bob, &me, "old", &repo.find_tree(tree).unwrap(), &[&parent_commit])
            .unwrap();
        write_file(&repo, "b.txt", "two\n");
        stage_file(&repo, "b.txt");

        let info = create_commit_in_repo(&repo, "new", true).unwrap();

        let commit = find_commit(&repo, &info);
        assert_eq!(head_oid(&repo), commit.id());
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), vec![parent]);
        assert_eq!(commit.message().unwrap(), "new");
        assert_eq!(commit.tree().unwrap().len(), 2);
        assert_eq!(commit.author().name().unwrap(), "Bob");
        assert_eq!(commit.author().when().seconds(), 1_000_000);
        assert_eq!(commit.committer().name().unwrap(), "Test");
    }

    #[test]
    fn amend_keeps_the_parents_of_a_merge_commit() {
        let (_dir, repo) = init_repo();
        start_conflicting_merge(&repo);
        write_file(&repo, "shared.txt", "main\n");
        stage_file(&repo, "shared.txt");
        create_commit_in_repo(&repo, "merge", false).unwrap();

        // Same tree as its first parent: still allowed for a merge.
        let info = create_commit_in_repo(&repo, "better message", true).unwrap();
        assert_eq!(find_commit(&repo, &info).parent_count(), 2);
    }

    #[test]
    fn amend_during_cherry_pick_is_refused() {
        let (_dir, repo) = init_repo();
        let (first, _) = two_topic_commits(&repo);
        let head_before = head_oid(&repo);
        repo.cherrypick(&repo.find_commit(first).unwrap(), None).unwrap();

        create_commit_in_repo(&repo, "oops", true).unwrap_err();
        assert_eq!(head_oid(&repo), head_before);
        assert_eq!(repo.state(), git2::RepositoryState::CherryPick);
    }

    #[test]
    fn commit_during_cherry_pick_keeps_the_original_author() {
        let (_dir, repo) = init_repo();
        let (first, _) = two_topic_commits(&repo);
        let bob = git2::Signature::new("Bob", "bob@x.y", &git2::Time::new(1_000_000, 60)).unwrap();
        let theirs = repo
            .find_commit(first)
            .unwrap()
            .amend(None, Some(&bob), None, None, None, None)
            .unwrap();
        repo.cherrypick(&repo.find_commit(theirs).unwrap(), None).unwrap();

        let info = create_commit_in_repo(&repo, "first pick", false).unwrap();
        let commit = find_commit(&repo, &info);
        assert_eq!(commit.author().name().unwrap(), "Bob");
        assert_eq!(commit.author().when().seconds(), 1_000_000);
        assert_eq!(commit.committer().name().unwrap(), "Test");
    }

    /// Commit `message` by René, both in Latin-1.
    fn latin1_commit(repo: &git2::Repository, message: &[u8]) -> git2::Oid {
        let tree = repo.index().unwrap().write_tree().unwrap();
        let parent = head_oid(repo);
        let mut raw = format!("tree {tree}\nparent {parent}\n").into_bytes();
        raw.extend_from_slice(b"author Ren\xe9 <r@x> 1700000000 +0100\n");
        raw.extend_from_slice(b"committer Ren\xe9 <r@x> 1700000000 +0100\n");
        raw.extend_from_slice(b"encoding ISO-8859-1\n\n");
        raw.extend_from_slice(message);
        let oid = repo.odb().unwrap().write(git2::ObjectType::Commit, &raw).unwrap();
        repo.reference("refs/heads/main", oid, true, "").unwrap();
        oid
    }

    #[test]
    fn amending_a_commit_in_another_encoding_starts_from_its_message() {
        let (_dir, repo) = init_repo();
        latin1_commit(&repo, b"caf\xe9\n\ncr\xe8me\n");
        let last = last_commit_message(&repo).unwrap();
        assert_eq!((last.subject.as_str(), last.body.as_deref()), ("caf\u{e9}", Some("cr\u{e8}me")));
    }

    #[test]
    fn a_commit_in_another_encoding_is_amended_and_picked_legibly() {
        use crate::gitflow::test_support::git;
        let (_dir, repo) = init_repo();
        write_file(&repo, "a.txt", "a\n");
        stage_file(&repo, "a.txt");
        let latin1 = latin1_commit(&repo, b"caf\xe9\n");
        let shown = || git(&repo, &["log", "-1", "--format=%an|%s"]);

        create_commit_in_repo(&repo, "th\u{e9}", true).unwrap();
        assert_eq!(shown(), "Ren\u{e9}|th\u{e9}");

        // With libgit2, then with git because of a hook.
        for hook in [false, true] {
            repo.reset(repo.find_commit(latin1).unwrap().parent(0).unwrap().as_object(), git2::ResetType::Hard, None)
                .unwrap();
            git(&repo, &["cherry-pick", "--no-commit", &latin1.to_string()]);
            std::fs::write(repo.path().join("CHERRY_PICK_HEAD"), format!("{latin1}\n")).unwrap();
            if hook {
                let path = repo.path().join("hooks/pre-commit");
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(&path, "#!/bin/sh\n").unwrap();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
                }
            }
            create_commit_in_repo(&repo, "th\u{e9}", false).unwrap();
            assert_eq!(shown(), "Ren\u{e9}|th\u{e9}", "hook: {hook}");
        }
    }

    #[test]
    fn commit_during_a_rebase_keeps_the_original_author() {
        let (_dir, repo) = init_repo();
        commit_file(&repo, "shared.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "shared.txt", "topic\n", "topic");
        let bob = git2::Signature::new("Bob", "bob@x.y", &git2::Time::new(1_000_000, 60)).unwrap();
        let tip = repo.head().unwrap().peel_to_commit().unwrap();
        tip.amend(Some("HEAD"), Some(&bob), None, None, None, None).unwrap();
        commit_file(&repo, "two.txt", "two\n", "second");
        checkout(&repo, "main");
        commit_file(&repo, "shared.txt", "main\n", "main edit");
        checkout(&repo, "topic");
        if real_git(&repo, &["rebase", "main"]).is_none() {
            eprintln!("git not installed, skipping");
            return;
        }
        let repo = git2::Repository::open(repo.path()).unwrap();
        write_file(&repo, "shared.txt", "resolved\n");
        stage_file(&repo, "shared.txt");

        let info = create_commit_in_repo(&repo, "topic", false).unwrap();

        assert_eq!(find_commit(&repo, &info).author().name().unwrap(), "Bob");
        // Another commit before continuing is one's own.
        write_file(&repo, "mine.txt", "mine\n");
        stage_file(&repo, "mine.txt");
        let info = create_commit_in_repo(&repo, "mine", false).unwrap();
        assert_eq!(find_commit(&repo, &info).author().name().unwrap(), "Test");
        let cont = real_git(&repo, &["rebase", "--continue"]).unwrap();
        assert!(cont.status.success(), "{cont:?}");
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!((head.message().unwrap().trim(), head.parent_id(0).unwrap()), ("second", find_commit(&repo, &info).id()));
    }

    #[test]
    fn a_patch_being_applied_is_left_for_git_to_commit() {
        use crate::gitflow::test_support::git;
        let (_dir, repo) = init_repo();
        commit_file(&repo, "shared.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "shared.txt", "topic\n", "topic");
        git(&repo, &["commit", "--quiet", "--amend", "--no-edit", "--author", "Bob <bob@x.y>"]);
        checkout(&repo, "main");
        commit_file(&repo, "shared.txt", "main\n", "main edit");
        checkout(&repo, "topic");
        crate::git::cli::run_git(&repo, &["rebase", "--apply", "main"], &[], &[]).unwrap_err();
        write_file(&repo, "shared.txt", "resolved\n");
        git(&repo, &["add", "shared.txt"]);

        let err = create_commit_in_repo(&repo, "topic", false).unwrap_err().to_string();

        assert!(err.contains("git rebase --continue"), "{err}");
        git(&repo, &["rebase", "--continue"]);
        assert_eq!(git(&repo, &["log", "-1", "--format=%an %s"]), "Bob topic");
    }

    #[test]
    fn work_put_aside_by_a_merge_comes_back_with_its_commit() {
        use crate::gitflow::test_support::{git, read_file};
        let (_dir, repo) = init_repo();
        commit_file(&repo, "other.txt", "other\n", "other");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "shared.txt", "topic\n", "topic");
        checkout(&repo, "main");
        commit_file(&repo, "shared.txt", "main\n", "main");
        write_file(&repo, "other.txt", "unfinished\n");
        let args = ["merge", "--autostash", "topic"];
        crate::git::cli::run_git(&repo, &args, &[], &[]).unwrap_err();
        assert_eq!(read_file(&repo, "other.txt"), "other\n");
        write_file(&repo, "shared.txt", "resolved\n");
        git(&repo, &["add", "shared.txt"]);

        create_commit_in_repo(&repo, "merge", false).unwrap();

        assert_eq!(read_file(&repo, "other.txt"), "unfinished\n");
    }

    #[test]
    fn the_message_of_a_squash_does_not_outlive_its_commit() {
        use crate::gitflow::test_support::git;
        let (dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "topic.txt", "topic\n", "topic");
        checkout(&repo, "main");
        git(&repo, &["merge", "--quiet", "--squash", "topic"]);
        assert!(dir.path().join(".git/SQUASH_MSG").exists());

        create_commit_in_repo(&repo, "squashed", false).unwrap();

        assert!(!dir.path().join(".git/SQUASH_MSG").exists());
    }

    #[cfg(unix)]
    fn install_script(path: &std::path::Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn commit_hooks_are_run_and_obeyed() {
        let (_dir, repo) = init_repo();
        let hooks = repo.path().join("hooks");
        let before = head_oid(&repo);
        write_file(&repo, "a.txt", "one\n");
        stage_file(&repo, "a.txt");

        install_script(&hooks.join("pre-commit"), "echo lint failed >&2; exit 1");
        let err = create_commit_in_repo(&repo, "work", false).unwrap_err();
        assert!(err.to_string().ends_with("Git refused the commit: lint failed"), "{err}");
        assert_eq!(head_oid(&repo), before);

        std::fs::remove_file(hooks.join("pre-commit")).unwrap();
        install_script(&hooks.join("commit-msg"), "echo 'Ticket: 1' >> \"$1\"");
        let info = create_commit_in_repo(&repo, "work\n\n# 1 kept", false).unwrap();
        let commit = find_commit(&repo, &info);
        assert_eq!(commit.message().unwrap(), "work\n\n# 1 kept\nTicket: 1\n");
        assert_eq!(commit.parent_ids().collect::<Vec<_>>(), [before]);

        let info = create_commit_in_repo(&repo, "reworded", true).unwrap();
        assert_eq!(find_commit(&repo, &info).parent_ids().collect::<Vec<_>>(), [before]);
    }

    #[cfg(unix)]
    #[test]
    fn commits_and_merges_are_signed_when_configured() {
        let (dir, repo) = init_repo();
        let gpg = dir.path().join(".git/fake-gpg");
        let mut config = repo.config().unwrap();
        config.set_bool("commit.gpgsign", true).unwrap();
        config.set_str("gpg.program", gpg.to_str().unwrap()).unwrap();
        config.set_str("user.signingkey", "test").unwrap();
        install_script(&gpg, "cat > /dev/null; echo '[GNUPG:] SIG_CREATED ' >&2; echo SIGNED");
        let signed = |repo: &git2::Repository, oid| repo.extract_signature(&oid, None).is_ok();
        let theirs = {
            create_and_checkout(&repo, "topic");
            commit_file(&repo, "t.txt", "t\n", "topic")
        };
        checkout(&repo, "main");
        write_file(&repo, "a.txt", "one\n");
        stage_file(&repo, "a.txt");
        create_commit_in_repo(&repo, "work", false).unwrap();
        let ours = head_oid(&repo);
        assert!(signed(&repo, ours));

        install_script(&gpg, "exit 2");
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap_err();
        assert_eq!((head_oid(&repo), repo.state()), (ours, git2::RepositoryState::Clean));
        assert!(!dir.path().join("t.txt").exists());
        crate::gitflow::merge::merge_no_ff(&repo, "topic", "main", "m").unwrap_err();
        assert_eq!((head_oid(&repo), repo.state()), (ours, git2::RepositoryState::Clean));
        assert!(!dir.path().join("t.txt").exists());

        install_script(&gpg, "cat > /dev/null; echo '[GNUPG:] SIG_CREATED ' >&2; echo SIGNED");
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();
        let merge = repo.head().unwrap().peel_to_commit().unwrap();
        assert!(signed(&repo, merge.id()));
        assert_eq!(merge.parent_ids().collect::<Vec<_>>(), [ours, theirs]);
        assert_eq!(merge.message().unwrap().trim(), "Merge branch 'topic' into main");
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn a_file_announced_with_intent_to_add_is_not_committed() {
        let (_dir, repo) = init_repo();
        write_file(&repo, "announced.txt", "later\n");
        write_file(&repo, "staged.txt", "now\n");
        stage_file(&repo, "staged.txt");
        if real_git(&repo, &["add", "-N", "announced.txt"]).is_none() {
            eprintln!("git not installed, skipping");
            return;
        }
        let repo = git2::Repository::open(repo.path()).unwrap();

        let status = crate::git::staging::staging_status(&repo).unwrap();
        assert_eq!(status.staged.len(), 1, "{:?}", status.staged);
        assert_eq!(status.unstaged.len(), 1);

        let info = create_commit_in_repo(&repo, "one", false).unwrap();
        let tree = find_commit(&repo, &info).tree().unwrap();
        assert!(tree.get_name("staged.txt").is_some());
        assert!(tree.get_name("announced.txt").is_none());
    }
}
