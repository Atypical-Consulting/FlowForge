use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use tauri::State;

use crate::git::cli::{git_available, run_git, run_hook};
use crate::git::download::{EMPTY_TREE, all_or_nothing, download_files};
use crate::git::error::GitError;
use crate::git::history::commit_text;
use crate::git::repository::{RepositoryState, patiently};
use crate::git::transport;

/// How many commits a local branch is ahead/behind its upstream.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AheadBehind {
    /// Commits on local not yet on upstream
    pub ahead: u32,
    /// Commits on upstream not yet on local
    pub behind: u32,
    /// Short name of the upstream (`origin/main`), if the branch has one
    pub upstream: Option<String>,
}

/// Information about a branch (local or remote).
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BranchInfo {
    /// Branch name (e.g., "main", "feature/login", "origin/feature/x")
    pub name: String,
    /// True if this is the currently checked out branch
    pub is_head: bool,
    /// Short OID of the branch tip commit (7 chars)
    pub last_commit_oid: String,
    /// Summary line of the tip commit
    pub last_commit_message: String,
    /// Whether branch is merged into HEAD (None if IS head)
    pub is_merged: Option<bool>,
    /// True for remote tracking branches, false for local
    pub is_remote: bool,
    /// Remote name (e.g., "origin") for remote branches, None for local
    pub remote_name: Option<String>,
}

/// Whether every commit of `tip` is reachable from `head`. Unrelated histories
/// (an orphan `gh-pages` branch) have no merge base and are simply not merged.
fn is_merged_into(
    repo: &git2::Repository,
    head: git2::Oid,
    tip: git2::Oid,
) -> Result<bool, git2::Error> {
    Ok(head == tip || repo.graph_descendant_of(head, tip)?)
}

/// Those of `tips` with commits that `head` lacks. A single walk for all of
/// them: asking for each branch in turn takes seconds with a few hundred.
fn unmerged_tips(
    repo: &git2::Repository,
    head: git2::Oid,
    tips: &HashSet<git2::Oid>,
) -> Result<HashSet<git2::Oid>, git2::Error> {
    let mut walk = repo.revwalk()?;
    for tip in tips {
        walk.push(*tip)?;
    }
    walk.hide(head)?;
    let mut unmerged = HashSet::new();
    for oid in walk {
        let oid = oid?;
        if tips.contains(&oid) {
            unmerged.insert(oid);
        }
    }
    Ok(unmerged)
}

/// The branches of one kind with their last commit, and the tips that `head`
/// does not contain. Leaves out a branch without a commit.
#[allow(clippy::type_complexity)]
fn branches_and_unmerged<'r>(
    repo: &'r git2::Repository,
    head: Option<git2::Oid>,
    kind: git2::BranchType,
) -> Result<(Vec<(git2::Branch<'r>, git2::Commit<'r>)>, HashSet<git2::Oid>), git2::Error> {
    let mut branches = Vec::new();
    for branch in repo.branches(Some(kind))? {
        let (branch, _) = branch?;
        if let Ok(commit) = branch.get().peel_to_commit() {
            branches.push((branch, commit));
        }
    }
    let tips: HashSet<_> = branches.iter().map(|(_, commit)| commit.id()).collect();
    let unmerged = match head {
        Some(head) => unmerged_tips(repo, head, &tips)?,
        None => tips,
    };
    Ok((branches, unmerged))
}

/// List all local branches of the repository at `repo_path`.
///
/// Opens a fresh repository handle, so the result always reflects the refs
/// currently on disk — including branches created or checked out after the
/// repository was opened, whether by the app (gitflow start) or externally.
pub fn list_local_branches(repo_path: &Path) -> Result<Vec<BranchInfo>, GitError> {
    let repo = git2::Repository::open(repo_path)?;
    let head = head_if_born(&repo)?;
    local_branches(&repo, head.as_ref())
}

fn head_if_born(repo: &git2::Repository) -> Result<Option<git2::Reference<'_>>, git2::Error> {
    match repo.head() {
        Ok(head) => Ok(Some(head)),
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => Ok(None),
        Err(e) => Err(e),
    }
}

fn local_branches(
    repo: &git2::Repository,
    head: Option<&git2::Reference<'_>>,
) -> Result<Vec<BranchInfo>, GitError> {
    let head_oid = head.map(|head| head.peel_to_commit()).transpose()?.map(|commit| commit.id());
    let (listed, unmerged) = branches_and_unmerged(repo, head_oid, git2::BranchType::Local)?;
    let mut branches = Vec::new();

    for (branch, commit) in listed {
        // Leave out a branch that cannot be shown (non-UTF-8 name, missing tip
        // commit) rather than failing the whole list because of it.
        let Ok(name) = branch.name().map(str::to_string) else {
            continue;
        };

        // `Branch::is_head` reads HEAD again each time.
        let is_head = head.is_some_and(|head| head.name_bytes() == branch.get().name_bytes());
        let last_commit_oid = format!("{:.7}", commit.id());
        let last_commit_message = commit_text(&commit, commit.summary_bytes().unwrap_or_default());

        let is_merged = (!is_head).then(|| !unmerged.contains(&commit.id()));

        branches.push(BranchInfo {
            name,
            is_head,
            last_commit_oid,
            last_commit_message,
            is_merged,
            is_remote: false,
            remote_name: None,
        });
    }

    // Sort: current branch first, then alphabetically
    branches.sort_by(|a, b| {
        if a.is_head != b.is_head {
            b.is_head.cmp(&a.is_head)
        } else {
            a.name.cmp(&b.name)
        }
    });

    Ok(branches)
}

