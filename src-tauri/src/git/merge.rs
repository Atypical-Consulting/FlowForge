use git2::BranchType;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::io::ErrorKind;
use std::path::PathBuf;
use tauri::State;

use crate::git::branch::{changed_paths, checkout_tree_safe, ensure_no_operation_in_progress};
use crate::git::cli::{git_available, run_git, run_hook};
use crate::git::commit::conflicted_paths;
use crate::git::download::{all_or_nothing, download_for_merge};
use crate::git::error::GitError;
use crate::git::repository::{RepositoryState, patiently};
use crate::git::transport;

/// Result of merge analysis.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum MergeAnalysisResult {
    /// Already merged, nothing to do
    UpToDate,
    /// Can fast-forward without merge commit
    FastForward,
    /// Requires merge commit
    Normal,
    /// HEAD doesn't exist yet
    Unborn,
}

/// Result of a merge operation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    /// Whether the merge was successful
    pub success: bool,
    /// Analysis result (what type of merge was performed)
    pub analysis: MergeAnalysisResult,
    /// OID of merge commit (if created)
    pub commit_oid: Option<String>,
    /// True if fast-forward was used
    pub fast_forwarded: bool,
    /// True if conflicts remain
    pub has_conflicts: bool,
    /// List of conflicted file paths
    pub conflicted_files: Vec<String>,
}

/// Status of an in-progress merge.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MergeStatus {
    /// Whether a merge is currently in progress
    pub in_progress: bool,
    /// List of conflicted file paths
    pub conflicted_files: Vec<String>,
}

/// Subject line `git merge` would use for merging `source_ref` (a full
/// reference name, e.g. `refs/heads/topic`) into `target_branch`.
///
/// Mirrors `git fmt-merge-msg`: local branches become `branch 'x'`,
/// remote-tracking branches `remote-tracking branch 'origin/x'`, tags
/// `tag 'x'` and anything else `commit '<oid>'`. Like git (default
/// `merge.suppressDest=master`), ` into <branch>` is omitted only when the
/// target branch is `master`.
pub(crate) fn merge_commit_subject(
    source_ref: &str,
    source_oid: git2::Oid,
    target_branch: &str,
) -> String {
    let source = if let Some(name) = source_ref.strip_prefix("refs/heads/") {
        format!("branch '{name}'")
    } else if let Some(name) = source_ref.strip_prefix("refs/remotes/") {
        format!("remote-tracking branch '{name}'")
    } else if let Some(name) = source_ref.strip_prefix("refs/tags/") {
        format!("tag '{name}'")
    } else {
        format!("commit '{source_oid}'")
    };
    if target_branch == "master" {
        format!("Merge {source}")
    } else {
        format!("Merge {source} into {target_branch}")
    }
}

/// Full `.git/MERGE_MSG` contents git prepares when a merge stops on
/// conflicts: the subject, a blank line, then a `# Conflicts:` comment block
/// listing each conflicted path on a `#\t<path>` line.
pub(crate) fn merge_message_with_conflicts(subject: &str, conflicted_files: &[String]) -> String {
    let mut msg = format!("{subject}\n");
    if !conflicted_files.is_empty() {
        msg.push_str("\n# Conflicts:\n");
        for path in conflicted_files {
            msg.push_str(&format!("#\t{path}\n"));
        }
    }
    msg
}

/// Resolve `name` as a local branch, falling back to a remote-tracking branch
/// (`origin/topic`) so both can be merged.
fn find_source_branch<'r>(
    repo: &'r git2::Repository,
    name: &str,
) -> Result<git2::Branch<'r>, GitError> {
    repo.find_branch(name, BranchType::Local)
        .or_else(|_| repo.find_branch(name, BranchType::Remote))
        .map_err(|_| GitError::BranchNotFound(name.to_string()))
}

