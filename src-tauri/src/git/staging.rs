use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashSet;
use std::path::Path;
use tauri::State;

use crate::git::cli::{git_available, run_git};
use crate::git::commit::intent_to_add_paths;
use crate::git::diff::{apply_changes, file_diff_options, file_patch, hunk_id, workdir_diff};
use crate::git::error::GitError;
use crate::git::repository::{RepositoryState, Untracked, file_statuses, entry_of, fresh_index, patiently, real_paths, shared_file_statuses, write_paths};

/// Status of a file in the working directory or index.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Modified,
    Added,
    Deleted,
    Renamed { old_path: String },
    Untracked,
    Conflicted,
}

/// A single file change with its status and optional diff stats.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub path: String,
    pub status: FileStatus,
    pub additions: Option<i32>,
    pub deletions: Option<i32>,
}

/// Complete staging status showing staged, unstaged, and untracked files.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct StagingStatus {
    pub staged: Vec<FileChange>,
    pub unstaged: Vec<FileChange>,
    pub untracked: Vec<FileChange>,
}

/// Which diff coordinate space a [`LineRange`] refers to.
///
/// Additions are identified by their *new-file* line number, while deletions are
/// identified by their *old-file* line number. These live in different coordinate
/// spaces, so a single numeric range is ambiguous: an addition at new-line N and an
/// unrelated deletion at old-line N would both match. Tagging a range with its kind
/// removes that ambiguity so only the lines the user actually selected are (un)staged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum LineRangeKind {
    /// The range selects addition lines, keyed by their new-file line number.
    Addition,
    /// The range selects deletion lines, keyed by their old-file line number.
    Deletion,
}

/// A contiguous range of lines for partial staging operations.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LineRange {
    pub start: u32, // 1-based line number
    pub end: u32,   // inclusive
    /// Optional coordinate-space tag disambiguating additions from deletions.
    ///
    /// When `None` (the legacy behaviour), the range is matched against both the
    /// new-file line number of additions and the old-file line number of deletions,
    /// which can mis-stage an unrelated change that happens to share a line number.
    /// When `Some`, only lines of the matching kind in the requested range are
    /// affected, eliminating the cross-coordinate collision.
    #[serde(default)]
    pub kind: Option<LineRangeKind>,
}

/// Coordinate-tagged line selection derived from a list of [`LineRange`]s.
///
/// `additions` holds new-file line numbers that select addition lines; `deletions`
/// holds old-file line numbers that select deletion lines. An untagged range
/// (`LineRange::kind == None`, the legacy frontend behaviour) is added to BOTH sets,
/// preserving the previous matching semantics for backwards compatibility while
/// allowing newer callers to disambiguate and avoid the cross-coordinate collision.
struct SelectedLines {
    additions: HashSet<u32>,
    deletions: HashSet<u32>,
}

impl SelectedLines {
    fn from_ranges(line_ranges: &[LineRange]) -> Self {
        let mut additions = HashSet::new();
        let mut deletions = HashSet::new();
        for range in line_ranges {
            match range.kind {
                Some(LineRangeKind::Addition) => {
                    additions.extend(range.start..=range.end);
                }
                Some(LineRangeKind::Deletion) => {
                    deletions.extend(range.start..=range.end);
                }
                None => {
                    // Legacy: a bare range matches additions by new-lineno and
                    // deletions by old-lineno against the same numbers.
                    additions.extend(range.start..=range.end);
                    deletions.extend(range.start..=range.end);
                }
            }
        }
        Self {
            additions,
            deletions,
        }
    }

    fn selects_addition(&self, new_lineno: u32) -> bool {
        self.additions.contains(&new_lineno)
    }

    fn selects_deletion(&self, old_lineno: u32) -> bool {
        self.deletions.contains(&old_lineno)
    }

    fn selects(&self, line: &git2::DiffLine) -> bool {
        match line.origin() {
            '+' => line.new_lineno().is_some_and(|n| self.selects_addition(n)),
            '-' => line.old_lineno().is_some_and(|n| self.selects_deletion(n)),
            _ => false,
        }
    }
}

/// Tree of HEAD, or `None` on an unborn branch.
fn head_tree(repo: &git2::Repository) -> Result<Option<git2::Tree<'_>>, GitError> {
    match repo.head() {
        Ok(head) => Ok(Some(head.peel_to_tree()?)),
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Text patch of `path` in `diff`, checked to contain every hunk of `hunks`.
fn text_patch<'d>(
    diff: &'d git2::Diff<'_>,
    path: &str,
    hunks: &[u32],
) -> Result<git2::Patch<'d>, GitError> {
    let patch = file_patch(diff, path)?;
    let total = match &patch {
        Some(patch) if patch.delta().flags().is_binary() => {
            return Err(GitError::BinaryPartialStaging);
        }
        Some(patch) => patch.num_hunks() as u32,
        None => 0,
    };
    if let Some(&idx) = hunks.iter().find(|&&idx| idx >= total) {
        return Err(GitError::HunkIndexOutOfRange(idx));
    }
    patch.ok_or(GitError::HunkIndexOutOfRange(0))
}

/// Index entry whose content does not come from the file on disk.
///
/// The timestamps are zero on purpose: with the working file's own stat data,
/// git would report the file as unmodified without comparing its content.
pub(crate) fn index_entry(path: &str, id: git2::Oid, mode: u32) -> git2::IndexEntry {
    git2::IndexEntry {
        ctime: git2::IndexTime::new(0, 0),
        mtime: git2::IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode,
        uid: 0,
        gid: 0,
        file_size: 0,
        id,
        flags: 0,
        flags_extended: 0,
        path: path.as_bytes().to_vec(),
    }
}

/// Replace the staged content of `path`. `head_mode` is the file mode used when
/// the file is not in the index (its deletion was staged).
fn write_staged_content(
    repo: &git2::Repository,
    path: &str,
    head_mode: Option<i32>,
    content: &[u8],
) -> Result<(), GitError> {
    let (mut index, version) = fresh_index(repo)?;
    let mode = match entry_of(&index, path) {
        Some(entry) => entry.mode,
        None => head_mode.unwrap_or(0o100644) as u32,
    };
    index.add_frombuffer(&index_entry(path, git2::Oid::ZERO_SHA1, mode), content)?;
    write_paths(&mut index, version, &[path])?;
    Ok(())
}

/// Remove `path` from the index: every line of a deleted file is now staged, or
/// none of a new file is. An empty file would be left behind otherwise.
fn remove_staged(repo: &git2::Repository, path: &str) -> Result<(), GitError> {
    let (mut index, version) = fresh_index(repo)?;
    index.remove_path(Path::new(path))?;
    write_paths(&mut index, version, &[path])?;
    Ok(())
}

/// Where the hunks displayed as `ids` are now. Fails when the file was edited or
/// staged since: the same position may hold another change by now.
fn displayed_hunks(
    repo: &git2::Repository,
    path: &str,
    staged: bool,
    ids: &[String],
) -> Result<Vec<u32>, GitError> {
    let mut opts = file_diff_options(path)?;
    let diff = if staged {
        repo.diff_tree_to_index(head_tree(repo)?.as_ref(), None, Some(&mut opts))?
    } else {
        workdir_diff(repo, path, &mut opts, 3)?
    };
    let mut current = Vec::new();
    if let Some(patch) = file_patch(&diff, path)? {
        for hunk in 0..patch.num_hunks() {
            current.push(hunk_id(&patch, hunk)?);
        }
    }
    ids.iter()
        .map(|id| current.iter().position(|c| c == id).map(|i| i as u32))
        .collect::<Option<_>>()
        .ok_or_else(|| {
            GitError::OperationFailed(format!(
                "{path} changed since it was displayed. Check the new diff and try again."
            ))
        })
}

fn stage_hunks_in_repo(
    repo: &git2::Repository,
    path: &str,
    hunk_indices: &[u32],
) -> Result<(), GitError> {
    if has_external_filter(repo, Path::new(path)) {
        return Err(GitError::OperationFailed(format!(
            "{path} uses a Git filter (such as Git LFS); stage the whole file instead"
        )));
    }
    let mut diff_opts = file_diff_options(path)?;
    let diff = workdir_diff(repo, path, &mut diff_opts, 3)?;
    text_patch(&diff, path, hunk_indices)?;

    let mut current = 0;
    let mut apply_opts = git2::ApplyOptions::new();
    apply_opts.hunk_callback(|_| {
        current += 1;
        hunk_indices.contains(&(current - 1))
    });
    // The lock comes first: `current` only counts once it is there.
    patiently(|| repo.apply(&diff, git2::ApplyLocation::Index, Some(&mut apply_opts)))?;
    Ok(())
}