/// List all local branches in the repository.
#[tauri::command]
pub async fn list_branches(state: State<'_, RepositoryState>) -> Result<Vec<BranchInfo>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || list_local_branches(&repo_path))
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Paths of every file `diff` mentions.
pub(crate) fn changed_paths(diff: &git2::Diff<'_>) -> HashSet<PathBuf> {
    diff.deltas()
        .flat_map(|d| [d.old_file().path(), d.new_file().path()])
        .flatten()
        .map(Path::to_path_buf)
        .collect()
}

/// Paths whose staged content a checkout of `target` would replace: staged
/// differently from HEAD, changed between HEAD and `target`, and not already
/// staged as `target` has them. libgit2 only compares the working tree, so it
/// misses a staged change whose file was put back to the HEAD version.
fn staged_paths_overwritten_by(
    repo: &git2::Repository,
    target: &git2::Object<'_>,
) -> Result<Vec<String>, GitError> {
    let head = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
    let mut staged = changed_paths(&repo.diff_tree_to_index(head.as_ref(), None, None)?);
    if staged.is_empty() {
        return Ok(Vec::new());
    }
    let target = target.peel_to_tree()?;
    let incoming = changed_paths(&repo.diff_tree_to_tree(head.as_ref(), Some(&target), None)?);
    let unlike_target = changed_paths(&repo.diff_tree_to_index(Some(&target), None, None)?);
    staged.retain(|p| incoming.contains(p) && unlike_target.contains(p));

    let mut staged: Vec<String> = staged.iter().map(|p| p.display().to_string()).collect();
    staged.sort();
    Ok(staged)
}

/// Update the index and working tree to `target` with a *safe* checkout.
///
/// Local modifications that do not overlap with the differences between the
/// current HEAD tree and `target` are carried over (`git checkout` semantics).
/// Any file whose local changes would have to be overwritten aborts the whole
/// checkout with [`GitError::CheckoutWouldOverwrite`] listing those paths, and
/// nothing is modified.
///
/// Git does it: libgit2 writes Git LFS pointers instead of the files, brings
/// back what a sparse checkout leaves out and deletes submodules with the work
/// in them.
pub(crate) fn checkout_tree_safe(
    repo: &git2::Repository,
    target: &git2::Object<'_>,
) -> Result<(), GitError> {
    if !git_available() {
        return checkout_with_libgit2(repo, target, false);
    }
    let from = head_if_born(repo)?.map(|head| head.peel_to_tree()).transpose()?.map(|tree| tree.id());
    download_files(repo, from, target.id(), None, None)?;
    let to = target.peel_to_tree()?.id();
    let files = [(from, to)];
    let (from, to) = (from.map_or(EMPTY_TREE.to_string(), |oid| oid.to_string()), to.to_string());
    // `read-tree` takes a file whose times alone changed for an edited one. This
    // fails when there are real edits, which is not for here to judge.
    let _ = run_git(repo, &["update-index", "-q", "--refresh"], &[], &[]);
    let Err(printed) = all_or_nothing(repo, &files, &["read-tree", "-m", "-u", &from, &to]) else {
        return Ok(());
    };
    let named = |before: &str| printed.split_once(before)?.1.split_once('\'').map(|(path, _)| path);
    let in_the_way =
        ["Entry '", "file '", "Updating '", "Removing '"].iter().find_map(|before| named(before));
    // Windows keeps a file that is open from being replaced, or even read: git
    // then takes it for an edited one.
    let unreadable = |path: &&str| {
        let file = repo.workdir().map(|folder| std::fs::File::open(folder.join(path)));
        cfg!(windows) && file.is_some_and(|file| file.is_err_and(|e| e.raw_os_error() == Some(32)))
    };
    if let Some(path) = named("unable to unlink old '").or(in_the_way.filter(unreadable)) {
        return Err(GitError::OperationFailed(format!(
            "Cannot replace {path}: another program has it open, or its folder cannot be written"
        )));
    }
    // Git stops at the first file in the way. Name them all.
    if let Err(e @ GitError::CheckoutWouldOverwrite(_)) = checkout_with_libgit2(repo, target, true) {
        return Err(e);
    }
    Err(match in_the_way {
        Some(path) => GitError::CheckoutWouldOverwrite(path.to_string()),
        None => transport::error(&printed),
    })
}

/// [`checkout_tree_safe`] without git, or only its checks (`dry_run`).
fn checkout_with_libgit2(
    repo: &git2::Repository,
    target: &git2::Object<'_>,
    dry_run: bool,
) -> Result<(), GitError> {
    let staged = staged_paths_overwritten_by(repo, target)?;
    if !staged.is_empty() {
        return Err(GitError::CheckoutWouldOverwrite(staged.join(", ")));
    }

    let conflicts = std::cell::RefCell::new(Vec::<String>::new());

    let result = {
        let mut opts = git2::build::CheckoutBuilder::new();
        opts.safe()
            .notify_on(git2::CheckoutNotificationType::CONFLICT)
            .notify(|_, path, _, _, _| {
                if let Some(path) = path {
                    conflicts.borrow_mut().push(path.display().to_string());
                }
                true
            });
        if dry_run {
            opts.dry_run();
        }
        repo.checkout_tree(target, Some(&mut opts))
    };

    match result {
        Ok(()) => Ok(()),
        Err(e) if e.code() == git2::ErrorCode::Conflict => {
            let mut paths = conflicts.into_inner();
            paths.sort();
            paths.dedup();
            if paths.is_empty() {
                Err(GitError::CheckoutWouldOverwrite(e.message().to_string()))
            } else {
                Err(GitError::CheckoutWouldOverwrite(paths.join(", ")))
            }
        }
        Err(e) => Err(GitError::from(e)),
    }
}

/// Refuse to `action` while a merge, cherry-pick, revert or rebase is pending.
///
/// Moving HEAD or starting another merge under it would attach the pending
/// operation to the wrong commit, or silently drop it.
pub(crate) fn ensure_no_operation_in_progress(
    repo: &git2::Repository,
    action: &str,
) -> Result<(), GitError> {
    use git2::RepositoryState as S;
    let operation = match repo.state() {
        S::Clean | S::Bisect => return Ok(()),
        S::Merge => "a merge",
        S::CherryPick | S::CherryPickSequence => "a cherry-pick",
        S::Revert | S::RevertSequence => "a revert",
        _ => "a rebase",
    };
    Err(GitError::OperationFailed(format!(
        "Cannot {action} while {operation} is in progress. Finish or abort it first."
    )))
}

/// Switch HEAD to the local branch `branch_name` (`git checkout <branch>`).
///
/// The index and working tree are brought to the branch tip with a safe
/// [`checkout_tree_safe`] *before* HEAD is moved. libgit2 uses the current
/// HEAD tree as the checkout baseline: if HEAD were moved first, the files of
/// the previous branch would look like local edits of the new branch and a
/// safe checkout would leave them in place, turning the switch into a
/// `git reset --soft` with a pile of staged changes on the wrong branch.
/// Doing the checkout first also means a refused switch leaves HEAD, index and
/// working tree exactly as they were.
pub(crate) fn switch_to_local_branch(
    repo: &git2::Repository,
    branch_name: &str,
) -> Result<(), GitError> {
    let branch = repo
        .find_branch(branch_name, git2::BranchType::Local)
        .map_err(|_| GitError::BranchNotFound(branch_name.to_string()))?;
    if branch.is_head() {
        return Ok(());
    }
    ensure_no_operation_in_progress(repo, "switch branches")?;
    if is_checked_out_in_a_worktree(repo, branch_name) {
        return Err(GitError::OperationFailed(format!(
            "Branch '{}' is already checked out in another worktree",
            branch_name
        )));
    }
    let commit = branch.get().peel_to_commit()?;

    let before = repo.head().ok().and_then(|head| head.target()).unwrap_or(git2::Oid::ZERO_SHA1);
    // Working tree and index first; only move HEAD once that succeeded.
    checkout_tree_safe(repo, commit.as_object())?;

    // `Repository::set_head` repeats the worktree check above, but it also
    // fails when any entry of `.git/worktrees` is damaged. That would strike
    // after the files were already switched, so write HEAD directly.
    let head = repo.find_reference("HEAD")?;
    let from = match head.symbolic_target()? {
        Some(target) => target.trim_start_matches("refs/heads/").to_string(),
        None => head.target().map(|oid| oid.to_string()).unwrap_or_default(),
    };
    let (to, log) = (
        format!("refs/heads/{branch_name}"),
        format!("checkout: moving from {from} to {branch_name}"),
    );
    patiently(|| repo.reference_symbolic("HEAD", &to, true, &log))?;
    run_hook(repo, "post-checkout", &[&before.to_string(), &commit.id().to_string(), "1"]);
    Ok(())
}

/// Whether the main or any linked worktree has `branch_name` checked out.
fn is_checked_out_in_a_worktree(repo: &git2::Repository, branch_name: &str) -> bool {
    let refname = format!("refs/heads/{}", branch_name);
    let head_is_branch = |wt: &git2::Repository| {
        !wt.is_bare()
            && wt.find_reference("HEAD").is_ok_and(|head| {
                head.symbolic_target().ok().flatten() == Some(refname.as_str())
            })
    };

    if git2::Repository::open(repo.commondir()).is_ok_and(|main| head_is_branch(&main)) {
        return true;
    }
    let Ok(names) = repo.worktrees() else {
        return false;
    };
    names.iter().filter_map(Result::ok).any(|name| {
        repo.find_worktree(name)
            .and_then(|wt| git2::Repository::open_from_worktree(&wt))
            .is_ok_and(|wt| head_is_branch(&wt))
    })
}

/// Switch to a branch that was just created, removing it again if the switch
/// is refused so that a failed "create and check out" leaves nothing behind.
fn switch_or_delete_new_branch(
    repo: &git2::Repository,
    name: &str,
    branch: &mut git2::Branch<'_>,
) -> Result<(), GitError> {
    switch_to_local_branch(repo, name).inspect_err(|_| {
        let _ = branch.delete();
    })
}

/// Commit HEAD points at, or [`GitError::EmptyRepository`] before the first one.
pub(crate) fn head_commit(repo: &git2::Repository) -> Result<git2::Commit<'_>, GitError> {
    match repo.head() {
        Ok(head) => Ok(head.peel_to_commit()?),
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => Err(GitError::EmptyRepository),
        Err(e) => Err(e.into()),
    }
}