/// `git merge --no-ff`, committing with `message` unless there is none. Returns
/// whether it went through: `false` leaves the merge and its conflicts pending.
pub(crate) fn merge_into_working_tree(
    repo: &git2::Repository,
    source: &git2::AnnotatedCommit<'_>,
    message: Option<&str>,
) -> Result<bool, GitError> {
    // Before touching anything: without an identity the merge would stop halfway.
    repo.signature().map_err(|e| {
        GitError::SignatureError(format!(
            "Could not determine commit author. Please configure git: {}",
            e.message()
        ))
    })?;

    if !git_available() {
        return merge_with_libgit2(repo, source, message);
    }
    download_for_merge(repo, source.id(), None, None)?;
    let head = repo.head()?.peel_to_commit()?;
    let base = repo.merge_base(head.id(), source.id()).ok();
    let files = [source.id(), head.id()].map(|side| (base, side));
    let oid = source.id().to_string();
    // The name ends up in the conflict markers. A tag of that name comes first.
    let refname = source.refname().unwrap_or(&oid);
    let short = refname.trim_start_matches("refs/heads/").trim_start_matches("refs/remotes/");
    let same = repo.revparse_single(short).is_ok_and(|object| object.id() == source.id());
    let name = if same { short } else { refname };

    let mut args = vec!["-c", "merge.autoStash=false", "merge", "--quiet", "--no-ff", "--no-squash"];
    args.push("--allow-unrelated-histories");
    match message {
        Some(message) => args.extend(["--commit", "--no-edit", "-m", message]),
        None => args.push("--no-commit"),
    }
    args.push(name);
    let Err(printed) = all_or_nothing(repo, &files, &args) else {
        return Ok(true);
    };
    if repo.state() == git2::RepositoryState::Merge {
        // Without conflicts left when git remembered how to resolve them.
        if repo.index()?.has_conflicts() || printed.contains("Automatic merge failed") {
            return Ok(false);
        }
        let _ = abort_merge_in_repo(repo);
        return Err(GitError::OperationFailed(format!("Git refused the merge: {printed}")));
    }
    match overwritten_by_merge(repo, source.id()) {
        Ok(files) if !files.is_empty() => Err(GitError::CheckoutWouldOverwrite(files.join(", "))),
        _ => Err(transport::error(&printed)),
    }
}

/// [`merge_into_working_tree`] without git.
fn merge_with_libgit2(
    repo: &git2::Repository,
    source: &git2::AnnotatedCommit<'_>,
    message: Option<&str>,
) -> Result<bool, GitError> {
    let head = repo.head()?.peel_to_commit()?;
    if let Err(e) = repo.merge(&[source], None, None) {
        return match overwritten_by_merge(repo, source.id()) {
            Ok(files) if !files.is_empty() => {
                Err(GitError::CheckoutWouldOverwrite(files.join(", ")))
            }
            _ => Err(e.into()),
        };
    }
    let mut index = repo.index()?;
    if index.has_conflicts() {
        return Ok(false);
    }
    if let Some(message) = message {
        let tree = repo.find_tree(index.write_tree()?)?;
        let author = repo.signature()?;
        let source = repo.find_commit(source.id())?;
        repo.commit(Some("HEAD"), &author, &author, message, &tree, &[&head, &source])?;
        repo.cleanup_state()?;
    }
    Ok(true)
}

/// Everything staged, and what the merge changes that was edited on disk.
fn overwritten_by_merge(
    repo: &git2::Repository,
    source: git2::Oid,
) -> Result<Vec<String>, git2::Error> {
    let head = repo.head()?.peel_to_commit()?;
    let base = repo.find_commit(repo.merge_base(head.id(), source)?)?.tree()?;
    let source = repo.find_commit(source)?.tree()?;
    let mut opts = git2::DiffOptions::new();
    opts.include_untracked(true).recurse_untracked_dirs(true);

    let incoming = changed_paths(&repo.diff_tree_to_tree(Some(&base), Some(&source), None)?);
    let mut files = changed_paths(&repo.diff_index_to_workdir(None, Some(&mut opts))?);
    files.retain(|path| incoming.contains(path));
    files.extend(changed_paths(&repo.diff_tree_to_index(Some(&head.tree()?), None, None)?));
    let mut files: Vec<String> = files.iter().map(|p| p.display().to_string()).collect();
    files.sort();
    Ok(files)
}

