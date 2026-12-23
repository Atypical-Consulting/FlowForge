use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::Path;
use tauri::State;

use crate::git::branch::{ensure_merged, head_commit};
use crate::git::cli::{git_available, run_git};
use crate::git::download::download_files;
use crate::git::error::GitError;
use crate::git::repository::{RepositoryState, Untracked, patiently, shared_file_statuses};
use crate::git::transport;

/// Status of a worktree's working directory.
#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum WorktreeStatus {
    /// No uncommitted changes
    Clean,
    /// Has uncommitted changes
    Dirty,
    /// Has unresolved merge conflicts
    Conflicts,
    /// Worktree is invalid or corrupted
    Invalid,
}

/// Information about a git worktree.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    /// Worktree name (for linked worktrees) or "main" for the main worktree
    pub name: String,
    /// Absolute path to the worktree directory
    pub path: String,
    /// Branch checked out in this worktree (None if detached HEAD)
    pub branch: Option<String>,
    /// Current status of the worktree
    pub status: WorktreeStatus,
    /// True if this is the main worktree (not a linked worktree)
    pub is_main: bool,
    /// True if the worktree is locked
    pub is_locked: bool,
}

/// Options for creating a new worktree.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorktreeOptions {
    /// Name for the worktree
    pub name: String,
    /// Path where the worktree will be created
    pub path: String,
    /// Branch to checkout (None creates one at HEAD named after the worktree)
    pub branch: Option<String>,
    /// If true and branch is Some, create a new branch with that name
    pub create_branch: bool,
}

/// Get the status of a repository's working directory.
fn get_worktree_status(repo: &git2::Repository) -> WorktreeStatus {
    // Submodules count: work in one is lost with the worktree.
    match shared_file_statuses(repo, Untracked::Folders) {
        Ok(statuses) => {
            let has_conflicts = statuses
                .iter()
                .any(|(_, status)| status.contains(git2::Status::CONFLICTED));

            if has_conflicts {
                WorktreeStatus::Conflicts
            } else if statuses.is_empty() {
                WorktreeStatus::Clean
            } else {
                WorktreeStatus::Dirty
            }
        }
        Err(_) => WorktreeStatus::Invalid,
    }
}

/// Branch HEAD points at, with or without commits; `None` when detached.
fn checked_out_branch(repo: &git2::Repository) -> Option<String> {
    let head = repo.find_reference("HEAD").ok()?;
    let target = head.symbolic_target().ok().flatten()?;
    Some(target.strip_prefix("refs/heads/")?.to_string())
}

/// Get information about the main worktree (the repository itself).
fn get_main_worktree_info(repo: &git2::Repository) -> Result<WorktreeInfo, GitError> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| GitError::OperationFailed("Repository is bare".to_string()))?;

    let branch = checked_out_branch(repo);

    let status = get_worktree_status(repo);

    Ok(WorktreeInfo {
        name: "main".to_string(),
        path: workdir.display().to_string(),
        branch,
        status,
        is_main: true,
        is_locked: false,
    })
}

/// Get information about a linked worktree.
fn get_worktree_info(
    _main_repo: &git2::Repository,
    worktree: &git2::Worktree,
) -> Result<WorktreeInfo, GitError> {
    let name = worktree
        .name()
        .ok()
        .flatten()
        .ok_or_else(|| GitError::OperationFailed("Worktree has no name".to_string()))?
        .to_string();

    let path = worktree.path().display().to_string();

    // Check if worktree is valid
    if worktree.validate().is_err() {
        return Ok(WorktreeInfo {
            name,
            path,
            branch: None,
            status: WorktreeStatus::Invalid,
            is_main: false,
            is_locked: matches!(
                worktree.is_locked(),
                Ok(git2::WorktreeLockStatus::Locked(_))
            ),
        });
    }

    // Open the worktree as a repository to get branch and status
    let wt_repo = git2::Repository::open(worktree.path())?;

    let branch = checked_out_branch(&wt_repo);

    let status = get_worktree_status(&wt_repo);

    Ok(WorktreeInfo {
        name,
        path,
        branch,
        status,
        is_main: false,
        is_locked: matches!(
            worktree.is_locked(),
            Ok(git2::WorktreeLockStatus::Locked(_))
        ),
    })
}