/// Create a new branch from `target_oid`, or from HEAD.
#[tauri::command]
pub async fn create_branch(
    name: String,
    checkout: bool,
    target_oid: Option<String>,
    state: State<'_, RepositoryState>,
) -> Result<BranchInfo, GitError> {
    state
        .with_index(move |repo| {
            // Validate branch name
            if !git2::Branch::name_is_valid(&name)? {
                return Err(GitError::InvalidBranchName(name));
            }

            // Check if branch already exists
            if repo.find_branch(&name, git2::BranchType::Local).is_ok() {
                return Err(GitError::BranchAlreadyExists(name));
            }

            let target = match target_oid {
                Some(oid) => repo.find_commit(git2::Oid::from_str(&oid)?)?,
                None => head_commit(repo)?,
            };

            // Create branch
            let mut branch = patiently(|| repo.branch(&name, &target, false))?;

            // Optionally checkout the new branch
            if checkout {
                switch_or_delete_new_branch(repo, &name, &mut branch)?;
            }

            let commit = branch.get().peel_to_commit()?;

            Ok(BranchInfo {
                name: name.clone(),
                is_head: checkout,
                last_commit_oid: format!("{:.7}", commit.id()),
                last_commit_message: commit_text(&commit, commit.summary_bytes().unwrap_or_default()),
                is_merged: if checkout {
                    None
                } else {
                    Some(is_merged_into(repo, head_commit(repo)?.id(), commit.id())?)
                },
                is_remote: false,
                remote_name: None,
            })
        })
        .await
}