/// Synchronous core of [`merge_branch`], operating on an open repository.
pub(crate) fn merge_branch_in_repo(
    repo: &git2::Repository,
    source_branch: &str,
) -> Result<MergeResult, GitError> {
    // Find source branch and get its commit
    let branch = find_source_branch(repo, source_branch)?;
    ensure_no_operation_in_progress(repo, "merge")?;
    let source_commit = branch.get().peel_to_commit()?;
    let source_ref = branch.get().name()?.to_string();

    // Build the annotated commit from the *reference* (not the oid) so libgit2
    // records the branch name in the merge state, exactly like `git merge x`.
    let annotated = repo.reference_to_annotated_commit(branch.get())?;

    // Run merge analysis
    let (analysis, preference) = repo.merge_analysis(&[&annotated])?;

    // Handle up-to-date case
    if analysis.is_up_to_date() {
        return Ok(MergeResult {
            success: true,
            analysis: MergeAnalysisResult::UpToDate,
            commit_oid: None,
            fast_forwarded: false,
            has_conflicts: false,
            conflicted_files: vec![],
        });
    }

    // Handle unborn HEAD
    if analysis.is_unborn() {
        return Ok(MergeResult {
            success: false,
            analysis: MergeAnalysisResult::Unborn,
            commit_oid: None,
            fast_forwarded: false,
            has_conflicts: false,
            conflicted_files: vec![],
        });
    }

    let head = repo.head()?;
    let target_branch = head.shorthand().unwrap_or("HEAD").to_string();
    let subject = merge_commit_subject(&source_ref, source_commit.id(), &target_branch);

    // `merge.ff = only`
    if preference.is_fastforward_only() && !analysis.is_fast_forward() {
        return Err(GitError::OperationFailed(format!(
            "'{source_branch}' cannot be fast-forwarded and merge.ff is set to 'only'"
        )));
    }

    // Handle fast-forward, unless `merge.ff = false`
    if analysis.is_fast_forward() && !preference.is_no_fast_forward() {
        let refname = head.name()?;

        // Update the working directory first using a SAFE checkout so that
        // uncommitted local changes are not silently discarded. A safe
        // checkout fails (rather than overwriting) if the FF target would
        // clobber dirty files, matching `git merge`'s refusal to fast-forward
        // over local changes. Doing this before moving the ref also ensures
        // HEAD is not left advanced on a dirty working tree.
        checkout_tree_safe(repo, source_commit.as_object())?;

        // Update reference to point to source commit
        let log = format!("merge {source_branch}: fast-forward");
        patiently(|| repo.reference(refname, source_commit.id(), true, &log))?;
        run_hook(repo, "post-merge", &["0"]);

        return Ok(MergeResult {
            success: true,
            analysis: MergeAnalysisResult::FastForward,
            commit_oid: Some(source_commit.id().to_string()),
            fast_forwarded: true,
            has_conflicts: false,
            conflicted_files: vec![],
        });
    }

    if !merge_into_working_tree(repo, &annotated, Some(&subject))? {
        let conflicted_files = conflicted_paths(&repo.index()?)?;

        // libgit2 writes MERGE_MSG as "Merge branch 'x'" without git's
        // " into <target>" part; rewrite it the way git does so the commit
        // form prefill and the eventual merge commit read like git's.
        std::fs::write(
            repo.path().join("MERGE_MSG"),
            merge_message_with_conflicts(&subject, &conflicted_files),
        )
        .map_err(|e| GitError::Internal(format!("could not write MERGE_MSG: {e}")))?;

        return Ok(MergeResult {
            success: false,
            analysis: MergeAnalysisResult::Normal,
            commit_oid: None,
            fast_forwarded: false,
            has_conflicts: true,
            conflicted_files,
        });
    }

    Ok(MergeResult {
        success: true,
        analysis: MergeAnalysisResult::Normal,
        commit_oid: Some(repo.head()?.peel_to_commit()?.id().to_string()),
        fast_forwarded: false,
        has_conflicts: false,
        conflicted_files: vec![],
    })
}