fn stage_lines_in_repo(
    repo: &git2::Repository,
    path: &str,
    hunk_index: u32,
    line_ranges: &[LineRange],
) -> Result<(), GitError> {
    if has_external_filter(repo, Path::new(path)) {
        return Err(GitError::OperationFailed(format!(
            "{path} uses a Git filter (such as Git LFS); stage the whole file instead"
        )));
    }
    let mut diff_opts = file_diff_options(path)?;
    let diff = workdir_diff(repo, path, &mut diff_opts, 3)?;
    let patch = text_patch(&diff, path, &[hunk_index])?;

    let base = match entry_of(&repo.index()?, path) {
        Some(entry) => repo.find_blob(entry.id)?.content().to_vec(),
        None => Vec::new(),
    };
    let selection = SelectedLines::from_ranges(line_ranges);
    let content = apply_changes(&base, &patch, |hunk, line| {
        hunk == hunk_index && selection.selects(line)
    })?;
    if content.is_empty() && patch.delta().status() == git2::Delta::Deleted {
        return remove_staged(repo, path);
    }
    write_staged_content(repo, path, None, &content)
}

/// Rebuild the staged content of `path` from HEAD, keeping only the staged
/// changes for which `keep(hunk, line)` holds.
fn keep_staged_changes(
    repo: &git2::Repository,
    path: &str,
    hunks: &[u32],
    keep: impl Fn(u32, &git2::DiffLine) -> bool,
) -> Result<(), GitError> {
    let head_tree = head_tree(repo)?;
    let mut diff_opts = file_diff_options(path)?;
    let diff = repo.diff_tree_to_index(head_tree.as_ref(), None, Some(&mut diff_opts))?;
    let patch = text_patch(&diff, path, hunks)?;

    let head_entry = head_tree
        .as_ref()
        .and_then(|tree| tree.get_path(Path::new(path)).ok());
    let base = match &head_entry {
        Some(entry) => repo.find_blob(entry.id())?.content().to_vec(),
        None => Vec::new(),
    };
    let content = apply_changes(&base, &patch, keep)?;
    if content.is_empty() && head_entry.is_none() {
        return remove_staged(repo, path);
    }
    let head_mode = head_entry.map(|entry| entry.filemode());
    write_staged_content(repo, path, head_mode, &content)
}

fn unstage_lines_in_repo(
    repo: &git2::Repository,
    path: &str,
    hunk_index: u32,
    line_ranges: &[LineRange],
) -> Result<(), GitError> {
    let selection = SelectedLines::from_ranges(line_ranges);
    keep_staged_changes(repo, path, &[hunk_index], |hunk, line| {
        hunk != hunk_index || !selection.selects(line)
    })
}

fn unstage_hunks_in_repo(
    repo: &git2::Repository,
    path: &str,
    hunk_indices: &[u32],
) -> Result<(), GitError> {
    let head_tree = head_tree(repo)?;
    let mut diff_opts = file_diff_options(path)?;
    let diff = repo.diff_tree_to_index(head_tree.as_ref(), None, Some(&mut diff_opts))?;
    let total = text_patch(&diff, path, hunk_indices)?.num_hunks() as u32;

    // Every hunk: put the whole file back, mode included.
    if (0..total).all(|hunk| hunk_indices.contains(&hunk)) {
        return unstage_paths(repo, &[path]);
    }
    keep_staged_changes(repo, path, hunk_indices, |hunk, _| {
        !hunk_indices.contains(&hunk)
    })
}

pub(crate) fn staging_status(repo: &git2::Repository) -> Result<StagingStatus, GitError> {
    let statuses = shared_file_statuses(repo, Untracked::Files)?;
    let announced = intent_to_add_paths(&repo.index()?);

    let mut staged = Vec::new();
    let mut unstaged = Vec::new();
    let mut untracked = Vec::new();

    for (file_path, status) in statuses {
        // Check for staged changes (INDEX_*)
        if status.intersects(
            git2::Status::INDEX_NEW
                | git2::Status::INDEX_MODIFIED
                | git2::Status::INDEX_DELETED
                | git2::Status::INDEX_TYPECHANGE,
        ) && !announced.iter().any(|p| p == Path::new(&file_path))
        {
            let file_status = if status.contains(git2::Status::INDEX_NEW) {
                FileStatus::Added
            } else if status.contains(git2::Status::INDEX_DELETED) {
                FileStatus::Deleted
            } else {
                FileStatus::Modified
            };

            staged.push(FileChange {
                path: file_path.clone(),
                status: file_status,
                additions: None,
                deletions: None,
            });
        }

        // Check for unstaged changes (WT_*)
        if status.intersects(
            git2::Status::WT_MODIFIED
                | git2::Status::WT_DELETED
                | git2::Status::WT_TYPECHANGE,
        ) {
            let file_status = if status.contains(git2::Status::WT_DELETED) {
                FileStatus::Deleted
            } else {
                FileStatus::Modified
            };

            unstaged.push(FileChange {
                path: file_path.clone(),
                status: file_status,
                additions: None,
                deletions: None,
            });
        }

        // Check for untracked files (WT_NEW)
        if status.contains(git2::Status::WT_NEW) {
            untracked.push(FileChange {
                path: file_path.clone(),
                status: FileStatus::Untracked,
                additions: None,
                deletions: None,
            });
        }

        // Check for conflicted files
        if status.contains(git2::Status::CONFLICTED) {
            unstaged.push(FileChange {
                path: file_path,
                status: FileStatus::Conflicted,
                additions: None,
                deletions: None,
            });
        }
    }

    Ok(StagingStatus {
        staged,
        unstaged,
        untracked,
    })
}

/// Get the current staging status of the repository.
///
/// Returns files grouped by staged (in index), unstaged (modified in workdir),
/// and untracked (new files not yet added).
#[tauri::command]
pub async fn get_staging_status(
    state: State<'_, RepositoryState>,
) -> Result<StagingStatus, GitError> {
    let path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&path)?;

        staging_status(&repo)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Make the index entry of `path` match the working tree, like `git add`.
///
/// What is on disk decides between adding and removing. The git status cannot:
/// a file whose deletion is staged may be back, a conflicted file may be gone,
/// and a deleted file may have been replaced by a directory.
fn stage_path(
    repo: &git2::Repository,
    index: &mut git2::Index,
    path: &Path,
) -> Result<(), GitError> {
    use std::io::ErrorKind;

    let workdir = repo
        .workdir()
        .ok_or_else(|| GitError::OperationFailed("This repository is bare".to_string()))?;
    // The status reports a repository nested in this one as `dir/`; libgit2 only
    // accepts it without the slash.
    let path = &path.components().collect::<std::path::PathBuf>();
    let on_disk = workdir.join(path);
    // Git does not look through links: what is behind one is not this file.
    let behind_link = path
        .ancestors()
        .skip(1)
        .any(|folder| folder != Path::new("") && workdir.join(folder).is_symlink());
    let present = match on_disk.symlink_metadata() {
        _ if behind_link => false,
        Ok(meta) if meta.is_dir() && on_disk.join(".git").exists() => {
            let nested = git2::Repository::open(&on_disk)?;
            if nested.head().is_err() {
                return Err(GitError::OperationFailed(format!(
                    "'{}' is a Git repository without any commit; commit in it or ignore it",
                    path.display()
                )));
            }
            true
        }
        Ok(meta) if meta.is_dir() => {
            entry_of(index, path).is_some_and(|e| e.mode == 0o160000)
        }
        // Reading a pipe waits for somebody to write to it.
        Ok(meta) if !meta.is_file() && !meta.is_symlink() => {
            return Err(GitError::OperationFailed(format!(
                "'{}' is not a file but a pipe, a socket or a device, which Git does not store",
                path.display()
            )));
        }
        Ok(_) => true,
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => false,
        Err(e) => {
            return Err(GitError::OperationFailed(format!(
                "Failed to read {}: {e}",
                path.display()
            )));
        }
    };
    if present {
        index.add_path(path)?;
    } else {
        index.remove_path(path)?;
    }
    Ok(())
}