/// Switch to an existing branch.
#[tauri::command]
pub async fn checkout_branch(
    branch_name: String,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            switch_to_local_branch(repo, &branch_name)
        })
        .await
}

/// Delete `name` unless it is checked out or, without `force`, holds commits
/// that HEAD does not have. Nothing is merged into a HEAD without commits.
fn delete_local_branch(
    repo: &git2::Repository,
    name: &str,
    force: bool,
) -> Result<(), GitError> {
    let mut branch = repo
        .find_branch(name, git2::BranchType::Local)
        .map_err(|_| GitError::BranchNotFound(name.to_string()))?;

    if branch.is_head() {
        return Err(GitError::CannotDeleteCurrentBranch);
    }

    if !force {
        ensure_merged(repo, &branch, name)?;
    }

    patiently(|| branch.delete())?;
    Ok(())
}

/// Fail with [`GitError::BranchNotMerged`] if deleting `branch` could lose
/// commits, i.e. HEAD does not contain them all.
pub(crate) fn ensure_merged(
    repo: &git2::Repository,
    branch: &git2::Branch<'_>,
    name: &str,
) -> Result<(), GitError> {
    let tip = branch.get().peel_to_commit()?.id();
    let merged = match repo.head() {
        Ok(head) => is_merged_into(repo, head.peel_to_commit()?.id(), tip)?,
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => false,
        Err(e) => return Err(e.into()),
    };
    if merged {
        Ok(())
    } else {
        Err(GitError::BranchNotMerged(name.to_string()))
    }
}

/// Delete a local branch.
#[tauri::command]
pub async fn delete_branch(
    branch_name: String,
    force: bool,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        delete_local_branch(&repo, &branch_name, force)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Remote owning the tracking branch `name` ("origin/x"). Remote names may
/// themselves contain slashes, so the first path segment is not enough.
fn remote_of(repo: &git2::Repository, name: &str) -> Option<String> {
    let remote = repo.branch_remote_name(&format!("refs/remotes/{name}")).ok()?;
    std::str::from_utf8(&remote).ok().map(str::to_string)
}

/// List all branches (local and optionally remote) in the repository.
#[tauri::command]
pub async fn list_all_branches(
    include_remote: bool,
    state: State<'_, RepositoryState>,
) -> Result<Vec<BranchInfo>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        let head = head_if_born(&repo)?;

        // Always include local branches
        let mut branches = local_branches(&repo, head.as_ref())?;

        // Optionally include remote branches
        if include_remote {
            let head_oid = head.map(|head| head.peel_to_commit()).transpose()?.map(|c| c.id());
            let (listed, unmerged) =
                branches_and_unmerged(&repo, head_oid, git2::BranchType::Remote)?;
            for (branch, commit) in listed {
                // Not UTF-8: leave it out, not the whole list.
                let Ok(name) = branch.name().map(str::to_string) else {
                    continue;
                };

                // Skip HEAD references (e.g., "origin/HEAD")
                if name.ends_with("/HEAD") {
                    continue;
                }

                let remote_name = remote_of(&repo, &name).or_else(|| {
                    // Tracking ref of a remote that is no longer configured.
                    name.split('/').next().map(str::to_string)
                });

                let last_commit_oid = format!("{:.7}", commit.id());
                let last_commit_message = commit_text(&commit, commit.summary_bytes().unwrap_or_default());

                let is_merged = Some(!unmerged.contains(&commit.id()));

                branches.push(BranchInfo {
                    name,
                    is_head: false,
                    last_commit_oid,
                    last_commit_message,
                    is_merged,
                    is_remote: true,
                    remote_name,
                });
            }
        }

        // Sort: local HEAD first, then local alphabetically, then remote alphabetically
        branches.sort_by(|a, b| {
            if a.is_head != b.is_head {
                return b.is_head.cmp(&a.is_head);
            }
            if a.is_remote != b.is_remote {
                return a.is_remote.cmp(&b.is_remote);
            }
            a.name.cmp(&b.name)
        });

        Ok(branches)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Checkout a remote branch by creating a local tracking branch.
#[tauri::command]
pub async fn checkout_remote_branch(
    remote_branch: String,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            checkout_remote_in_repo(repo, &remote_branch)
        })
        .await
}

fn checkout_remote_in_repo(repo: &git2::Repository, remote_branch: &str) -> Result<(), GitError> {
    // Parse local name from remote branch (e.g., "origin/feature/x" -> "feature/x")
    let local_name = remote_of(repo, remote_branch)
        .and_then(|remote| remote_branch.strip_prefix(&format!("{remote}/")))
        .or_else(|| remote_branch.split_once('/').map(|(_, rest)| rest))
        .map(str::to_string)
        .ok_or_else(|| {
            GitError::InvalidBranchName(format!(
                "Invalid remote branch format: {}",
                remote_branch
            ))
        })?;

    // Check if a local branch with that name already exists
    if repo
        .find_branch(&local_name, git2::BranchType::Local)
        .is_ok()
    {
        return switch_to_local_branch(repo, &local_name);
    }

    // Find the remote reference
    let remote_ref = repo
        .find_branch(remote_branch, git2::BranchType::Remote)
        .map_err(|_| GitError::BranchNotFound(remote_branch.to_string()))?;

    let commit = remote_ref.get().peel_to_commit()?;

    // Create a local branch from that commit
    let mut local_branch = patiently(|| repo.branch(&local_name, &commit, false))?;

    // Set the upstream tracking
    patiently(|| local_branch.set_upstream(Some(remote_branch)))?;

    // Checkout the new local branch
    switch_or_delete_new_branch(repo, &local_name, &mut local_branch)
}