/// List all worktrees for a repository.
///
/// Returns the main worktree first, followed by any linked worktrees.
pub fn list_worktrees_internal(repo_path: &Path) -> Result<Vec<WorktreeInfo>, GitError> {
    let repo = git2::Repository::open(repo_path)?;
    let mut worktrees = Vec::new();

    // Add main worktree first. `repo` may itself be a linked worktree, and a
    // bare repository has worktrees but no main one.
    let main = if repo.is_worktree() {
        git2::Repository::open(repo.commondir())?
    } else {
        git2::Repository::open(repo_path)?
    };
    if !main.is_bare() {
        worktrees.push(get_main_worktree_info(&main)?);
    }

    // Add linked worktrees
    if let Ok(wt_names) = repo.worktrees() {
        for name in wt_names.iter().filter_map(Result::ok) {
            if let Ok(wt) = repo.find_worktree(name)
                && let Ok(info) = get_worktree_info(&repo, &wt) {
                    worktrees.push(info);
                }
        }
    }

    Ok(worktrees)
}

/// Create a new worktree.
///
/// If `options.create_branch` is true and `options.branch` is Some,
/// creates a new branch from HEAD before creating the worktree.
pub fn create_worktree_internal(
    repo_path: &Path,
    options: CreateWorktreeOptions,
) -> Result<WorktreeInfo, GitError> {
    let repo = git2::Repository::open(repo_path)?;

    // Without a branch, git and libgit2 create one named after the worktree.
    let create_branch = options.create_branch || options.branch.is_none();
    let branch_name = options.branch.unwrap_or_else(|| options.name.clone());
    // The name is also a directory under `.git/worktrees`.
    let name = options.name.replace(['/', '\\'], "-");
    let path = Path::new(&options.path);

    // Check everything that can be checked before anything is created.
    let new_branch_tip = if create_branch {
        if !git2::Branch::name_is_valid(&branch_name)? {
            return Err(GitError::InvalidBranchName(branch_name));
        }
        if repo.find_branch(&branch_name, git2::BranchType::Local).is_ok() {
            return Err(GitError::BranchAlreadyExists(branch_name));
        }
        Some(head_commit(&repo)?)
    } else {
        None
    };
    if path.exists() && !path.read_dir().is_ok_and(|mut entries| entries.next().is_none()) {
        return Err(GitError::PathExists(options.path.clone()));
    }
    let tip = match &new_branch_tip {
        Some(tip) => tip.id(),
        None => repo
            .find_branch(&branch_name, git2::BranchType::Local)
            .map_err(|_| GitError::BranchNotFound(branch_name.clone()))?
            .get()
            .peel_to_commit()?
            .id(),
    };
    download_files(&repo, None, tip, None, None)?;
    let admin_dir = repo.commondir().join("worktrees");
    remove_damaged_entries(&admin_dir);
    if admin_dir.join(&name).exists() {
        return Err(GitError::OperationFailed(format!(
            "A worktree named '{}' already exists",
            name
        )));
    }

    // libgit2 insists on creating the last directory, and only that one, itself.
    let io_error = |e: std::io::Error| {
        GitError::OperationFailed(format!("Cannot create {}: {}", options.path, e))
    };
    if path.exists() {
        std::fs::remove_dir(path).map_err(io_error)?;
    } else if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io_error)?;
    }

    if let Some(tip) = &new_branch_tip {
        patiently(|| repo.branch(&branch_name, tip, false))?;
    }
    let mut branch = repo
        .find_branch(&branch_name, git2::BranchType::Local)
        .map_err(|_| GitError::BranchNotFound(branch_name.clone()))?;

    let added = if git_available() {
        add_with_git(&repo, &name, path, &branch_name)
    } else {
        let mut add_opts = git2::WorktreeAddOptions::new();
        add_opts.reference(Some(branch.get()));
        repo.worktree(&name, path, Some(&add_opts)).map_err(GitError::from)
    };
    match added {
        Ok(worktree) => get_worktree_info(&repo, &worktree),
        Err(e) => {
            // Leave nothing half-created: a stray entry in `.git/worktrees`
            // makes libgit2 refuse every later worktree and branch switch.
            let _ = std::fs::remove_dir_all(admin_dir.join(&name));
            let _ = std::fs::remove_dir_all(path);
            if new_branch_tip.is_some() {
                let _ = branch.delete();
            }
            Err(e)
        }
    }
}