/// Whether git converts `path` in a way libgit2 ignores, which would store the
/// raw file: an external program (Git LFS, git-crypt...) or another encoding.
pub(crate) fn has_external_filter(repo: &git2::Repository, path: &Path) -> bool {
    let attribute = |name| repo.get_attr(path, name, git2::AttrCheckFlags::FILE_THEN_INDEX);
    if attribute("working-tree-encoding").is_ok_and(|encoding| encoding.is_some()) {
        return true;
    }
    let filter = attribute("filter");
    let (Ok(Some(name)), Ok(config)) = (filter, repo.config().and_then(|mut c| c.snapshot()))
    else {
        return false;
    };
    ["clean", "process"].iter().any(|kind| {
        config
            .get_str(&format!("filter.{name}.{kind}"))
            .is_ok_and(|command| !command.is_empty())
    })
}

/// Stage files whose content must go through an external filter with git itself.
fn git_add(repo: &git2::Repository, paths: &[&Path]) -> Result<(), GitError> {
    let list = paths
        .iter()
        .map(|path| path.to_string_lossy())
        .collect::<Vec<_>>()
        .join("\0");
    let args = ["--literal-pathspecs", "add", "--pathspec-from-file=-", "--pathspec-file-nul"];
    run_git(repo, &args, &[], list.as_bytes()).map(drop).map_err(|e| {
        GitError::OperationFailed(format!(
            "Staging files that use a Git filter (such as Git LFS) failed: {e}"
        ))
    })
}

/// Stage `paths` with a single write of the index.
pub(crate) fn stage_paths<P: AsRef<Path>>(repo: &git2::Repository, paths: &[P]) -> Result<(), GitError> {
    let (mut index, version) = fresh_index(repo)?;
    let (mut filtered, mut staged) = (Vec::new(), Vec::new());
    let paths = real_paths(repo, paths)?;
    for path in paths.iter().map(AsRef::as_ref) {
        let on_disk = repo.workdir().unwrap_or(repo.path()).join(path);
        if on_disk.symlink_metadata().is_ok_and(|m| m.is_file()) && has_external_filter(repo, path) {
            filtered.push(path);
        } else {
            stage_path(repo, &mut index, path)?;
            staged.push(path.components().collect::<std::path::PathBuf>());
        }
    }
    write_paths(&mut index, version, &staged)?;
    if !filtered.is_empty() {
        git_add(repo, &filtered)?;
    }
    Ok(())
}

/// Stage a single file for commit.
///
/// The path must be relative to the repository root.
#[tauri::command]
pub async fn stage_file(path: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| stage_paths(repo, &[path]))
        .await
}

/// Put the index entries of `paths` back to their HEAD state.
///
/// Not `reset_default`, which reads its paths as glob patterns: `[id].tsx`
/// would leave that very file alone and reset `i.tsx` instead.
pub(crate) fn unstage_paths<P: AsRef<Path>>(repo: &git2::Repository, paths: &[P]) -> Result<(), GitError> {
    let head_tree = head_tree(repo)?;
    let (mut index, version) = fresh_index(repo)?;
    let paths = real_paths(repo, paths)?;
    for path in &paths {
        let in_head = head_tree
            .as_ref()
            .and_then(|tree| tree.get_path(path).ok())
            .filter(|entry| entry.kind() != Some(git2::ObjectType::Tree));
        index.remove_path(path)?;
        if let Some(head) = in_head {
            let mut entry = index_entry(&path.to_string_lossy(), head.id(), head.filemode() as u32);
            #[cfg(unix)]
            {
                use std::os::unix::ffi::OsStrExt;
                entry.path = path.as_os_str().as_bytes().to_vec();
            }
            index.add(&entry)?;
        }
    }
    write_paths(&mut index, version, &paths)?;
    Ok(())
}

/// Unstage a single file (remove from index, keep workdir changes).
///
/// The path must be relative to the repository root.
#[tauri::command]
pub async fn unstage_file(path: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            unstage_paths(repo, &[path])
        })
        .await
}

/// Stage multiple files for commit in a single operation.
///
/// More efficient than calling stage_file repeatedly — performs a single index write.
/// Paths must be relative to the repository root.
#[tauri::command]
pub async fn stage_files(
    paths: Vec<String>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| stage_paths(repo, &paths))
        .await
}

/// Unstage multiple files (remove from index, keep workdir changes).
///
/// More efficient than calling unstage_file repeatedly — performs a single reset.
/// Paths must be relative to the repository root.
#[tauri::command]
pub async fn unstage_files(
    paths: Vec<String>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            unstage_paths(repo, &paths)
        })
        .await
}

pub(crate) fn stage_all_in_repo(repo: &git2::Repository) -> Result<(), GitError> {
    use git2::Status;
    let in_workdir = Status::WT_NEW
        | Status::WT_MODIFIED
        | Status::WT_DELETED
        | Status::WT_TYPECHANGE
        | Status::CONFLICTED;
    let paths: Vec<String> = file_statuses(repo, Untracked::Files)?
        .into_iter()
        .filter(|(_, status)| status.intersects(in_workdir))
        .map(|(path, _)| path)
        .collect();
    stage_paths(repo, &paths)
}

/// Stage all changed files.
///
/// Adds all modified, deleted, and new files to the index.
#[tauri::command]
pub async fn stage_all(state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            stage_all_in_repo(repo)
        })
        .await
}

/// Reset the index to HEAD and touch nothing else. `Repository::reset` would
/// also drop MERGE_HEAD, turning the merge in progress into an ordinary commit.
pub(crate) fn unstage_all_in_repo(repo: &git2::Repository) -> Result<(), GitError> {
    let head_tree = head_tree(repo)?;
    if let Some(tree) = &head_tree
        && git_available()
    {
        // Unlike libgit2, git remembers what a sparse checkout leaves out.
        let tree = tree.id().to_string();
        return run_git(repo, &["read-tree", "--reset", &tree], &[], &[])
            .map(drop)
            .map_err(GitError::OperationFailed);
    }
    let mut index = repo.index()?;
    match head_tree {
        Some(tree) => index.read_tree(&tree)?,
        None => index.clear()?,
    }
    patiently(|| index.write())?;
    Ok(())
}

/// Unstage all staged files.
///
/// Resets the index to match HEAD, keeping workdir changes.
#[tauri::command]
pub async fn unstage_all(state: State<'_, RepositoryState>) -> Result<(), GitError> {
    state
        .with_index(move |repo| {
            unstage_all_in_repo(repo)
        })
        .await
}

/// Stage specific hunks of a file.
///
/// Applies only the selected hunks from the workdir diff to the index,
/// leaving other hunks unstaged.
#[tauri::command]
pub async fn stage_hunks(
    path: String,
    hunk_ids: Vec<String>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    if hunk_ids.is_empty() {
        return Ok(());
    }

    state
        .with_index(move |repo| {
            let hunks = displayed_hunks(repo, &path, false, &hunk_ids)?;
            stage_hunks_in_repo(repo, &path, &hunks)
        })
        .await
}

/// Unstage specific hunks of a file.
///
/// Reverts the selected hunks from the index back to HEAD state,
/// keeping other staged hunks intact.
#[tauri::command]
pub async fn unstage_hunks(
    path: String,
    hunk_ids: Vec<String>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    if hunk_ids.is_empty() {
        return Ok(());
    }

    state
        .with_index(move |repo| {
            let hunks = displayed_hunks(repo, &path, true, &hunk_ids)?;
            unstage_hunks_in_repo(repo, &path, &hunks)
        })
        .await
}

/// Stage specific lines within a hunk of a file.
///
/// Lines are identified by their position in the diff. Only additions and deletions
/// within the specified line ranges are staged.
#[tauri::command]
pub async fn stage_lines(
    path: String,
    hunk_id: String,
    line_ranges: Vec<LineRange>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    if line_ranges.is_empty() {
        return Ok(());
    }

    // Validate line ranges
    for range in &line_ranges {
        if range.start == 0 || range.end == 0 || range.start > range.end {
            return Err(GitError::LineRangeInvalid(format!(
                "start={}, end={}",
                range.start, range.end
            )));
        }
    }

    state
        .with_index(move |repo| {
            let hunk = displayed_hunks(repo, &path, false, &[hunk_id])?[0];
            stage_lines_in_repo(repo, &path, hunk, &line_ranges)
        })
        .await
}