/// A recently checked-out branch extracted from the reflog.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RecentCheckout {
    /// Branch name (bare, without refs/heads/ prefix)
    pub name: String,
    /// Unix timestamp in milliseconds when the checkout occurred
    #[specta(type = Number)]
    pub last_checkout_ms: f64,
}

/// Result of deleting a single branch in a batch operation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BranchDeleteResult {
    /// Branch name that was targeted
    pub name: String,
    /// Whether the branch was successfully deleted
    pub deleted: bool,
    /// Error message if deletion failed
    pub error: Option<String>,
}

/// Result of a batch branch deletion operation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BatchDeleteResult {
    /// Per-branch results
    pub results: Vec<BranchDeleteResult>,
    /// Count of successfully deleted branches
    pub total_deleted: u32,
    /// Count of branches that failed to delete
    pub total_failed: u32,
}

/// Get recently checked-out branches from the HEAD reflog.
#[tauri::command]
pub async fn get_recent_checkouts(
    limit: Option<u32>,
    state: State<'_, RepositoryState>,
) -> Result<Vec<RecentCheckout>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;
    let max = limit.unwrap_or(10) as usize;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        let reflog = repo
            .reflog("HEAD")
            .map_err(|e| GitError::OperationFailed(e.message().to_string()))?;

        let mut seen = HashSet::new();
        let mut recent = Vec::new();

        for entry in reflog.iter() {
            let msg = entry.message().ok().flatten().unwrap_or("");
            if let Some(branch_name) = msg
                .strip_prefix("checkout: moving from ")
                .and_then(|rest| rest.rsplit(" to ").next())
            {
                // Skip detached HEAD entries (40-char hex hashes)
                if branch_name.len() == 40 && branch_name.chars().all(|c| c.is_ascii_hexdigit()) {
                    continue;
                }

                if seen.insert(branch_name.to_string()) {
                    let timestamp_secs = entry.committer().when().seconds();
                    recent.push(RecentCheckout {
                        name: branch_name.to_string(),
                        last_checkout_ms: (timestamp_secs as f64) * 1000.0,
                    });
                    if recent.len() >= max {
                        break;
                    }
                }
            }
        }

        Ok(recent)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Delete multiple local branches in a single batch operation.