/// Merge a source branch into the current branch.
#[tauri::command]
pub async fn merge_branch(
    source_branch: String,
    state: State<'_, RepositoryState>,
) -> Result<MergeResult, GitError> {
    state
        .with_index(move |repo| {
            merge_branch_in_repo(repo, &source_branch)
        })
        .await
}

fn merge_status(repo: &git2::Repository) -> Result<MergeStatus, GitError> {
    let in_progress = repo.state() == git2::RepositoryState::Merge;

    let conflicted_files = if in_progress {
        conflicted_paths(&repo.index()?)?
    } else {
        Vec::new()
    };

    Ok(MergeStatus {
        in_progress,
        conflicted_files,
    })
}

/// Get the status of an in-progress merge.
#[tauri::command]
pub async fn get_merge_status(state: State<'_, RepositoryState>) -> Result<MergeStatus, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        merge_status(&repo)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Undo a merge in progress, like `git merge --abort`.
///
/// Only what the merge touched goes back to HEAD. A merge may start with
/// uncommitted edits in unrelated files, so a hard reset would destroy them.
pub(crate) fn abort_merge_in_repo(repo: &git2::Repository) -> Result<(), GitError> {
    if repo.state() != git2::RepositoryState::Merge {
        return Err(GitError::NoMergeInProgress);
    }
    // Git refuses when a file is both staged and edited since.
    if git_available() && run_git(repo, &["merge", "--abort"], &[], &[]).is_ok() {
        return Ok(());
    }
    let workdir = repo
        .workdir()
        .ok_or_else(|| GitError::OperationFailed("This repository is bare".to_string()))?;
    let head_tree = repo.head()?.peel_to_tree()?;
    let mut index = repo.index()?;

    let mut touched: std::collections::BTreeSet<PathBuf> =
        conflicted_paths(&index)?.into_iter().map(PathBuf::from).collect();
    let diff = repo.diff_tree_to_index(Some(&head_tree), Some(&index), None)?;
    for delta in diff.deltas() {
        touched.extend([delta.old_file().path(), delta.new_file().path()].into_iter().flatten().map(PathBuf::from));
    }

    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.force().disable_pathspec_match(true).update_index(false);
    let mut restore = false;
    for path in &touched {
        if head_tree.get_path(path).is_ok() {
            checkout.path(path)?;
            restore = true;
            continue;
        }
        // Brought in by the merge.
        let file = workdir.join(path);
        match std::fs::remove_file(&file) {
            Ok(()) => {
                // Only succeeds on directories this leaves empty.
                let mut dir = file.parent();
                while let Some(parent) = dir.filter(|d| *d != workdir) {
                    if std::fs::remove_dir(parent).is_err() {
                        break;
                    }
                    dir = parent.parent();
                }
            }
            Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {}
            // A submodule's directory stays, as with git.
            Err(_) if file.is_dir() => {}
            Err(e) => {
                return Err(GitError::OperationFailed(format!(
                    "Failed to remove {}: {e}",
                    path.display()
                )));
            }
        }
    }
    // An empty path list would mean "everything".
    if restore {
        repo.checkout_tree(head_tree.as_object(), Some(&mut checkout))?;
    }
    index.read_tree(&head_tree)?;
    patiently(|| index.write())?;

    // Clean up merge state (MERGE_HEAD, MERGE_MSG, etc.)
    repo.cleanup_state()?;
    Ok(())
}

/// Abort an in-progress merge.
#[tauri::command]
pub async fn abort_merge(state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state.with_index(|repo| abort_merge_in_repo(repo)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        checkout, commit_file, commit_filter, create_and_checkout, git, init_repo, read_file,
        write_file,
    };

    /// `main` and `topic` both edit `shared.txt` (conflict) on top of a shared base.
    fn diverge_with_conflict(repo: &git2::Repository) {
        commit_file(repo, "shared.txt", "base\n", "base");
        create_and_checkout(repo, "topic");
        commit_file(repo, "shared.txt", "topic\n", "topic edit");
        checkout(repo, "main");
        commit_file(repo, "shared.txt", "main\n", "main edit");
    }

    /// `main` and `topic` touch different files, so they merge cleanly.
    fn diverge_cleanly(repo: &git2::Repository) {
        create_and_checkout(repo, "topic");
        commit_file(repo, "topic.txt", "topic\n", "topic edit");
        checkout(repo, "main");
        commit_file(repo, "main.txt", "main\n", "main edit");
    }

    fn merge_msg(repo: &git2::Repository) -> String {
        std::fs::read_to_string(repo.path().join("MERGE_MSG")).unwrap()
    }

    fn merge_commit<'r>(repo: &'r git2::Repository, result: &MergeResult) -> git2::Commit<'r> {
        let oid = git2::Oid::from_str(result.commit_oid.as_deref().unwrap()).unwrap();
        repo.find_commit(oid).unwrap()
    }

    #[test]
    fn conflicted_merge_writes_git_style_merge_msg_with_conflicts_block() {
        let (_dir, repo) = init_repo();
        diverge_with_conflict(&repo);

        let result = merge_branch_in_repo(&repo, "topic").unwrap();

        assert!(result.has_conflicts);
        assert_eq!(result.conflicted_files, vec!["shared.txt".to_string()]);
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
        assert_eq!(
            merge_msg(&repo),
            "Merge branch 'topic' into main\n\n# Conflicts:\n#\tshared.txt\n"
        );
        assert_eq!(
            crate::git::repository::merge_message(&repo).as_deref(),
            Some("Merge branch 'topic' into main\n\n# Conflicts:\n#\tshared.txt")
        );
    }

    #[test]
    fn clean_merge_commits_with_git_style_subject() {
        let (_dir, repo) = init_repo();
        diverge_cleanly(&repo);

        let result = merge_branch_in_repo(&repo, "topic").unwrap();

        assert!(result.success);
        assert!(!result.fast_forwarded);
        let commit = merge_commit(&repo, &result);
        assert_eq!(commit.message().unwrap().trim_end(), "Merge branch 'topic' into main");
        assert_eq!(commit.parent_count(), 2);
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        assert!(!repo.path().join("MERGE_MSG").exists());
    }

    #[test]
    fn merge_into_master_omits_the_into_part_like_git() {
        // git's default `merge.suppressDest=master` drops " into master".
        let (_dir, repo) = init_repo();
        diverge_cleanly(&repo);
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("master", &head, false).unwrap();
        checkout(&repo, "master");

        let result = merge_branch_in_repo(&repo, "topic").unwrap();

        assert_eq!(
            merge_commit(&repo, &result).message().unwrap().trim_end(),
            "Merge branch 'topic'"
        );
    }

    #[test]
    fn remote_tracking_source_uses_git_wording() {
        let (_dir, repo) = init_repo();
        diverge_cleanly(&repo);
        // Turn `topic` into a remote-tracking branch `origin/topic`.
        let topic_oid = repo.refname_to_id("refs/heads/topic").unwrap();
        repo.reference("refs/remotes/origin/topic", topic_oid, false, "fake fetch")
            .unwrap();
        repo.find_branch("topic", BranchType::Local)
            .unwrap()
            .delete()
            .unwrap();

        let result = merge_branch_in_repo(&repo, "origin/topic").unwrap();

        assert_eq!(
            merge_commit(&repo, &result).message().unwrap().trim_end(),
            "Merge remote-tracking branch 'origin/topic' into main"
        );
    }

    #[test]
    fn unknown_branch_is_reported() {
        let (_dir, repo) = init_repo();
        let err = merge_branch_in_repo(&repo, "nope").unwrap_err();
        assert!(
            matches!(err, GitError::BranchNotFound(ref b) if b == "nope"),
            "got {err:?}"
        );
    }

    #[test]
    fn merge_commit_subject_covers_tags_and_bare_commits() {
        let oid = git2::Oid::from_str("585521ce585521ce585521ce585521ce585521ce").unwrap();
        assert_eq!(
            merge_commit_subject("refs/tags/v1", oid, "develop"),
            "Merge tag 'v1' into develop"
        );
        assert_eq!(
            merge_commit_subject("HEAD", oid, "develop"),
            format!("Merge commit '{oid}' into develop")
        );
        assert_eq!(
            merge_message_with_conflicts("Merge branch 'a' into b", &[]),
            "Merge branch 'a' into b\n"
        );
    }

    #[test]
    fn aborting_a_merge_keeps_unrelated_local_edits() {
        let (dir, repo) = init_repo();
        commit_file(&repo, "notes.txt", "old\n", "notes");
        diverge_with_conflict(&repo);
        checkout(&repo, "topic");
        std::fs::create_dir(dir.path().join("new")).unwrap();
        commit_file(&repo, "new/topic.txt", "topic\n", "new file");
        checkout(&repo, "main");
        write_file(&repo, "notes.txt", "precious\n");
        write_file(&repo, "untracked.txt", "mine\n");
        assert!(merge_branch_in_repo(&repo, "topic").unwrap().has_conflicts);

        abort_merge_in_repo(&repo).unwrap();

        assert_eq!(read_file(&repo, "notes.txt"), "precious\n");
        assert_eq!(read_file(&repo, "untracked.txt"), "mine\n");
        assert_eq!(read_file(&repo, "shared.txt"), "main\n");
        assert!(!dir.path().join("new").exists());
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        let status: Vec<_> = repo
            .statuses(Some(git2::StatusOptions::new().include_untracked(true)))
            .unwrap()
            .iter()
            .map(|e| (e.path().unwrap().to_string(), e.status()))
            .collect();
        assert_eq!(
            status,
            [
                ("notes.txt".to_string(), git2::Status::WT_MODIFIED),
                ("untracked.txt".to_string(), git2::Status::WT_NEW),
            ]
        );
    }

    #[test]
    fn status_lists_a_conflict_on_a_file_deleted_on_our_side() {
        let (dir, repo) = init_repo();
        commit_file(&repo, "gone.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "gone.txt", "topic\n", "topic edit");
        checkout(&repo, "main");
        std::fs::remove_file(dir.path().join("gone.txt")).unwrap();
        let mut index = repo.index().unwrap();
        index.remove_path(std::path::Path::new("gone.txt")).unwrap();
        index.write().unwrap();
        commit_file(&repo, "other.txt", "x\n", "delete");

        assert!(merge_branch_in_repo(&repo, "topic").unwrap().has_conflicts);
        assert_eq!(merge_status(&repo).unwrap().conflicted_files, ["gone.txt"]);
    }

    #[test]
    fn a_merge_without_an_identity_changes_nothing() {
        let (dir, repo) = init_repo();
        diverge_cleanly(&repo);
        repo.config().unwrap().set_str("user.name", "").unwrap();

        let err = merge_branch_in_repo(&repo, "topic").unwrap_err();

        assert!(matches!(err, GitError::SignatureError(_)), "got {err:?}");
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
        assert!(!dir.path().join("topic.txt").exists());
    }

    /// `notes.txt` staged as "mine", with the file on disk back to its HEAD version.
    fn stage_only(repo: &git2::Repository, content: &str) {
        let head = read_file(repo, "notes.txt");
        write_file(repo, "notes.txt", content);
        crate::gitflow::test_support::stage_file(repo, "notes.txt");
        write_file(repo, "notes.txt", &head);
    }

    fn staged(repo: &git2::Repository) -> String {
        let index = repo.index().unwrap();
        let entry = index.get_path(std::path::Path::new("notes.txt"), 0).unwrap();
        String::from_utf8(repo.find_blob(entry.id).unwrap().content().to_vec()).unwrap()
    }

    #[test]
    fn a_fast_forward_does_not_discard_staged_work() {
        let (_dir, repo) = init_repo();
        let before = commit_file(&repo, "notes.txt", "old\n", "notes");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "notes.txt", "topic\n", "topic edit");
        checkout(&repo, "main");
        stage_only(&repo, "mine\n");

        let err = merge_branch_in_repo(&repo, "topic").unwrap_err();

        assert!(matches!(err, GitError::CheckoutWouldOverwrite(ref f) if f == "notes.txt"), "{err:?}");
        assert_eq!(staged(&repo), "mine\n");
        assert_eq!(repo.head().unwrap().target(), Some(before));
    }

    #[test]
    fn a_refused_merge_names_the_files_in_the_way() {
        for (file, stage) in [("notes.txt", true), ("shared.txt", false), ("new.txt", false)] {
            let (_dir, repo) = init_repo();
            commit_file(&repo, "notes.txt", "old\n", "notes");
            commit_file(&repo, "shared.txt", "old\n", "shared");
            diverge_cleanly(&repo);
            checkout(&repo, "topic");
            commit_file(&repo, "new.txt", "topic\n", "new");
            commit_file(&repo, "shared.txt", "topic\n", "shared");
            checkout(&repo, "main");
            write_file(&repo, "main.txt", "not touched by topic\n");
            write_file(&repo, file, "mine\n");
            if stage {
                crate::gitflow::test_support::stage_file(&repo, file);
            }

            let err = merge_branch_in_repo(&repo, "topic").unwrap_err();

            assert!(matches!(err, GitError::CheckoutWouldOverwrite(ref f) if f == file), "{err:?}");
            assert_eq!(read_file(&repo, file), "mine\n");
            assert_eq!(repo.state(), git2::RepositoryState::Clean);
        }
    }

    #[test]
    fn no_merge_starts_during_another_operation() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        let picked = commit_file(&repo, "topic.txt", "topic\n", "topic edit");
        checkout(&repo, "main");
        repo.cherrypick(&repo.find_commit(picked).unwrap(), None).unwrap();
        let before = repo.head().unwrap().target();

        let err = merge_branch_in_repo(&repo, "topic").unwrap_err();

        assert!(err.to_string().contains("a cherry-pick is in progress"), "{err}");
        assert_eq!(repo.head().unwrap().target(), before);
        assert_eq!(repo.state(), git2::RepositoryState::CherryPick);
    }

    #[test]
    fn the_merge_ff_setting_is_respected() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "topic.txt", "topic\n", "topic edit");
        checkout(&repo, "main");
        repo.config().unwrap().set_str("merge.ff", "false").unwrap();
        let result = merge_branch_in_repo(&repo, "topic").unwrap();
        assert!(!result.fast_forwarded);
        assert_eq!(merge_commit(&repo, &result).parent_count(), 2);

        create_and_checkout(&repo, "other");
        commit_file(&repo, "other.txt", "x\n", "other");
        checkout(&repo, "main");
        let before = commit_file(&repo, "main.txt", "x\n", "main");
        repo.config().unwrap().set_str("merge.ff", "only").unwrap();
        merge_branch_in_repo(&repo, "other").unwrap_err();
        assert_eq!(repo.head().unwrap().target(), Some(before));
        assert_eq!(repo.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn a_merge_runs_the_filters_and_merge_drivers_of_the_repository() {
        let (_dir, repo) = init_repo();
        commit_filter(&repo);
        git(&repo, &["config", "merge.keep.driver", "true"]);
        commit_file(&repo, ".gitattributes", "*.up filter=up\nshared.txt merge=keep\n", "keep");
        diverge_with_conflict(&repo);
        checkout(&repo, "topic");
        commit_file(&repo, "a.up", "text\n", "add a");
        checkout(&repo, "main");

        assert!(merge_branch_in_repo(&repo, "topic").unwrap().success);

        assert_eq!(read_file(&repo, "a.up"), "TEXT\n");
        assert_eq!(read_file(&repo, "shared.txt"), "main\n");
        assert_eq!(git(&repo, &["status", "--short"]), "");
    }

    #[cfg(unix)]
    #[test]
    fn a_hook_can_refuse_a_merge() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = init_repo();
        diverge_cleanly(&repo);
        let before = repo.head().unwrap().target();
        let hook = dir.path().join(".git/hooks/pre-merge-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\necho not on Fridays >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();

        let refused = merge_branch_in_repo(&repo, "topic").unwrap_err().to_string();

        assert!(refused.contains("not on Fridays"), "{refused}");
        assert_eq!((repo.head().unwrap().target(), repo.state()), (before, git2::RepositoryState::Clean));
        assert!(!dir.path().join("topic.txt").exists());
    }
}