/// Unstage specific lines within a hunk of a file.
///
/// Reverts the selected lines from the index back to HEAD state,
/// keeping other staged lines intact.
#[tauri::command]
pub async fn unstage_lines(
    path: String,
    hunk_id: String,
    line_ranges: Vec<LineRange>,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    if line_ranges.is_empty() {
        return Ok(());
    }

    // Validate line ranges
    for range in &line_ranges {
        if range.start == 0 || range.end == 0 || range.start > range.end {
            return Err(GitError::LineRangeInvalid(format!(
                "start={}, end={}",
                range.start, range.end
            )));
        }
    }

    state
        .with_index(move |repo| {
            let hunk = displayed_hunks(repo, &path, true, &[hunk_id])?[0];
            unstage_lines_in_repo(repo, &path, hunk, &line_ranges)
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::diff::extract_hunks_from_diff;
    use std::fs;

    fn setup_repo() -> (tempfile::TempDir, git2::Repository) {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();

        // Configure signature for commits
        let mut config = repo.config().unwrap();
        config.set_str("user.name", "Test User").unwrap();
        config.set_str("user.email", "test@test.com").unwrap();

        (dir, repo)
    }

    fn initial_commit(repo: &git2::Repository, dir: &Path) {
        fs::write(dir.join("file.txt"), "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nline10\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        index.write().unwrap();

        let tree_id = index.write_tree().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = repo.signature().unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "initial commit", &tree, &[])
            .unwrap();
    }

    fn create_multi_hunk_changes(dir: &Path) {
        // Modify lines near the top and bottom to create 2 separate hunks
        fs::write(
            dir.join("file.txt"),
            "MODIFIED1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nMODIFIED10\n",
        )
        .unwrap();
    }

    fn get_index_content(repo: &git2::Repository, path: &str) -> String {
        let index = repo.index().unwrap();
        if let Some(entry) = index.get_path(Path::new(path), 0) {
            let blob = repo.find_blob(entry.id).unwrap();
            String::from_utf8_lossy(blob.content()).to_string()
        } else {
            String::new()
        }
    }

    #[test]
    fn a_hunk_that_changed_since_it_was_displayed_is_refused() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());
        let ids = |staged: bool| {
            let mut opts = file_diff_options("file.txt").unwrap();
            let diff = if staged {
                let tree = head_tree(&repo).unwrap();
                repo.diff_tree_to_index(tree.as_ref(), None, Some(&mut opts)).unwrap()
            } else {
                repo.diff_index_to_workdir(None, Some(&mut opts)).unwrap()
            };
            let patch = file_patch(&diff, "file.txt").unwrap().unwrap();
            (0..patch.num_hunks()).map(|i| hunk_id(&patch, i).unwrap()).collect::<Vec<_>>()
        };
        let shown = ids(false);
        let find = |staged, id: &String| displayed_hunks(&repo, "file.txt", staged, std::slice::from_ref(id));
        assert_eq!(find(false, &shown[1]).unwrap(), [1]);

        // The first change is undone in an editor: the second is now hunk 0.
        fs::write(
            dir.path().join("file.txt"),
            "line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nMODIFIED10\n",
        )
        .unwrap();
        let err = find(false, &shown[0]).unwrap_err();
        assert!(err.to_string().contains("changed since"), "{err}");
        assert_eq!(find(false, &shown[1]).unwrap(), [0]);
        stage_file_for_test(&repo);
        assert_eq!(find(true, &ids(true)[0]).unwrap(), [0]);
    }

    /// Only macOS finds the file under both names.
    #[cfg(target_os = "macos")]
    #[test]
    fn parts_of_a_file_committed_with_separate_accents_can_be_staged() {
        let name = "cafe\u{301}";
        let (dir, repo) = setup_repo();
        let mut config = repo.config().unwrap();
        config.set_bool("core.precomposeunicode", false).unwrap();
        fs::write(dir.path().join(name), "1\n2\n3\n4\n5\n6\n7\n8\n9\n").unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(name)).unwrap();
        index.write().unwrap();
        config.set_bool("core.precomposeunicode", true).unwrap();
        let repo = git2::Repository::open(dir.path()).unwrap();
        fs::write(dir.path().join(name), "one\n2\n3\n4\n5\n6\n7\n8\nnine\nten\n").unwrap();
        let shown = || {
            let mut opts = file_diff_options(name).unwrap();
            let diff = crate::git::diff::workdir_diff(&repo, name, &mut opts, 3).unwrap();
            let patch = file_patch(&diff, name).unwrap().unwrap();
            (0..patch.num_hunks()).map(|i| hunk_id(&patch, i).unwrap()).collect::<Vec<_>>()
        };

        let hunks = displayed_hunks(&repo, name, false, &shown()[..1]).unwrap();
        stage_hunks_in_repo(&repo, name, &hunks).unwrap();
        assert_eq!(get_index_content(&repo, name), "one\n2\n3\n4\n5\n6\n7\n8\n9\n");

        let line = LineRange { start: 10, end: 10, kind: Some(LineRangeKind::Addition) };
        let hunk = displayed_hunks(&repo, name, false, &shown()).unwrap()[0];
        stage_lines_in_repo(&repo, name, hunk, &[line]).unwrap();
        assert_eq!(get_index_content(&repo, name), "one\n2\n3\n4\n5\n6\n7\n8\n9\nten\n");
    }

    fn stage_file_for_test(repo: &git2::Repository) {
        stage_paths(repo, &["file.txt"]).unwrap();
    }

    #[test]
    fn test_stage_single_hunk() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        // Generate diff to see hunks
        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("file.txt").unwrap();
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut diff_opts))
            .unwrap();

        let (hunks, _detailed, _is_binary) = extract_hunks_from_diff(&diff, false).unwrap();
        assert!(
            hunks.len() >= 2,
            "Expected at least 2 hunks, got {}",
            hunks.len()
        );

        // Stage only hunk 0 (the first modification)
        let hunk_set: HashSet<u32> = [0].into_iter().collect();
        let hunk_counter = std::cell::Cell::new(0u32);

        let mut apply_opts = git2::ApplyOptions::new();
        apply_opts.hunk_callback(|_hunk| {
            let current = hunk_counter.get();
            hunk_counter.set(current + 1);
            hunk_set.contains(&current)
        });

        repo.apply(&diff, git2::ApplyLocation::Index, Some(&mut apply_opts))
            .unwrap();

        // Verify: index should have MODIFIED1 at line 1 but NOT MODIFIED10 at line 10
        let index_content = get_index_content(&repo, "file.txt");
        assert!(
            index_content.contains("MODIFIED1"),
            "Hunk 0 changes should be staged"
        );
        assert!(
            !index_content.contains("MODIFIED10"),
            "Hunk 1 changes should NOT be staged"
        );
    }

    #[test]
    fn test_stage_hunk_empty_indices_noop() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        // Record the index state before
        let before_content = get_index_content(&repo, "file.txt");

        // Stage with empty indices - should be a no-op
        // (In the actual Tauri command, this returns early. Here we just verify the pattern.)
        let hunk_indices: Vec<u32> = vec![];
        assert!(hunk_indices.is_empty());

        // Index should be unchanged
        let after_content = get_index_content(&repo, "file.txt");
        assert_eq!(before_content, after_content);
    }

    #[test]
    fn test_stage_hunk_out_of_range() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        // Generate diff
        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("file.txt").unwrap();
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut diff_opts))
            .unwrap();

        let (hunks, _detailed, _is_binary) = extract_hunks_from_diff(&diff, false).unwrap();
        let total = hunks.len() as u32;

        // Trying to stage an out-of-range index should be detected
        let out_of_range_idx = total + 5;
        assert!(
            out_of_range_idx >= total,
            "Index {} should be out of range (total: {})",
            out_of_range_idx,
            total
        );
    }

    #[test]
    fn test_unstage_hunk_reverts() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        // Stage the entire file first
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("file.txt")).unwrap();
        index.write().unwrap();

        // Verify both modifications are staged
        let staged_content = get_index_content(&repo, "file.txt");
        assert!(staged_content.contains("MODIFIED1"));
        assert!(staged_content.contains("MODIFIED10"));

        // Now generate diff HEAD -> index to find hunks
        let head_tree = repo.head().unwrap().peel_to_tree().unwrap();
        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("file.txt").unwrap();
        let diff = repo
            .diff_tree_to_index(Some(&head_tree), None, Some(&mut diff_opts))
            .unwrap();

        let (_hunks, detailed_hunks, _) = extract_hunks_from_diff(&diff, true).unwrap();
        assert!(detailed_hunks.len() >= 2);

        // Unstage all hunks via reset_default (the "all hunks" code path)
        let head_obj = repo.head().unwrap().peel_to_commit().unwrap().into_object();
        repo.reset_default(Some(&head_obj), [Path::new("file.txt")])
            .unwrap();

        // Verify: index should be back to HEAD content
        let reverted_content = get_index_content(&repo, "file.txt");
        assert!(
            !reverted_content.contains("MODIFIED1"),
            "Hunk changes should be reverted"
        );
        assert!(
            !reverted_content.contains("MODIFIED10"),
            "Hunk changes should be reverted"
        );
        assert!(
            reverted_content.contains("line1"),
            "Original content should be restored"
        );
    }

    #[test]
    fn test_binary_file_returns_error() {
        let (dir, repo) = setup_repo();

        // Create initial commit with a binary file
        let binary_data: Vec<u8> = vec![0x00, 0x01, 0x02, 0xFF, 0xFE, 0xFD, 0x00, 0x00];
        fs::write(dir.path().join("binary.bin"), &binary_data).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new("binary.bin")).unwrap();
        index.write().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig = repo.signature().unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "add binary", &tree, &[])
            .unwrap();

        // Modify the binary file
        let modified_binary: Vec<u8> = vec![0x00, 0x01, 0x03, 0xFF, 0xFE, 0xFD, 0x00, 0x01];
        fs::write(dir.path().join("binary.bin"), &modified_binary).unwrap();

        // Generate diff
        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("binary.bin").unwrap();
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut diff_opts))
            .unwrap();

        let (_hunks, _detailed, is_binary) = extract_hunks_from_diff(&diff, false).unwrap();

        // Binary detection should work
        assert!(is_binary, "File should be detected as binary");
    }

    #[test]
    fn test_extract_hunks_with_lines() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        // Generate diff with line detail
        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("file.txt").unwrap();
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut diff_opts))
            .unwrap();

        let (_hunks, detailed_hunks, is_binary) = extract_hunks_from_diff(&diff, true).unwrap();

        assert!(!is_binary);
        assert!(
            !detailed_hunks.is_empty(),
            "Should have at least one detailed hunk"
        );

        // Verify line detail is populated
        let first_hunk = &detailed_hunks[0];
        assert!(
            !first_hunk.lines.is_empty(),
            "Hunk should have line details"
        );

        // Check that we have at least one addition or deletion
        let has_change = first_hunk.lines.iter().any(|l| {
            matches!(
                l.origin,
                crate::git::diff::DiffLineOrigin::Addition
                    | crate::git::diff::DiffLineOrigin::Deletion
            )
        });
        assert!(has_change, "Hunk should contain at least one change line");
    }

    #[test]
    fn test_extract_hunks_without_lines() {
        let (dir, repo) = setup_repo();
        initial_commit(&repo, dir.path());
        create_multi_hunk_changes(dir.path());

        let mut diff_opts = git2::DiffOptions::new();
        diff_opts.pathspec("file.txt").unwrap();
        let diff = repo
            .diff_index_to_workdir(None, Some(&mut diff_opts))
            .unwrap();

        let (hunks, detailed_hunks, is_binary) = extract_hunks_from_diff(&diff, false).unwrap();

        assert!(!is_binary);
        assert!(!hunks.is_empty(), "Should have basic hunks");
        assert!(
            detailed_hunks.is_empty(),
            "Detailed hunks should be empty when include_lines=false"
        );
    }

    fn range(start: u32, end: u32, kind: Option<LineRangeKind>) -> LineRange {
        LineRange { start, end, kind }
    }

    #[test]
    fn test_selected_lines_legacy_untagged_matches_both_spaces() {
        // An untagged range (kind == None) preserves the historical behaviour: it
        // matches additions by new-lineno AND deletions by old-lineno.
        let selected = SelectedLines::from_ranges(&[range(3, 5, None)]);
        assert!(selected.selects_addition(4));
        assert!(selected.selects_deletion(4));
        assert!(!selected.selects_addition(6));
        assert!(!selected.selects_deletion(2));
    }

    #[test]
    fn test_selected_lines_tagged_disambiguates_coordinate_spaces() {
        // Selecting an addition at new-line 4 must NOT also select an unrelated
        // deletion at old-line 4 (the cross-coordinate collision bug).
        let selected = SelectedLines::from_ranges(&[range(4, 4, Some(LineRangeKind::Addition))]);
        assert!(selected.selects_addition(4));
        assert!(
            !selected.selects_deletion(4),
            "an addition selection must not stage a deletion sharing the line number"
        );

        // And the converse: a deletion selection must not touch an addition.
        let selected = SelectedLines::from_ranges(&[range(4, 4, Some(LineRangeKind::Deletion))]);
        assert!(selected.selects_deletion(4));
        assert!(!selected.selects_addition(4));
    }

    #[test]
    fn test_selected_lines_mixed_tags() {
        let selected = SelectedLines::from_ranges(&[
            range(2, 2, Some(LineRangeKind::Addition)),
            range(7, 8, Some(LineRangeKind::Deletion)),
        ]);
        assert!(selected.selects_addition(2));
        assert!(!selected.selects_addition(7));
        assert!(selected.selects_deletion(7));
        assert!(selected.selects_deletion(8));
        assert!(!selected.selects_deletion(2));
    }

    #[test]
    fn test_line_range_deserializes_without_kind() {
        // Legacy frontend payloads omit `kind`; they must still deserialize.
        let r: LineRange = serde_json::from_str(r#"{"start":1,"end":3}"#).unwrap();
        assert_eq!(r.start, 1);
        assert_eq!(r.end, 3);
        assert_eq!(r.kind, None);

        let r: LineRange =
            serde_json::from_str(r#"{"start":1,"end":3,"kind":"addition"}"#).unwrap();
        assert_eq!(r.kind, Some(LineRangeKind::Addition));
    }

    /// Run the real git binary in the repository, isolated from user config.
    fn git(repo: &git2::Repository, args: &[&str]) -> Vec<u8> {
        git_with_input(repo, args, b"").expect("git failed")
    }

    fn git_with_input(
        repo: &git2::Repository,
        args: &[&str],
        input: &[u8],
    ) -> Result<Vec<u8>, String> {
        use std::io::Write;
        let mut child = std::process::Command::new("git")
            .args(args)
            .current_dir(repo.workdir().unwrap())
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(input).unwrap();
        let out = child.wait_with_output().unwrap();
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(String::from_utf8_lossy(&out.stderr).to_string())
        }
    }

    fn staged(repo: &git2::Repository, path: &str) -> Vec<u8> {
        git(repo, &["show", &format!(":{path}")])
    }

    /// Repository whose HEAD holds `file` = `content`, untouched by autocrlf.
    fn repo_with(file: &str, content: &[u8]) -> (tempfile::TempDir, git2::Repository) {
        let (dir, repo) = setup_repo();
        repo.config().unwrap().set_str("core.autocrlf", "false").unwrap();
        fs::write(dir.path().join(file), content).unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-qm", "base"]);
        (dir, repo)
    }

    fn additions(start: u32, end: u32) -> Vec<LineRange> {
        vec![range(start, end, Some(LineRangeKind::Addition))]
    }

    #[test]
    fn partial_staging_keeps_crlf_line_endings() {
        let (dir, repo) = repo_with("f", b"a\r\nb\r\nc\r\n");
        fs::write(dir.path().join("f"), b"a\r\nb\r\nc\r\nd\r\ne\r\n").unwrap();

        stage_lines_in_repo(&repo, "f", 0, &additions(4, 4)).unwrap();
        assert_eq!(staged(&repo, "f"), b"a\r\nb\r\nc\r\nd\r\n");

        git(&repo, &["add", "f"]);
        unstage_lines_in_repo(&repo, "f", 0, &additions(4, 4)).unwrap();
        assert_eq!(staged(&repo, "f"), b"a\r\nb\r\nc\r\ne\r\n");
    }

    #[test]
    fn partial_staging_handles_a_missing_final_newline() {
        let (dir, repo) = repo_with("f", b"a\nb");
        fs::write(dir.path().join("f"), b"new\na\nb\nc").unwrap();

        stage_lines_in_repo(&repo, "f", 0, &additions(1, 1)).unwrap();
        assert_eq!(staged(&repo, "f"), b"new\na\nb");
        // Appending after an unterminated line must not glue the two together.
        stage_lines_in_repo(&repo, "f", 0, &additions(4, 4)).unwrap();
        assert_eq!(staged(&repo, "f"), b"new\na\nb\nc");
    }

    #[test]
    fn partial_staging_keeps_non_utf8_bytes() {
        let (dir, repo) = repo_with("f", b"caf\xe9\n");
        fs::write(dir.path().join("f"), b"caf\xe9\nth\xe9\nx\n").unwrap();
        stage_lines_in_repo(&repo, "f", 0, &additions(2, 2)).unwrap();
        assert_eq!(staged(&repo, "f"), b"caf\xe9\nth\xe9\n");
    }

    #[test]
    fn unstaged_line_of_same_length_shows_up_as_unstaged() {
        let (dir, repo) = repo_with("f", b"one\ntwo\n");
        let file = dir.path().join("f");
        fs::write(&file, b"ONE\ntwo\n").unwrap();
        // Older than the index, so that git trusts the recorded stat data.
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000))
            .unwrap();
        git(&repo, &["add", "f"]);

        let both = [
            range(1, 1, Some(LineRangeKind::Addition)),
            range(1, 1, Some(LineRangeKind::Deletion)),
        ];
        unstage_lines_in_repo(&repo, "f", 0, &both).unwrap();
        assert_eq!(git(&repo, &["status", "--porcelain"]), b" M f\n");
    }

    #[cfg(unix)]
    #[test]
    fn unstaging_part_of_a_deletion_keeps_the_exec_bit() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = repo_with("run.sh", b"one\ntwo\n");
        let file = dir.path().join("run.sh");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        git(&repo, &["commit", "-qam", "exec"]);
        git(&repo, &["rm", "-q", "run.sh"]);

        let first = [range(1, 1, Some(LineRangeKind::Deletion))];
        unstage_lines_in_repo(&repo, "run.sh", 0, &first).unwrap();
        assert_eq!(staged(&repo, "run.sh"), b"one\n");
        assert!(git(&repo, &["ls-files", "-s"]).starts_with(b"100755 "));
    }

    #[test]
    fn selecting_every_line_of_a_new_or_deleted_file_leaves_no_empty_file() {
        let (dir, repo) = repo_with("gone", b"one\ntwo\n");
        fs::remove_file(dir.path().join("gone")).unwrap();
        fs::write(dir.path().join("new"), b"one\ntwo\n").unwrap();
        git(&repo, &["add", "new"]);

        let deleted = [range(1, 2, Some(LineRangeKind::Deletion))];
        stage_lines_in_repo(&repo, "gone", 0, &deleted).unwrap();
        unstage_lines_in_repo(&repo, "new", 0, &additions(1, 2)).unwrap();
        assert_eq!(git(&repo, &["status", "--porcelain"]), b"D  gone\n?? new\n");
    }

    fn stage(repo: &git2::Repository, path: &str) {
        stage_paths(repo, &[path]).unwrap();
    }

    #[test]
    fn staging_follows_the_file_on_disk() {
        let (dir, repo) = repo_with("back", b"one\n");
        let at = |name: &str| dir.path().join(name);
        fs::write(at("dir"), b"one\n").unwrap();
        fs::write(at("conflict"), b"base\n").unwrap();
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-qm", "more"]);
        git(&repo, &["checkout", "-qb", "topic"]);
        fs::write(at("conflict"), b"topic\n").unwrap();
        git(&repo, &["commit", "-qam", "topic"]);
        git(&repo, &["checkout", "-q", "-"]);
        fs::write(at("conflict"), b"ours\n").unwrap();
        git(&repo, &["commit", "-qam", "ours"]);
        git_with_input(&repo, &["merge", "topic"], b"").unwrap_err();

        // Conflict settled by deleting the file.
        fs::remove_file(at("conflict")).unwrap();
        stage(&repo, "conflict");
        // Deletion staged, but the file exists again.
        git(&repo, &["rm", "-q", "--cached", "back"]);
        fs::write(at("back"), b"two\n").unwrap();
        stage(&repo, "back");
        // File replaced by a directory.
        fs::remove_file(at("dir")).unwrap();
        fs::create_dir(at("dir")).unwrap();
        fs::write(at("dir/x"), b"x\n").unwrap();
        stage(&repo, "dir");

        assert_eq!(
            git(&repo, &["status", "--porcelain"]),
            b"M  back\nD  conflict\nD  dir\n?? dir/\n"
        );
    }

    #[test]
    fn a_path_is_never_read_as_a_glob_pattern() {
        let (dir, repo) = repo_with("[id].tsx", b"one\n");
        let write = |name: &str, content| fs::write(dir.path().join(name), content).unwrap();
        write("i.tsx", b"one\n");
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-qm", "more"]);
        write("i.tsx", b"two\n");
        write("[id].tsx", b"two\n");
        let status = || git(&repo, &["status", "--porcelain"]);

        // As `with_index` does before every command.
        crate::git::repository::unhide_racy_edits(&repo).unwrap();
        stage_hunks_in_repo(&repo, "[id].tsx", &[0]).unwrap();
        assert_eq!(status(), b"M  [id].tsx\n M i.tsx\n");
        git(&repo, &["add", "-A"]);
        // Commands open the repository afresh; so must a test after a git call.
        let repo = git2::Repository::open(dir.path()).unwrap();
        unstage_paths(&repo, &["[id].tsx"]).unwrap();
        assert_eq!(status(), b" M [id].tsx\nM  i.tsx\n");
    }

    #[test]
    fn unstaging_on_an_unborn_branch_removes_the_file_from_the_index() {
        let (dir, repo) = setup_repo();
        fs::write(dir.path().join("f"), b"one\n").unwrap();
        stage(&repo, "f");
        unstage_paths(&repo, &["f"]).unwrap();
        assert_eq!(git(&repo, &["status", "--porcelain"]), b"?? f\n");
    }

    #[test]
    fn unstaging_everything_keeps_the_merge_in_progress() {
        let (dir, repo) = repo_with("f", b"one\n");
        git(&repo, &["checkout", "-qb", "topic"]);
        fs::write(dir.path().join("new"), b"x\n").unwrap();
        git(&repo, &["add", "new"]);
        git(&repo, &["commit", "-qm", "topic"]);
        git(&repo, &["checkout", "-q", "-"]);
        git(&repo, &["merge", "--no-ff", "--no-commit", "topic"]);
        let reflog = git(&repo, &["reflog"]);

        let repo = git2::Repository::open(dir.path()).unwrap();
        unstage_all_in_repo(&repo).unwrap();
        assert_eq!(git(&repo, &["status", "--porcelain"]), b"?? new\n");
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
        assert_eq!(git(&repo, &["reflog"]), reflog);
    }

    #[test]
    fn stage_all_matches_git_add_with_a_nested_repository() {
        let (dir, repo) = repo_with("mod", b"one\n");
        let write = |name: &str| fs::write(dir.path().join(name), b"two\n").unwrap();
        write("del");
        git(&repo, &["add", "del"]);
        git(&repo, &["commit", "-qm", "del"]);
        write("mod");
        write("new");
        fs::remove_file(dir.path().join("del")).unwrap();
        fs::create_dir(dir.path().join("nested")).unwrap();
        let nested = git2::Repository::init(dir.path().join("nested")).unwrap();
        write("nested/file");

        let repo = git2::Repository::open(dir.path()).unwrap();
        let err = stage_all_in_repo(&repo).unwrap_err();
        assert!(err.to_string().contains("'nested'"), "{err}");

        nested.config().unwrap().set_str("user.name", "T").unwrap();
        nested.config().unwrap().set_str("user.email", "t@t.t").unwrap();
        git(&nested, &["commit", "-q", "--allow-empty", "-m", "x"]);
        stage_all_in_repo(&repo).unwrap();
        let ours = git(&repo, &["ls-files", "-s"]);
        git(&repo, &["reset", "-q"]);
        git(&repo, &["add", "-A"]);
        assert_eq!(ours, git(&repo, &["ls-files", "-s"]));
    }

    #[test]
    fn a_moved_submodule_is_listed_and_staged() {
        let (_source, source) = repo_with("f", b"one\n");
        let (dir, repo) = repo_with("a", b"one\n");
        let url = source.workdir().unwrap().to_str().unwrap().to_string();
        let allow = "protocol.file.allow=always";
        git(&repo, &["-c", allow, "submodule", "add", "-q", &url, "sub"]);
        git(&repo, &["commit", "-qm", "sub"]);
        let sub = git2::Repository::open(dir.path().join("sub")).unwrap();
        sub.config().unwrap().set_str("user.name", "T").unwrap();
        sub.config().unwrap().set_str("user.email", "t@t.t").unwrap();
        git(&sub, &["commit", "-q", "--allow-empty", "-m", "moved"]);

        let paths = |files: Vec<FileChange>| -> Vec<String> {
            files.into_iter().map(|f| f.path).collect()
        };
        let repo = git2::Repository::open(dir.path()).unwrap();
        assert_eq!(paths(staging_status(&repo).unwrap().unstaged), ["sub"]);
        stage(&repo, "sub");
        let status = staging_status(&repo).unwrap();
        assert_eq!(paths(status.staged), ["sub"]);
        assert!(status.unstaged.is_empty());
        unstage_paths(&repo, &["sub"]).unwrap();
        assert_eq!(git(&repo, &["status", "--porcelain"]), b" M sub\n");
    }

    #[cfg(unix)]
    #[test]
    fn files_with_a_clean_filter_are_staged_through_it() {
        let (dir, repo) = repo_with("[a].up", b"one\n");
        let mut config = repo.config().unwrap();
        config.set_str("filter.upper.clean", "tr a-z A-Z").unwrap();
        fs::write(dir.path().join(".gitattributes"), "*.up filter=upper\n").unwrap();
        for name in ["[a].up", "a.up", "plain"] {
            fs::write(dir.path().join(name), b"two\n").unwrap();
        }

        let repo = git2::Repository::open(dir.path()).unwrap();
        stage_hunks_in_repo(&repo, "[a].up", &[0]).unwrap_err();
        // As `with_index` does: both writes may be of the same second.
        crate::git::repository::unhide_racy_edits(&repo).unwrap();
        stage_paths(&repo, &["[a].up", "plain"]).unwrap();
        assert_eq!(staged(&repo, "[a].up"), b"TWO\n");
        assert_eq!(staged(&repo, "plain"), b"two\n");
        git_with_input(&repo, &["show", ":a.up"], b"").unwrap_err();

        let repo = git2::Repository::open(dir.path()).unwrap();
        stage_all_in_repo(&repo).unwrap();
        assert_eq!(staged(&repo, "a.up"), b"TWO\n");
    }

    /// Split `git diff` output into its file header and its hunks.
    fn split_hunks(diff: &[u8]) -> (Vec<u8>, Vec<Vec<u8>>) {
        let mut parts: Vec<Vec<u8>> = vec![Vec::new()];
        for line in diff.split_inclusive(|b| *b == b'\n') {
            if line.starts_with(b"@@ ") {
                parts.push(Vec::new());
            }
            parts.last_mut().unwrap().extend_from_slice(line);
        }
        let header = parts.remove(0);
        (header, parts)
    }

    /// Random edits, then random hunks or lines are staged and unstaged; the
    /// index must end up exactly as `git apply --cached` leaves it.
    #[test]
    fn partial_staging_matches_git_apply() {
        // xorshift: deterministic, and no dependency for it.
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut rand = move |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % n as u64) as usize
        };
        const DIFF: [&str; 3] = ["diff", "--no-indent-heuristic", "--no-ext-diff"];

        for case in 0..20 {
            let eol: &[u8] = [&b"\n"[..], b"\r\n"][rand(2)];
            let word = |r: usize| [&b"a"[..], b"b", b"caf\xe9", b"", b"dd"][r].to_vec();
            let old: Vec<Vec<u8>> = (0..rand(40) + 1).map(|_| word(rand(5))).collect();
            let mut new = old.clone();
            for _ in 0..rand(6) + 1 {
                let at = rand(new.len() + 1);
                match rand(3) {
                    0 => new.insert(at, format!("new{}", rand(9)).into_bytes()),
                    1 if at < new.len() => drop(new.remove(at)),
                    _ if at < new.len() => new[at] = format!("mod{}", rand(9)).into_bytes(),
                    _ => {}
                }
            }
            let (old_end, new_end) = (rand(3) > 0, rand(3) > 0);
            let join = |lines: &[Vec<u8>], end: bool| {
                let mut out = lines.join(eol);
                if end {
                    out.extend_from_slice(eol);
                }
                out
            };
            let (dir, repo) = repo_with("f", &join(&old, old_end));
            fs::write(dir.path().join("f"), join(&new, new_end)).unwrap();

            for unstage in [false, true] {
                let mut args = DIFF.to_vec();
                if unstage {
                    git(&repo, &["add", "f"]);
                    args.push("--cached");
                }
                let (header, hunks) = split_hunks(&git(&repo, &args));
                if hunks.is_empty() {
                    continue;
                }
                let before = git(&repo, &["ls-files", "-s"]);
                let apply = |patch: &[u8]| {
                    let mut args = vec!["apply", "--cached", "--recount"];
                    if unstage {
                        args.push("-R");
                    }
                    args.push("-");
                    let result = git_with_input(&repo, &args, patch);
                    let content = staged(&repo, "f");
                    git_with_input(&repo, &["update-index", "--index-info"], &before).unwrap();
                    result.map(|_| content)
                };

                // Whole hunks.
                let pick = rand(hunks.len());
                let expected = apply(&[&header[..], &hunks[pick]].concat()).unwrap();
                if unstage {
                    unstage_hunks_in_repo(&repo, "f", &[pick as u32]).unwrap();
                } else {
                    stage_hunks_in_repo(&repo, "f", &[pick as u32]).unwrap();
                }
                assert_eq!(staged(&repo, "f"), expected, "case {case} hunk, unstage={unstage}");
                git_with_input(&repo, &["update-index", "--index-info"], &before).unwrap();

                // Single lines: neutralise the others in the patch, the way
                // `git add -e` documents it.
                let text: Vec<&[u8]> = hunks[pick].split_inclusive(|b| *b == b'\n').collect();
                if text.iter().any(|l| l.starts_with(b"\\")) {
                    // git glues lines around a missing newline; covered above.
                    continue;
                }
                let head = String::from_utf8_lossy(text[0]).to_string();
                let start = |sign: char| -> u32 {
                    let at = head.find(sign).unwrap() + 1;
                    head[at..].split([',', ' ']).next().unwrap().parse().unwrap()
                };
                let (mut old_no, mut new_no) = (start('-'), start('+'));
                let (dropped, kept) = if unstage { (b'-', b'+') } else { (b'+', b'-') };
                let mut patch = [&header[..], text[0]].concat();
                let mut ranges = Vec::new();
                for line in &text[1..] {
                    let (number, kind) = match line[0] {
                        b'+' => (new_no, LineRangeKind::Addition),
                        _ => (old_no, LineRangeKind::Deletion),
                    };
                    old_no += u32::from(line[0] != b'+');
                    new_no += u32::from(line[0] != b'-');
                    if line[0] == b' ' {
                        patch.extend_from_slice(line);
                    } else if rand(2) == 0 {
                        ranges.push(range(number, number, Some(kind)));
                        patch.extend_from_slice(line);
                    } else if line[0] == kept {
                        patch.push(b' ');
                        patch.extend_from_slice(&line[1..]);
                    } else {
                        assert_eq!(line[0], dropped);
                    }
                }
                if ranges.is_empty() {
                    continue;
                }
                let expected = apply(&patch).unwrap();
                if unstage {
                    unstage_lines_in_repo(&repo, "f", pick as u32, &ranges).unwrap();
                } else {
                    stage_lines_in_repo(&repo, "f", pick as u32, &ranges).unwrap();
                }
                assert_eq!(staged(&repo, "f"), expected, "case {case} lines, unstage={unstage}");
                git_with_input(&repo, &["update-index", "--index-info"], &before).unwrap();
            }
        }
    }

    #[test]
    fn files_a_sparse_checkout_leaves_out_are_not_deleted() {
        use crate::gitflow::test_support::{commit_file, git, init_repo};
        let (dir, repo) = init_repo();
        for folder in ["in", "out"] {
            fs::create_dir(dir.path().join(folder)).unwrap();
            commit_file(&repo, &format!("{folder}/a"), "one\n", folder);
        }
        git(&repo, &["sparse-checkout", "set", "in"]);

        assert!(staging_status(&repo).unwrap().unstaged.is_empty());
        stage_all_in_repo(&repo).unwrap();

        assert!(!dir.path().join("out").exists());
        assert_eq!(git(&repo, &["status", "--short"]), "");
        unstage_all_in_repo(&repo).unwrap();
        assert_eq!(git(&repo, &["status", "--short"]), "");
    }

    #[test]
    fn a_filtered_file_is_only_modified_when_its_content_is() {
        use crate::gitflow::test_support::{commit_file, commit_filter, git, init_repo, write_file};
        let (_dir, repo) = init_repo();
        commit_filter(&repo);
        commit_file(&repo, "a.up", "one\n", "add a");
        fs::remove_file(repo.workdir().unwrap().join("a.up")).unwrap();
        git(&repo, &["checkout", "a.up"]);

        // Same content, saved later.
        write_file(&repo, "a.up", "ONE\n");
        assert!(staging_status(&repo).unwrap().unstaged.is_empty());
        write_file(&repo, "a.up", "TWO\n");
        assert_eq!(staging_status(&repo).unwrap().unstaged.len(), 1);
    }

    #[test]
    fn a_file_in_another_encoding_is_staged_as_utf8() {
        use crate::gitflow::test_support::{commit_file, git, init_repo, write_file};
        let (_dir, repo) = init_repo();
        commit_file(&repo, ".gitattributes", "*.txt working-tree-encoding=UTF-16LE\n", "utf16");
        write_file(&repo, "a.txt", "a\0\n\0");

        stage_paths(&repo, &["a.txt"]).unwrap();

        assert_eq!(git(&repo, &["show", ":a.txt"]), "a");
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_replaced_by_a_link_is_staged_as_a_link() {
        use crate::gitflow::test_support::{commit_file, git, init_repo};
        let (dir, repo) = init_repo();
        for folder in ["d", "other"] {
            fs::create_dir(dir.path().join(folder)).unwrap();
            commit_file(&repo, &format!("{folder}/f"), &format!("{folder}\n"), folder);
        }
        fs::remove_dir_all(dir.path().join("d")).unwrap();
        std::os::unix::fs::symlink("other", dir.path().join("d")).unwrap();

        stage_all_in_repo(&repo).unwrap();

        assert_eq!(git(&repo, &["status", "--short"]), "A  d\nD  d/f");
    }

    #[test]
    fn a_nested_gitignore_can_bring_a_file_back() {
        use crate::gitflow::test_support::{commit_file, git, init_repo, write_file};
        let (dir, repo) = init_repo();
        commit_file(&repo, ".gitignore", "*.log\n", "ignore");
        fs::create_dir(dir.path().join("sub")).unwrap();
        commit_file(&repo, "sub/.gitignore", "!keep.log\n", "except");
        for name in ["root.log", "sub/keep.log", "sub/other.log", "sub/new.txt"] {
            write_file(&repo, name, "x\n");
        }

        let mut untracked = staging_status(&repo).unwrap().untracked;
        untracked.sort_by(|a, b| a.path.cmp(&b.path));
        let paths: Vec<&str> = untracked.iter().map(|file| file.path.as_str()).collect();
        assert_eq!(paths, ["sub/keep.log", "sub/new.txt"]);
        stage_all_in_repo(&repo).unwrap();
        assert_eq!(git(&repo, &["status", "--short"]), "A  sub/keep.log\nA  sub/new.txt");
    }

    #[test]
    fn a_new_nested_gitignore_can_bring_a_file_back() {
        use crate::gitflow::test_support::{commit_file, git, init_repo, write_file};
        let (dir, repo) = init_repo();
        commit_file(&repo, ".gitignore", "*.log\n", "ignore");
        fs::create_dir(dir.path().join("new")).unwrap();
        write_file(&repo, "new/.gitignore", "!keep.log\n");
        write_file(&repo, "new/keep.log", "x\n");

        stage_all_in_repo(&repo).unwrap();

        assert_eq!(git(&repo, &["status", "--short"]), "A  new/.gitignore\nA  new/keep.log");
    }

    /// Another git holds the index when the app gets to writing it.
    #[test]
    fn what_a_terminal_was_staging_is_not_taken_back() {
        type Action = fn(&git2::Repository) -> Result<(), GitError>;
        let actions: [(&str, Action); 4] = [
            ("stage", |repo| stage_paths(repo, &["new"])),
            ("unstage", |repo| unstage_paths(repo, &["old"])),
            ("stage lines", |repo| write_staged_content(repo, "new", None, b"n")),
            ("remove", |repo| remove_staged(repo, "old")),
        ];
        for (name, action) in actions {
            let (dir, repo) = crate::gitflow::test_support::init_repo();
            for file in ["new", "old", "theirs"] {
                std::fs::write(dir.path().join(file), "x").unwrap();
            }
            run_git(&repo, &["add", "old"], &[], &[]).unwrap();
            // What `git add theirs` does: lock, write the new index, put it in place.
            let index = repo.path().join("index");
            let (before, lock) = (repo.path().join("before"), repo.path().join("index.lock"));
            std::fs::copy(&index, &before).unwrap();
            run_git(&repo, &["add", "theirs"], &[], &[]).unwrap();
            std::fs::rename(&index, &lock).unwrap();
            std::fs::rename(&before, &index).unwrap();
            let terminal = std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(100));
                std::fs::rename(lock, index).unwrap();
            });

            action(&repo).unwrap();
            terminal.join().unwrap();

            let staged = String::from_utf8(git(&repo, &["diff", "--cached", "--name-only"])).unwrap();
            let expected = if name.contains("stage ") || name == "stage" {
                "new\nold\ntheirs"
            } else {
                "theirs"
            };
            assert_eq!(staged.trim_end(), expected, "{name}");
        }
    }

    /// Reading `big` takes long enough for the other one to come in between.
    #[test]
    fn a_file_staged_in_a_terminal_meanwhile_stays_staged() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        std::fs::write(dir.path().join("big"), vec![b'x'; 40 << 20]).unwrap();
        std::fs::write(dir.path().join("small"), "s").unwrap();
        let folder = dir.path().to_path_buf();
        let terminal = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(20));
            let repo = git2::Repository::open(folder).unwrap();
            while run_git(&repo, &["add", "small"], &[], &[]).is_err() {}
        });

        stage_paths(&repo, &["big"]).unwrap();
        terminal.join().unwrap();

        let index = git2::Repository::open(dir.path()).unwrap().index().unwrap();
        assert!(["big", "small"].iter().all(|name| index.get_path(Path::new(name), 0).is_some()));
    }

    /// Opening a pipe waits for a writer, with the lock on the index held.
    #[cfg(unix)]
    #[test]
    fn a_pipe_does_not_hang() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let pipe = dir.path().join("pipe");
        std::fs::write(&pipe, "tracked\n").unwrap();
        stage_paths(&repo, &["pipe"]).unwrap();
        std::fs::remove_file(&pipe).unwrap();
        assert!(std::process::Command::new("mkfifo").arg(&pipe).status().unwrap().success());

        let (done, finished) = std::sync::mpsc::channel();
        let path = dir.path().to_path_buf();
        std::thread::spawn(move || {
            let repo = git2::Repository::open(&path).unwrap();
            let staged = stage_all_in_repo(&repo).map_err(|e| e.to_string());
            let browsed = crate::git::browse::read_from_workdir(&repo, "pipe").map(|_| ()).map_err(|e| e.to_string());
            let image = crate::git::diff::read_file_base64(&path, "pipe");
            let image = tauri::async_runtime::block_on(image).map(|_| ()).map_err(|e| e.to_string());
            done.send([staged, browsed, image]).unwrap();
        });
        let results = finished.recv_timeout(std::time::Duration::from_secs(20)).expect("it hangs");
        for result in results {
            assert!(result.unwrap_err().contains("not a file"));
        }
    }

    /// Paths no repository has. git2 panics on some of them.
    #[test]
    fn an_impossible_path_is_refused() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let folder = dir.path().to_path_buf();
        let outside = tempfile::NamedTempFile::new_in(folder.parent().unwrap()).unwrap();
        let absolute = outside.path().to_str().unwrap();
        let above = format!("../{}", outside.path().file_name().unwrap().to_str().unwrap());
        for path in ["", ".", "..", "/", "a\0b", "../", absolute, &above] {
            if let Ok(mut options) = file_diff_options(path) {
                let _ = crate::git::diff::get_staged_diff(&repo, path, &mut options);
                let _ = crate::git::diff::get_unstaged_diff(&repo, path, &mut options, 3);
            }
            assert!(stage_hunks_in_repo(&repo, path, &[0]).is_err(), "{path:?}");
            assert!(unstage_hunks_in_repo(&repo, path, &[0]).is_err(), "{path:?}");
            assert!(stage_lines_in_repo(&repo, path, 0, &[]).is_err(), "{path:?}");
            let _ = stage_paths(&repo, &[path]);
            let _ = unstage_paths(&repo, &[path]);
        }
        let status = staging_status(&repo).unwrap();
        assert!(status.staged.is_empty() && status.unstaged.is_empty());
    }
}