#[tauri::command]
pub async fn batch_delete_branches(
    branch_names: Vec<String>,
    force: bool,
    state: State<'_, RepositoryState>,
) -> Result<BatchDeleteResult, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        let mut results = Vec::with_capacity(branch_names.len());
        let mut total_deleted = 0u32;
        let mut total_failed = 0u32;

        for name in &branch_names {
            let result = delete_local_branch(&repo, name, force);

            match result {
                Ok(()) => {
                    total_deleted += 1;
                    results.push(BranchDeleteResult {
                        name: name.clone(),
                        deleted: true,
                        error: None,
                    });
                }
                Err(e) => {
                    total_failed += 1;
                    results.push(BranchDeleteResult {
                        name: name.clone(),
                        deleted: false,
                        error: Some(match e {
                            GitError::BranchNotFound(_) => format!("Branch '{}' not found", name),
                            GitError::CannotDeleteCurrentBranch => {
                                "Cannot delete the current branch".to_string()
                            }
                            GitError::BranchNotMerged(_) => {
                                format!("Branch '{}' is not fully merged", name)
                            }
                            other => other.to_string(),
                        }),
                    });
                }
            }
        }

        Ok(BatchDeleteResult {
            results,
            total_deleted,
            total_failed,
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Ahead/behind counts of local branches against their upstreams, by name.
///
/// 0/0 and no `upstream` for a branch that has none; a branch that cannot be
/// read is left out.
#[tauri::command]
pub async fn get_branches_ahead_behind(
    branch_names: Vec<String>,
    state: State<'_, RepositoryState>,
) -> Result<HashMap<String, AheadBehind>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        Ok(branch_names
            .into_iter()
            .filter_map(|name| Some((name.clone(), ahead_behind(&repo, &name).ok()?)))
            .collect())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

fn ahead_behind(repo: &git2::Repository, name: &str) -> Result<AheadBehind, git2::Error> {
    let branch = repo.find_branch(name, git2::BranchType::Local)?;
    let Ok(upstream) = branch.upstream() else {
        return Ok(AheadBehind {
            ahead: 0,
            behind: 0,
            upstream: None,
        });
    };
    let local = branch.get().peel_to_commit()?.id();
    let remote = upstream.get().peel_to_commit()?.id();
    let (ahead, behind) = if local == remote {
        (0, 0)
    } else {
        repo.graph_ahead_behind(local, remote)?
    };
    Ok(AheadBehind {
        ahead: ahead as u32,
        behind: behind as u32,
        upstream: upstream.name().ok().map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        commit_file, commit_filter, create_and_checkout, current_branch, git, init_repo, read_file,
        stage_file, write_file,
    };

    /// `main` has `shared.txt` + `readme.txt`; `feature` (one commit ahead) has
    /// a different `readme.txt`, an extra `pay.ts`, and the same `shared.txt`.
    /// Returns the repo with `feature` checked out and a clean tree.
    fn two_branch_repo() -> (tempfile::TempDir, git2::Repository) {
        let (dir, repo) = init_repo();
        commit_file(&repo, "shared.txt", "shared\n", "add shared");
        commit_file(&repo, "readme.txt", "main readme\n", "add readme");
        create_and_checkout(&repo, "feature");
        commit_file(&repo, "readme.txt", "feature readme\n", "feature readme");
        commit_file(&repo, "pay.ts", "export const pay = 1;\n", "feature work");
        assert_eq!(current_branch(&repo), "feature");
        assert_eq!(status_paths(&repo), Vec::new(), "fixture must start clean");
        (dir, repo)
    }

    fn status_paths(repo: &git2::Repository) -> Vec<(String, git2::Status)> {
        let mut opts = git2::StatusOptions::new();
        opts.include_untracked(true).include_ignored(false);
        repo.statuses(Some(&mut opts))
            .unwrap()
            .iter()
            .map(|s| (s.path().unwrap().to_string(), s.status()))
            .collect()
    }

    #[test]
    fn counts_the_commits_of_a_branch_against_its_upstream() {
        let (_dir, repo) = two_branch_repo();
        let follow = |name, upstream| {
            let mut branch = repo.find_branch(name, git2::BranchType::Local).unwrap();
            branch.set_upstream(Some(upstream)).unwrap();
        };
        let count = |name| ahead_behind(&repo, name).map(|c| (c.ahead, c.behind, c.upstream));
        assert_eq!(count("feature").unwrap(), (0, 0, None));
        follow("feature", "main");
        assert_eq!(count("feature").unwrap(), (2, 0, Some("main".into())));
        follow("main", "feature");
        assert_eq!(count("main").unwrap(), (0, 2, Some("feature".into())));
        assert!(count("gone").is_err());
    }

    #[test]
    fn checkout_on_clean_tree_updates_worktree_and_index() {
        let (_dir, repo) = two_branch_repo();

        switch_to_local_branch(&repo, "main").unwrap();

        assert_eq!(current_branch(&repo), "main");
        assert_eq!(read_file(&repo, "readme.txt"), "main readme\n");
        assert!(
            !repo.workdir().unwrap().join("pay.ts").exists(),
            "file only on feature must be removed from the working tree"
        );
        // Index must match main's tree too, i.e. no staged changes.
        assert_eq!(
            status_paths(&repo),
            Vec::new(),
            "git status must be clean after switching branches"
        );

        // And back again.
        switch_to_local_branch(&repo, "feature").unwrap();
        assert_eq!(current_branch(&repo), "feature");
        assert_eq!(read_file(&repo, "readme.txt"), "feature readme\n");
        assert_eq!(read_file(&repo, "pay.ts"), "export const pay = 1;\n");
        assert_eq!(status_paths(&repo), Vec::new());
    }

    #[test]
    fn checkout_with_conflicting_modification_is_refused_and_touches_nothing() {
        let (_dir, repo) = two_branch_repo();
        write_file(&repo, "readme.txt", "local edit\n");
        let before = status_paths(&repo);

        let err = switch_to_local_branch(&repo, "main").unwrap_err();

        match err {
            GitError::CheckoutWouldOverwrite(paths) => {
                assert!(paths.contains("readme.txt"), "got: {paths}")
            }
            other => panic!("expected CheckoutWouldOverwrite, got {other:?}"),
        }
        assert_eq!(current_branch(&repo), "feature", "HEAD must not move");
        assert_eq!(read_file(&repo, "readme.txt"), "local edit\n");
        assert_eq!(read_file(&repo, "pay.ts"), "export const pay = 1;\n");
        assert_eq!(status_paths(&repo), before, "index/worktree must be untouched");
    }

    #[test]
    fn checkout_keeps_non_conflicting_untracked_file() {
        let (_dir, repo) = two_branch_repo();
        write_file(&repo, "notes.txt", "scratch\n");

        switch_to_local_branch(&repo, "main").unwrap();

        assert_eq!(current_branch(&repo), "main");
        assert_eq!(read_file(&repo, "notes.txt"), "scratch\n");
        assert_eq!(read_file(&repo, "readme.txt"), "main readme\n");
        assert_eq!(
            status_paths(&repo),
            vec![("notes.txt".to_string(), git2::Status::WT_NEW)]
        );
    }

    #[test]
    fn checkout_carries_over_non_conflicting_tracked_modification() {
        let (_dir, repo) = two_branch_repo();
        // `shared.txt` is identical on both branches, so an edit to it does
        // not conflict with the switch and must be preserved (git semantics).
        write_file(&repo, "shared.txt", "edited\n");

        switch_to_local_branch(&repo, "main").unwrap();

        assert_eq!(current_branch(&repo), "main");
        assert_eq!(read_file(&repo, "shared.txt"), "edited\n");
        assert_eq!(read_file(&repo, "readme.txt"), "main readme\n");
        assert_eq!(
            status_paths(&repo),
            vec![("shared.txt".to_string(), git2::Status::WT_MODIFIED)]
        );
    }

    #[test]
    fn checkout_unknown_branch_is_branch_not_found() {
        let (_dir, repo) = two_branch_repo();
        assert!(matches!(
            switch_to_local_branch(&repo, "nope"),
            Err(GitError::BranchNotFound(n)) if n == "nope"
        ));
        assert_eq!(current_branch(&repo), "feature");
    }

    #[test]
    fn a_branch_name_that_is_not_utf8_does_not_hide_the_others() {
        let (dir, repo) = init_repo();
        // Packed: some file systems refuse such a file name.
        let tip = repo.head().unwrap().target().unwrap();
        let line = [format!("{tip} refs/heads/caf").as_bytes(), b"\xe9\n"].concat();
        std::fs::write(repo.path().join("packed-refs"), line).unwrap();
        assert_eq!(repo.branches(None).unwrap().count(), 2);

        let names: Vec<_> =
            list_local_branches(dir.path()).unwrap().into_iter().map(|b| b.name).collect();
        assert_eq!(names, ["main"]);
    }

    #[test]
    fn list_local_branches_reflects_branch_created_and_checked_out_after_listing() {
        let (dir, repo) = init_repo();

        // Baseline listing, as done right after the repository is opened.
        let before = list_local_branches(dir.path()).unwrap();
        assert_eq!(before.len(), 1);
        assert_eq!(before[0].name, "main");
        assert!(before[0].is_head);

        // Simulate a gitflow `start feature` (or an external `git checkout -b`)
        // happening after the first listing: new branch + HEAD moved to it.
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("feature/payments", &head, false).unwrap();
        repo.set_head("refs/heads/feature/payments").unwrap();

        // A new listing must see the new branch and mark it as HEAD.
        let after = list_local_branches(dir.path()).unwrap();
        let names: Vec<&str> = after.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, vec!["feature/payments", "main"], "HEAD sorts first");
        assert!(after[0].is_head, "feature/payments is the current branch");
        assert!(!after[1].is_head, "main is no longer HEAD");
        assert_eq!(after[0].is_merged, None, "HEAD branch has no merged flag");
        assert_eq!(after[1].is_merged, Some(true));
    }

    #[test]
    fn merged_branches_are_told_from_unmerged_ones() {
        let (dir, repo) = init_repo();
        for name in ["old", "ahead", "forked"] {
            create_and_checkout(&repo, name);
            if name != "old" {
                commit_file(&repo, name, "x\n", name);
            }
            switch_to_local_branch(&repo, "main").unwrap();
        }
        commit_file(&repo, "main.txt", "x\n", "main");
        create_and_checkout(&repo, "same");
        switch_to_local_branch(&repo, "main").unwrap();

        let merged: Vec<_> = list_local_branches(dir.path())
            .unwrap()
            .into_iter()
            .map(|b| (b.name, b.is_merged))
            .collect();
        assert_eq!(
            merged,
            [
                ("main".to_string(), None),
                ("ahead".to_string(), Some(false)),
                ("forked".to_string(), Some(false)),
                ("old".to_string(), Some(true)),
                ("same".to_string(), Some(true)),
            ]
        );
    }

    #[test]
    fn orphan_branch_does_not_break_the_branch_list() {
        let (dir, repo) = init_repo();
        let sig = repo.signature().unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        repo.commit(Some("refs/heads/gh-pages"), &sig, &sig, "pages", &tree, &[])
            .unwrap();

        let branches = list_local_branches(dir.path()).unwrap();

        assert_eq!(branches.len(), 2);
        assert_eq!(branches[1].name, "gh-pages");
        assert_eq!(branches[1].is_merged, Some(false));
    }

    #[test]
    fn one_unreadable_branch_does_not_hide_the_others() {
        let (dir, repo) = init_repo();
        std::fs::write(repo.path().join("refs/heads/broken"), "1".repeat(40) + "\n").unwrap();
        let head = repo.head().unwrap().target().unwrap();
        let mut packed = format!("# pack-refs with: peeled fully-peeled sorted \n{head} ").into_bytes();
        packed.extend_from_slice(b"refs/heads/caf\xe9\n");
        std::fs::write(repo.path().join("packed-refs"), packed).unwrap();

        let names: Vec<String> = list_local_branches(dir.path())
            .unwrap()
            .into_iter()
            .map(|b| b.name)
            .collect();

        assert_eq!(names, ["main"]);
    }

    #[test]
    fn checkout_of_a_branch_used_by_another_worktree_touches_nothing() {
        let (_dir, repo) = two_branch_repo();
        let other = tempfile::TempDir::new().unwrap();
        let main = repo.find_reference("refs/heads/main").unwrap();
        let mut opts = git2::WorktreeAddOptions::new();
        opts.reference(Some(&main));
        repo.worktree("wt", &other.path().join("wt"), Some(&opts))
            .unwrap();

        let err = switch_to_local_branch(&repo, "main").unwrap_err();

        assert!(err.to_string().contains("another worktree"), "got: {err}");
        assert_eq!(current_branch(&repo), "feature");
        assert_eq!(status_paths(&repo), Vec::new(), "files must not be switched");
    }

    #[test]
    fn checkout_works_despite_a_damaged_worktree_entry() {
        let (_dir, repo) = two_branch_repo();
        std::fs::create_dir_all(repo.path().join("worktrees/stale")).unwrap();

        switch_to_local_branch(&repo, "main").unwrap();

        assert_eq!(current_branch(&repo), "main");
        assert_eq!(status_paths(&repo), Vec::new());
        assert_eq!(
            repo.reflog("HEAD").unwrap().get(0).unwrap().message().unwrap(),
            Some("checkout: moving from feature to main")
        );
    }

    #[test]
    fn checkout_is_refused_while_a_merge_is_in_progress() {
        let (_dir, repo) = two_branch_repo();
        switch_to_local_branch(&repo, "main").unwrap();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("third", &head, false).unwrap();
        commit_file(&repo, "main.txt", "m\n", "main work");
        let topic = repo.find_reference("refs/heads/feature").unwrap();
        let topic = repo.reference_to_annotated_commit(&topic).unwrap();
        repo.merge(&[&topic], None, None).unwrap();

        let err = switch_to_local_branch(&repo, "third").unwrap_err();

        assert!(err.to_string().contains("merge is in progress"), "got: {err}");
        assert_eq!(current_branch(&repo), "main");
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
    }

    #[test]
    fn checkout_does_not_discard_a_staged_change_reverted_on_disk() {
        let (_dir, repo) = two_branch_repo();
        write_file(&repo, "readme.txt", "staged work\n");
        stage_file(&repo, "readme.txt");
        write_file(&repo, "readme.txt", "feature readme\n");

        let err = switch_to_local_branch(&repo, "main").unwrap_err();

        assert!(matches!(err, GitError::CheckoutWouldOverwrite(p) if p == "readme.txt"));
        let entry = repo.index().unwrap().get_path(Path::new("readme.txt"), 0).unwrap();
        assert_eq!(repo.find_blob(entry.id).unwrap().content(), b"staged work\n");
    }

    /// Windows does not let git replace a file that a program has open.
    #[cfg(windows)]
    #[test]
    fn a_file_that_a_program_has_open_is_not_called_a_local_change() {
        use std::os::windows::fs::OpenOptionsExt;
        // Others may read it, or not even that.
        for share in [1, 0] {
            let (_dir, repo) = two_branch_repo();
            let file = repo.workdir().unwrap().join("readme.txt");
            let open = std::fs::OpenOptions::new().read(true).share_mode(share).open(&file).unwrap();
            let raw = run_git(&repo, &["read-tree", "-m", "-u", "HEAD", "main"], &[], &[]);
            let said = switch_to_local_branch(&repo, "main").unwrap_err().to_string();
            drop(open);
            assert!(said.contains("readme.txt: another program"), "{share}: {said} / {raw:?}");
            assert_eq!(current_branch(&repo), "feature");
            assert_eq!(status_paths(&repo), Vec::new());
        }
    }

    /// Adds remote `name` holding `branch` at the tip of the local `feature`.
    fn add_remote_branch(repo: &git2::Repository, name: &str, branch: &str) {
        repo.remote(name, "/nonexistent").unwrap();
        let tip = repo.find_reference("refs/heads/feature").unwrap().target().unwrap();
        repo.reference(&format!("refs/remotes/{name}/{branch}"), tip, true, "")
            .unwrap();
    }

    #[test]
    fn refused_remote_checkout_leaves_no_local_branch() {
        let (_dir, repo) = two_branch_repo();
        switch_to_local_branch(&repo, "main").unwrap();
        add_remote_branch(&repo, "origin", "topic");
        write_file(&repo, "pay.ts", "mine\n");

        let err = checkout_remote_in_repo(&repo, "origin/topic").unwrap_err();

        assert!(matches!(err, GitError::CheckoutWouldOverwrite(_)), "got {err:?}");
        assert!(repo.find_branch("topic", git2::BranchType::Local).is_err());
    }

    #[test]
    fn remote_checkout_handles_a_remote_name_with_a_slash() {
        let (_dir, repo) = two_branch_repo();
        add_remote_branch(&repo, "team/fork", "topic/x");

        checkout_remote_in_repo(&repo, "team/fork/topic/x").unwrap();

        assert_eq!(current_branch(&repo), "topic/x");
        assert_eq!(remote_of(&repo, "team/fork/topic/x").as_deref(), Some("team/fork"));
    }

    #[test]
    fn unmerged_branch_survives_an_unforced_delete_on_an_unborn_head() {
        let (_dir, repo) = two_branch_repo();
        repo.set_head("refs/heads/fresh-orphan").unwrap();

        let err = delete_local_branch(&repo, "feature", false).unwrap_err();

        assert!(matches!(err, GitError::BranchNotMerged(_)), "got {err:?}");
        assert!(repo.find_branch("feature", git2::BranchType::Local).is_ok());
        delete_local_branch(&repo, "feature", true).unwrap();
    }

    #[test]
    fn repository_without_commits_is_reported_as_such() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        assert!(matches!(head_commit(&repo), Err(GitError::EmptyRepository)));
    }

    #[test]
    fn switching_runs_the_filters_of_the_repository() {
        let (_dir, repo) = init_repo();
        commit_filter(&repo);
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "a.up", "text\n", "add a");
        switch_to_local_branch(&repo, "main").unwrap();

        switch_to_local_branch(&repo, "topic").unwrap();

        assert_eq!(read_file(&repo, "a.up"), "TEXT\n");
        assert_eq!(git(&repo, &["status", "--short"]), "");
    }

    #[test]
    fn switching_leaves_out_what_a_sparse_checkout_leaves_out() {
        let (dir, repo) = init_repo();
        for folder in ["in", "out"] {
            std::fs::create_dir(dir.path().join(folder)).unwrap();
            commit_file(&repo, &format!("{folder}/a"), "one\n", folder);
        }
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "in/a", "two\n", "in");
        commit_file(&repo, "out/a", "two\n", "out");
        git(&repo, &["sparse-checkout", "set", "in"]);

        switch_to_local_branch(&repo, "main").unwrap();

        assert_eq!(read_file(&repo, "in/a"), "one\n");
        assert!(!dir.path().join("out").exists());
        assert_eq!(git(&repo, &["status", "--short"]), "");
    }

    #[test]
    fn switching_to_a_commit_without_the_submodule_keeps_its_files() {
        let (dir, repo) = init_repo();
        create_and_checkout(&repo, "before");
        switch_to_local_branch(&repo, "main").unwrap();
        let sub = git2::Repository::init(dir.path().join("sub")).unwrap();
        for args in [["config", "user.name", "Test"], ["config", "user.email", "t@example.com"]] {
            git(&sub, &args);
        }
        write_file(&sub, "work", "mine\n");
        git(&sub, &["add", "work"]);
        git(&sub, &["commit", "--quiet", "-m", "sub"]);
        git(&repo, &["add", "sub"]);
        git(&repo, &["commit", "--quiet", "-m", "add sub"]);

        switch_to_local_branch(&repo, "before").unwrap();

        assert_eq!(read_file(&sub, "work"), "mine\n");
    }

    #[cfg(unix)]
    #[test]
    fn switching_and_fast_forwarding_run_their_hooks() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = two_branch_repo();
        let hooks = dir.path().join(".git/hooks");
        std::fs::create_dir_all(&hooks).unwrap();
        for name in ["post-checkout", "post-merge"] {
            let script = format!("#!/bin/sh\necho {name} $@ >> .git/ran\nexit 1\n");
            std::fs::write(hooks.join(name), script).unwrap();
            std::fs::set_permissions(hooks.join(name), std::fs::Permissions::from_mode(0o755))
                .unwrap();
        }
        let [feature, main] = ["feature", "main"].map(|name| git(&repo, &["rev-parse", name]));

        switch_to_local_branch(&repo, "main").unwrap();
        crate::git::merge::merge_branch_in_repo(&repo, "feature").unwrap();

        assert_eq!(
            std::fs::read_to_string(dir.path().join(".git/ran")).unwrap(),
            format!("post-checkout {feature} {main} 1\npost-merge 0\n")
        );
    }
}