/// `git worktree add`, under the name that was asked for: git takes the name of
/// the folder.
fn add_with_git(
    repo: &git2::Repository,
    name: &str,
    path: &Path,
    branch: &str,
) -> Result<git2::Worktree, GitError> {
    let path_arg = path.to_string_lossy();
    run_git(repo, &["worktree", "add", "--quiet", "--", &path_arg, branch], &[], &[])
        .map_err(|printed| transport::error(&printed))?;
    let io_error = |e: std::io::Error| GitError::OperationFailed(e.to_string());
    let link = path.join(".git");
    let text = std::fs::read_to_string(&link).map_err(io_error)?;
    let entry = Path::new(text.trim_start_matches("gitdir:").trim());
    let renamed = entry.with_file_name(name);
    if entry != renamed {
        // The link is relative to the worktree with `worktree.useRelativePaths`.
        std::fs::rename(path.join(entry), path.join(&renamed)).map_err(io_error)?;
        std::fs::write(&link, format!("gitdir: {}\n", renamed.display())).map_err(io_error)?;
    }
    Ok(repo.find_worktree(name)?)
}

/// Remove entries of `.git/worktrees` without a `gitdir` file, as `git worktree
/// prune` does. They are what an interrupted creation leaves behind. A locked
/// one belongs to a `git worktree add` that is still running.
fn remove_damaged_entries(admin_dir: &Path) {
    for entry in std::fs::read_dir(admin_dir).into_iter().flatten().flatten() {
        let has = |file: &str| entry.path().join(file).exists();
        if entry.path().is_dir() && !has("gitdir") && !has("locked") {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Delete a worktree.
///
/// If `force` is true, delete even if the worktree has uncommitted changes.
/// If `delete_branch` is true, also delete the branch checked out in the
/// worktree; nothing at all is deleted when that branch is not merged into HEAD.
pub fn delete_worktree_internal(
    repo_path: &Path,
    name: &str,
    force: bool,
    delete_branch: bool,
) -> Result<(), GitError> {
    let repo = git2::Repository::open(repo_path)?;
    let worktree = repo.find_worktree(name)?;

    let is_open = repo
        .workdir()
        .and_then(|dir| dir.canonicalize().ok())
        .is_some_and(|dir| worktree.path().canonicalize().is_ok_and(|wt| wt == dir));
    if is_open {
        return Err(GitError::OperationFailed(
            "This worktree is currently open. Switch to another one before deleting it."
                .to_string(),
        ));
    }

    // Look at the branch before removing anything. `force` is about uncommitted
    // changes; it never allows losing commits that only this branch has.
    let branch_to_delete = if delete_branch {
        git2::Repository::open(worktree.path())
            .ok()
            .and_then(|wt_repo| checked_out_branch(&wt_repo))
            .and_then(|name| repo.find_branch(&name, git2::BranchType::Local).ok())
    } else {
        None
    };
    if let Some(branch) = &branch_to_delete {
        ensure_merged(&repo, branch, branch.name()?)?;
    }

    // Check if worktree is dirty (unless forcing). If its state cannot be read
    // while its files are there, treat it as dirty too.
    if !force && worktree.path().exists() {
        let status = git2::Repository::open(worktree.path())
            .map_or(WorktreeStatus::Invalid, |wt_repo| get_worktree_status(&wt_repo));
        if status != WorktreeStatus::Clean {
            return Err(GitError::DirtyWorkingDirectory);
        }
    }

    // By default libgit2 only prunes worktrees whose files are already gone.
    let mut prune_opts = git2::WorktreePruneOptions::new();
    prune_opts.valid(true).working_tree(true);

    worktree.prune(Some(&mut prune_opts))?;

    if let Some(mut branch) = branch_to_delete {
        patiently(|| branch.delete())?;
    }

    Ok(())
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// List all worktrees for the current repository.
#[tauri::command]
pub async fn list_worktrees(
    state: State<'_, RepositoryState>,
) -> Result<Vec<WorktreeInfo>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || list_worktrees_internal(&repo_path))
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Create a new worktree.
#[tauri::command]
pub async fn create_worktree(
    options: CreateWorktreeOptions,
    state: State<'_, RepositoryState>,
) -> Result<WorktreeInfo, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || create_worktree_internal(&repo_path, options))
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Delete a worktree.
#[tauri::command]
pub async fn delete_worktree(
    name: String,
    force: bool,
    delete_branch: bool,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        delete_worktree_internal(&repo_path, &name, force, delete_branch)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        commit_file, commit_filter, git, init_repo, read_file, write_file,
    };

    fn options(path: &Path, branch: Option<&str>, create_branch: bool) -> CreateWorktreeOptions {
        CreateWorktreeOptions {
            name: "wt".to_string(),
            path: path.display().to_string(),
            branch: branch.map(str::to_string),
            create_branch,
        }
    }

    #[test]
    fn detached_worktree_has_no_branch() {
        let (dir, repo) = init_repo();
        let tip = repo.head().unwrap().target().unwrap();
        repo.set_head_detached(tip).unwrap();

        assert_eq!(list_worktrees_internal(dir.path()).unwrap()[0].branch, None);

        repo.set_head("refs/heads/trunk").unwrap();
        assert_eq!(
            list_worktrees_internal(dir.path()).unwrap()[0].branch.as_deref(),
            Some("trunk")
        );
    }

    fn names(path: &Path) -> Vec<(String, bool)> {
        list_worktrees_internal(path)
            .unwrap()
            .into_iter()
            .map(|w| (w.name, w.is_main))
            .collect()
    }

    #[test]
    fn listing_is_the_same_from_a_linked_worktree() {
        let (dir, _repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        let path = other.path().join("wt");
        create_worktree_internal(dir.path(), options(&path, Some("topic"), true)).unwrap();

        let expected = vec![("main".to_string(), true), ("wt".to_string(), false)];
        assert_eq!(names(dir.path()), expected);
        assert_eq!(names(&path), expected);
        let main = list_worktrees_internal(&path).unwrap().remove(0);
        assert_eq!(main.branch.as_deref(), Some("main"));
    }

    #[test]
    fn worktrees_of_a_bare_repository_are_listed() {
        let (dir, _repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        let bare = other.path().join("bare.git");
        git2::build::RepoBuilder::new()
            .bare(true)
            .clone(dir.path().to_str().unwrap(), &bare)
            .unwrap();
        let path = other.path().join("wt");
        create_worktree_internal(&bare, options(&path, Some("topic"), true)).unwrap();

        assert_eq!(names(&bare), [("wt".to_string(), false)]);
        assert_eq!(names(&path), [("wt".to_string(), false)]);
    }

    #[test]
    fn entry_of_a_running_git_worktree_add_is_kept() {
        let admin = tempfile::TempDir::new().unwrap();
        for name in ["stray", "running"] {
            std::fs::create_dir(admin.path().join(name)).unwrap();
        }
        std::fs::write(admin.path().join("running/locked"), "initializing").unwrap();

        remove_damaged_entries(admin.path());

        assert!(!admin.path().join("stray").exists());
        assert!(admin.path().join("running").exists());
    }

    #[test]
    fn worktree_can_be_created_in_an_empty_or_nested_directory() {
        let (dir, _repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();

        // The folder picker can only return a directory that exists.
        let empty = tempfile::TempDir::new().unwrap();
        create_worktree_internal(dir.path(), options(empty.path(), Some("a"), true)).unwrap();
        assert!(empty.path().join(".git").exists());

        let mut nested = options(&other.path().join("x/y"), Some("b"), true);
        nested.name = "feature/y".to_string();
        assert_eq!(create_worktree_internal(dir.path(), nested).unwrap().name, "feature-y");
    }

    #[test]
    fn failed_creation_leaves_nothing_behind() {
        let (dir, repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        std::fs::write(other.path().join("precious"), "x").unwrap();

        let err = create_worktree_internal(dir.path(), options(other.path(), Some("new"), true))
            .unwrap_err();
        assert!(matches!(err, GitError::PathExists(_)), "{err:?}");
        // Refused by libgit2 itself: `main` is checked out already.
        let path = other.path().join("wt");
        create_worktree_internal(dir.path(), options(&path, Some("main"), false)).unwrap_err();

        assert!(other.path().join("precious").exists());
        assert!(repo.find_branch("new", git2::BranchType::Local).is_err());
        assert!(!repo.path().join("worktrees/wt").exists());
        // Retrying in the right place works, even next to a stray entry.
        std::fs::create_dir_all(repo.path().join("worktrees/stray")).unwrap();
        create_worktree_internal(dir.path(), options(&path, Some("new"), true)).unwrap();
    }

    #[test]
    fn deleting_a_worktree_never_drops_unmerged_commits() {
        let (dir, repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        let path = other.path().join("wt");
        create_worktree_internal(dir.path(), options(&path, Some("topic"), true)).unwrap();
        let wt = git2::Repository::open(&path).unwrap();
        commit_file(&wt, "work.txt", "w\n", "only here");

        let err = delete_worktree_internal(dir.path(), "wt", true, true).unwrap_err();

        assert!(matches!(err, GitError::BranchNotMerged(b) if b == "topic"));
        assert!(path.exists());
        assert!(repo.find_branch("topic", git2::BranchType::Local).is_ok());
    }

    #[test]
    fn clean_worktree_is_deleted_without_force_and_dirty_one_is_not() {
        let (dir, repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        let path = other.path().join("wt");
        create_worktree_internal(dir.path(), options(&path, Some("topic"), true)).unwrap();
        let wt = git2::Repository::open(&path).unwrap();
        write_file(&wt, "new.txt", "unsaved");

        let err = delete_worktree_internal(dir.path(), "wt", false, false).unwrap_err();
        assert!(matches!(err, GitError::DirtyWorkingDirectory), "{err:?}");
        assert!(path.join("new.txt").exists());

        std::fs::remove_file(path.join("new.txt")).unwrap();
        delete_worktree_internal(dir.path(), "wt", false, true).unwrap();
        assert!(!path.exists());
        assert!(repo.find_branch("topic", git2::BranchType::Local).is_err());
    }

    #[test]
    fn the_open_worktree_cannot_be_deleted() {
        let (dir, _repo) = init_repo();
        let other = tempfile::TempDir::new().unwrap();
        let path = other.path().join("wt");
        create_worktree_internal(dir.path(), options(&path, Some("topic"), true)).unwrap();

        delete_worktree_internal(&path, "wt", true, false).unwrap_err();

        assert!(path.exists());
    }

    #[test]
    fn a_new_worktree_goes_through_the_filters_of_the_repository() {
        let (dir, repo) = init_repo();
        commit_filter(&repo);
        commit_file(&repo, "a.up", "text\n", "add a");
        let other = tempfile::TempDir::new().unwrap();
        // Not the name of the folder, which is what git goes by.
        let path = other.path().join("folder");

        let created = create_worktree_internal(dir.path(), options(&path, None, false)).unwrap();

        assert_eq!((created.name.as_str(), created.status), ("wt", WorktreeStatus::Clean));
        let wt = git2::Repository::open(&path).unwrap();
        assert_eq!(read_file(&wt, "a.up"), "TEXT\n");
        assert_eq!(git(&wt, &["status", "--short"]), "");
        assert!(git(&repo, &["worktree", "list", "--porcelain"]).contains("folder"));
        delete_worktree_internal(dir.path(), "wt", false, true).unwrap();
        assert!(!path.exists());
    }
}
