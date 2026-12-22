use base64::Engine as _;
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::Path;
use tauri::State;

use crate::git::cli::{download_missing_files, git_available, run_git};
use crate::git::error::GitError;
use crate::git::history::shown_commit;
use crate::git::repository::{RepositoryState, is_there_under_another_form, real_paths};
use crate::git::staging::has_external_filter;

/// Origin type of a diff line.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum DiffLineOrigin {
    Context,
    Addition,
    Deletion,
}

/// A single line in a diff hunk with origin and line numbers.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub origin: DiffLineOrigin,
    pub old_lineno: Option<u32>,
    pub new_lineno: Option<u32>,
    pub content: String,
}

/// Enhanced diff hunk with per-line detail for interactive staging.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunkDetail {
    pub index: u32,
    /// Identifies the hunk by its content, to stage what was on screen.
    pub id: String,
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub header: String,
    pub lines: Vec<DiffLine>,
}

/// A single diff hunk with line range information.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    pub header: String,
}

/// Complete file diff with old/new content for Monaco DiffEditor.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub old_content: String,
    pub new_content: String,
    pub hunks: Vec<DiffHunk>,
    pub is_binary: bool,
    pub language: String,
}

/// Extract hunks (and optionally per-line detail) from a git2::Diff.
///
/// When `include_lines` is false, returns empty `DiffHunkDetail` vec (backward compat).
/// When true, populates per-line data using the line callback of `diff.foreach()`.
pub fn extract_hunks_from_diff(
    diff: &git2::Diff,
    include_lines: bool,
) -> Result<(Vec<DiffHunk>, Vec<DiffHunkDetail>, bool), GitError> {
    use std::cell::RefCell;

    let is_binary = RefCell::new(false);
    let hunks = RefCell::new(Vec::new());
    let detailed_hunks: RefCell<Vec<DiffHunkDetail>> = RefCell::new(Vec::new());
    let hunk_index = RefCell::new(0u32);

    if include_lines {
        diff.foreach(
            &mut |delta, _| {
                if delta.flags().is_binary() {
                    *is_binary.borrow_mut() = true;
                }
                true
            },
            None,
            Some(&mut |_delta, hunk| {
                hunks.borrow_mut().push(DiffHunk {
                    old_start: hunk.old_start(),
                    old_lines: hunk.old_lines(),
                    new_start: hunk.new_start(),
                    new_lines: hunk.new_lines(),
                    header: String::from_utf8_lossy(hunk.header()).to_string(),
                });
                let idx = *hunk_index.borrow();
                detailed_hunks.borrow_mut().push(DiffHunkDetail {
                    index: idx,
                    id: String::new(),
                    old_start: hunk.old_start(),
                    old_lines: hunk.old_lines(),
                    new_start: hunk.new_start(),
                    new_lines: hunk.new_lines(),
                    header: String::from_utf8_lossy(hunk.header()).to_string(),
                    lines: Vec::new(),
                });
                *hunk_index.borrow_mut() = idx + 1;
                true
            }),
            Some(&mut |_delta, _hunk, line| {
                if let Some(detail) = detailed_hunks.borrow_mut().last_mut() {
                    detail.lines.push(DiffLine {
                        origin: match line.origin() {
                            '+' => DiffLineOrigin::Addition,
                            '-' => DiffLineOrigin::Deletion,
                            _ => DiffLineOrigin::Context,
                        },
                        old_lineno: line.old_lineno(),
                        new_lineno: line.new_lineno(),
                        content: String::from_utf8_lossy(line.content()).to_string(),
                    });
                }
                true
            }),
        )?;
    } else {
        diff.foreach(
            &mut |delta, _| {
                if delta.flags().is_binary() {
                    *is_binary.borrow_mut() = true;
                }
                true
            },
            None,
            Some(&mut |_delta, hunk| {
                hunks.borrow_mut().push(DiffHunk {
                    old_start: hunk.old_start(),
                    old_lines: hunk.old_lines(),
                    new_start: hunk.new_start(),
                    new_lines: hunk.new_lines(),
                    header: String::from_utf8_lossy(hunk.header()).to_string(),
                });
                true
            }),
            None,
        )?;
    }

    Ok((
        hunks.into_inner(),
        detailed_hunks.into_inner(),
        is_binary.into_inner(),
    ))
}

/// A name that is not UTF-8 reaches the window, and comes back, without the
/// bytes that would find the file.
fn ensure_name_can_be_shown(repo: &git2::Repository, path: &str) -> Result<(), GitError> {
    if real_paths(repo, &[path])? == [Path::new(path)] {
        return Ok(());
    }
    Err(GitError::OperationFailed(
        "The name of this file is not UTF-8 text. It can be staged, but its changes cannot be shown"
            .to_string(),
    ))
}

/// Options to diff exactly the file `path`. Without the flag libgit2 reads the
/// path as a glob pattern, and `[id].tsx` selects `i.tsx` but not itself.
pub(crate) fn file_diff_options(path: &str) -> Result<git2::DiffOptions, git2::Error> {
    let mut opts = git2::DiffOptions::new();
    opts.pathspec(path)?.disable_pathspec_match(true).update_index(false);
    Ok(opts)
}

/// Patch of `path` in `diff`, if the file is part of it.
pub(crate) fn file_patch<'d>(
    diff: &'d git2::Diff<'_>,
    path: &str,
) -> Result<Option<git2::Patch<'d>>, git2::Error> {
    let position = diff.deltas().position(|delta| {
        [delta.new_file().path(), delta.old_file().path()].contains(&Some(Path::new(path)))
    });
    match position {
        Some(i) => git2::Patch::from_diff(diff, i),
        None => Ok(None),
    }
}

/// See [`DiffHunkDetail::id`]: its position and every line of it.
pub(crate) fn hunk_id(patch: &git2::Patch<'_>, hunk: usize) -> Result<String, git2::Error> {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::hash::DefaultHasher::new();
    let (header, lines) = patch.hunk(hunk)?;
    header.header().hash(&mut hasher);
    for i in 0..lines {
        let line = patch.line_in_hunk(hunk, i)?;
        (line.origin(), line.content()).hash(&mut hasher);
    }
    Ok(format!("{:016x}", hasher.finish()))
}

/// Apply to `base` only the changes of `patch` for which `selected(hunk, line)`
/// holds. Works on raw bytes, so line endings, encoding and a missing final
/// newline survive exactly as they are in the blobs.
pub(crate) fn apply_changes(
    base: &[u8],
    patch: &git2::Patch,
    selected: impl Fn(u32, &git2::DiffLine) -> bool,
) -> Result<Vec<u8>, GitError> {
    let base_lines: Vec<&[u8]> = base.split_inclusive(|b| *b == b'\n').collect();
    let eol: &[u8] = if base_lines.first().is_some_and(|l| l.ends_with(b"\r\n")) {
        b"\r\n"
    } else {
        b"\n"
    };
    let mut out = Vec::with_capacity(base.len());
    let push = |out: &mut Vec<u8>, line: &[u8]| {
        // A line that used to be the unterminated last one now has a successor.
        if !out.is_empty() && !out.ends_with(b"\n") {
            out.extend_from_slice(eol);
        }
        out.extend_from_slice(line);
    };

    let mut next = 0; // first base line not yet handled
    for hunk in 0..patch.num_hunks() {
        let (header, line_count) = patch.hunk(hunk)?;
        // For a pure insertion git reports the line *before* the hunk.
        let start = header.old_start() as usize - usize::from(header.old_lines() > 0);
        for line in &base_lines[next..start] {
            push(&mut out, line);
        }
        next = start;

        for i in 0..line_count {
            let line = patch.line_in_hunk(hunk, i)?;
            match line.origin() {
                '+' => {
                    if selected(hunk as u32, &line) {
                        push(&mut out, line.content());
                    }
                }
                '-' | ' ' => {
                    if line.origin() == ' ' || !selected(hunk as u32, &line) {
                        push(&mut out, base_lines[next]);
                    }
                    next += 1;
                }
                // "\\ No newline at end of file" markers are not content.
                _ => {}
            }
        }
    }
    for line in &base_lines[next..] {
        push(&mut out, line);
    }
    Ok(out)
}

/// Detect Monaco language ID from file extension.
fn detect_language(path: &str) -> String {
    let path = Path::new(path);
    // Files such as `Dockerfile` are known by their name.
    let ext = path
        .extension()
        .or(path.file_name())
        .and_then(|e| e.to_str())
        .unwrap_or("");

    match ext.to_lowercase().as_str() {
        "rs" => "rust",
        // Monaco has no separate languages for the JSX variants.
        "ts" | "tsx" => "typescript",
        "js" | "jsx" => "javascript",
        "json" => "json",
        "md" => "markdown",
        "html" => "html",
        "css" => "css",
        "scss" => "scss",
        "less" => "less",
        "py" => "python",
        "go" => "go",
        "java" => "java",
        "c" | "h" => "c",
        "cpp" | "hpp" | "cc" | "cxx" => "cpp",
        "cs" => "csharp",
        "razor" | "cshtml" => "razor",
        "rb" => "ruby",
        "php" => "php",
        "swift" => "swift",
        "kt" | "kts" => "kotlin",
        "scala" => "scala",
        "sql" => "sql",
        "sh" | "bash" => "shell",
        "ps1" => "powershell",
        "yaml" | "yml" => "yaml",
        "toml" => "toml",
        "xml" => "xml",
        "svg" => "xml",
        "vue" => "vue",
        "svelte" => "svelte",
        "graphql" | "gql" => "graphql",
        "dockerfile" => "dockerfile",
        "makefile" => "makefile",
        _ => "plaintext",
    }
    .to_string()
}

/// Get the diff for a specific file.
///
/// If `staged` is true, shows diff between HEAD and index.
/// If `staged` is false, shows diff between index and workdir.
#[tauri::command]
pub async fn get_file_diff(
    path: String,
    staged: bool,
    context_lines: u32,
    state: State<'_, RepositoryState>,
) -> Result<FileDiff, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    let file_path = path.clone();
    let language = detect_language(&path);

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        ensure_name_can_be_shown(&repo, &file_path)?;

        let mut diff_opts = file_diff_options(&file_path)?;
        diff_opts.context_lines(context_lines);

        let (old_content, new_content, hunks, is_binary) = if staged {
            // Staged diff: HEAD -> index
            get_staged_diff(&repo, &file_path, &mut diff_opts)?
        } else {
            // Unstaged diff: index -> workdir
            get_unstaged_diff(&repo, &file_path, &mut diff_opts, context_lines)?
        };

        Ok(FileDiff {
            path: file_path,
            old_content,
            new_content,
            hunks,
            is_binary,
            language,
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Get per-line diff detail for a specific file.
///
/// Returns enhanced hunk data with individual line information for interactive staging.
#[tauri::command]
pub async fn get_file_diff_hunks(
    path: String,
    staged: bool,
    state: State<'_, RepositoryState>,
) -> Result<Vec<DiffHunkDetail>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    let file_path = path.clone();

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        ensure_name_can_be_shown(&repo, &file_path)?;

        let mut diff_opts = file_diff_options(&file_path)?;

        let diff = if staged {
            // Staged diff: HEAD -> index
            let head_tree = match repo.head() {
                Ok(head_ref) => Some(head_ref.peel_to_tree()?),
                Err(e) if e.code() == git2::ErrorCode::UnbornBranch => None,
                Err(e) => return Err(GitError::from(e)),
            };
            repo.diff_tree_to_index(head_tree.as_ref(), None, Some(&mut diff_opts))?
        } else {
            // Unstaged diff: index -> workdir
            workdir_diff(&repo, &file_path, &mut diff_opts, 3)?
        };

        let (_hunks, mut detailed_hunks, is_binary) = extract_hunks_from_diff(&diff, true)?;

        // For binary files, return empty vec
        if is_binary {
            return Ok(Vec::new());
        }
        if let Some(patch) = file_patch(&diff, &file_path)? {
            for hunk in &mut detailed_hunks {
                hunk.id = hunk_id(&patch, hunk.index as usize)?;
            }
        }

        Ok(detailed_hunks)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Get diff for staged changes (HEAD -> index).
fn get_staged_diff(
    repo: &git2::Repository,
    file_path: &str,
    diff_opts: &mut git2::DiffOptions,
) -> Result<(String, String, Vec<DiffHunk>, bool), GitError> {
    // Get HEAD tree (may not exist for fresh repos)
    let head_tree = match repo.head() {
        Ok(head_ref) => Some(head_ref.peel_to_tree()?),
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => None,
        Err(e) => return Err(GitError::from(e)),
    };

    let diff = repo.diff_tree_to_index(head_tree.as_ref(), None, Some(diff_opts))?;

    let (hunks, _detailed, is_binary) = extract_hunks_from_diff(&diff, false)?;

    if is_binary {
        return Ok((String::new(), String::new(), hunks, true));
    }

    // Get old content from HEAD
    let old_content = if let Some(ref tree) = head_tree {
        get_blob_content(repo, tree, file_path)?
    } else {
        String::new()
    };

    // Get new content from index
    let index = repo.index()?;
    let new_content = if let Some(entry) = index.get_path(Path::new(file_path), 0) {
        if entry.mode == 0o160000 {
            return Ok((old_content, submodule_text(entry.id), hunks, false));
        }
        let blob = repo.find_blob(entry.id)?;
        if blob.is_binary() {
            return Ok((String::new(), String::new(), hunks, true));
        }
        String::from_utf8_lossy(blob.content()).to_string()
    } else {
        String::new()
    };

    Ok((old_content, new_content, hunks, false))
}

/// Changes of `path` that are not staged. What git would store for a file that
/// goes through a filter or has another encoding is only known to git.
pub(crate) fn workdir_diff<'r>(
    repo: &'r git2::Repository,
    path: &str,
    diff_opts: &mut git2::DiffOptions,
    context_lines: u32,
) -> Result<git2::Diff<'r>, GitError> {
    let diff = repo.diff_index_to_workdir(None, Some(diff_opts))?;
    let deleted = diff.deltas().any(|delta| delta.status() == git2::Delta::Deleted);
    let filtered = repo.index()?.get_path(Path::new(path), 0).is_some()
        && has_external_filter(repo, Path::new(path));
    if (filtered || deleted && is_there_under_another_form(repo, path)) && git_available() {
        let context = format!("-U{context_lines}");
        let options = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
        // Without the setting, git would look for `path` with composed accents.
        let git = ["-c", "core.precomposeUnicode=false", "--literal-pathspecs", "diff", &context];
        let args = [&git, &options[..], &["--", path]].concat();
        let patch = run_git(repo, &args, &[("GIT_OPTIONAL_LOCKS", "0".to_string())], &[])
            .map_err(GitError::OperationFailed)?;
        return Ok(git2::Diff::from_buffer(&patch)?);
    }
    Ok(diff)
}

/// Get diff for unstaged changes (index -> workdir).
fn get_unstaged_diff(
    repo: &git2::Repository,
    file_path: &str,
    diff_opts: &mut git2::DiffOptions,
    context_lines: u32,
) -> Result<(String, String, Vec<DiffHunk>, bool), GitError> {
    diff_opts
        .include_untracked(true)
        .recurse_untracked_dirs(true)
        .show_untracked_content(true)
        .include_typechange(true);
    let diff = workdir_diff(repo, file_path, diff_opts, context_lines)?;

    let (hunks, _detailed, is_binary) = extract_hunks_from_diff(&diff, false)?;

    if is_binary {
        return Ok((String::new(), String::new(), hunks, true));
    }

    // Get old content from index
    let index = repo.index()?;
    let old_content = if let Some(entry) = index.get_path(Path::new(file_path), 0)
        && entry.mode == 0o160000
    {
        submodule_text(entry.id).into_bytes()
    } else if let Some(entry) = index.get_path(Path::new(file_path), 0) {
        let blob = repo.find_blob(entry.id)?;
        if blob.is_binary() {
            return Ok((String::new(), String::new(), hunks, true));
        }
        blob.content().to_vec()
    } else {
        Vec::new()
    };

    // The new content comes from the diff, not from reading the file: that would
    // follow symbolic links and fail on anything that is not UTF-8.
    let conflicted = index.conflict_get(Path::new(file_path)).is_ok();
    let new_content = match file_patch(&diff, file_path)? {
        // Nor any for a conflicted file: its markers are only on disk.
        _ if conflicted && repo.workdir().is_some_and(|dir| dir.join(file_path).is_dir()) => {
            let commit = repo.find_submodule(file_path).ok().and_then(|sub| sub.workdir_id());
            commit.map(submodule_text).unwrap_or_default().into_bytes()
        }
        _ if conflicted => match std::fs::read(repo.workdir().unwrap_or(repo.path()).join(file_path)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            content => content.map_err(|e| {
                GitError::OperationFailed(format!("Failed to read {file_path}: {e}"))
            })?,
        },
        // libgit2 has no text for a file turned into a link or back.
        Some(patch) if patch.delta().status() == git2::Delta::Typechange => {
            let file = repo.workdir().unwrap_or(repo.path()).join(file_path);
            match std::fs::read_link(&file) {
                Ok(target) => target.to_string_lossy().into_owned().into_bytes(),
                Err(_) => std::fs::read(&file).map_err(|e| {
                    GitError::OperationFailed(format!("Failed to read {file_path}: {e}"))
                })?,
            }
        }
        Some(patch) => apply_changes(&old_content, &patch, |_, _| true)?,
        None => old_content.clone(),
    };

    Ok((
        String::from_utf8_lossy(&old_content).to_string(),
        String::from_utf8_lossy(&new_content).to_string(),
        hunks,
        false,
    ))
}

/// Get the diff for a specific file at a given commit.
///
/// Shows the changes introduced by the commit (parent -> commit).
#[tauri::command]
pub async fn get_commit_file_diff(
    oid: String,
    path: String,
    context_lines: u32,
    state: State<'_, RepositoryState>,
) -> Result<FileDiff, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        commit_file_diff(&repo, &oid, path, context_lines)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Synchronous core of [`get_commit_file_diff`].
fn commit_file_diff(
    repo: &git2::Repository,
    oid: &str,
    path: String,
    context_lines: u32,
) -> Result<FileDiff, GitError> {
    let commit_oid = git2::Oid::from_str(oid)
        .map_err(|e| GitError::OperationFailed(format!("Invalid OID '{}': {}", oid, e)))?;
    let commit = shown_commit(repo, commit_oid)?;
    download_missing_files(repo, commit_oid)?;
    let commit_tree = commit.tree()?;
    let parent_tree = match commit.parent_count() {
        0 => None,
        _ => Some(shown_commit(repo, commit.parent_id(0)?)?.tree()?),
    };

    let renamed_from = match &parent_tree {
        Some(parent) if parent.get_path(Path::new(&path)).is_err() => {
            renamed_from(repo, parent, &commit_tree, &path)?
        }
        _ => None,
    };
    let old_path = renamed_from.as_deref().unwrap_or(&path);

    let mut diff_opts = file_diff_options(&path)?;
    diff_opts.pathspec(old_path)?.context_lines(context_lines);
    let mut diff = repo.diff_tree_to_tree(
        parent_tree.as_ref(),
        Some(&commit_tree),
        Some(&mut diff_opts),
    )?;
    if renamed_from.is_some() {
        diff.find_similar(None)?;
    }
    let (hunks, _detailed, is_binary) = extract_hunks_from_diff(&diff, false)?;

    let (mut old_content, mut new_content) = (String::new(), String::new());
    if !is_binary {
        if let Some(parent) = &parent_tree {
            old_content = get_blob_content(repo, parent, old_path)?;
        }
        new_content = get_blob_content(repo, &commit_tree, &path)?;
    }
    Ok(FileDiff {
        language: detect_language(&path),
        path,
        old_content,
        new_content,
        hunks,
        is_binary,
    })
}

/// Where a file that is new in `commit` comes from, when git sees a rename.
fn renamed_from(
    repo: &git2::Repository,
    parent: &git2::Tree<'_>,
    commit: &git2::Tree<'_>,
    path: &str,
) -> Result<Option<String>, GitError> {
    let mut diff = repo.diff_tree_to_tree(Some(parent), Some(commit), None)?;
    diff.find_similar(None)?;
    Ok(diff
        .deltas()
        .find(|d| {
            d.status() == git2::Delta::Renamed && d.new_file().path() == Some(Path::new(path))
        })
        .and_then(|d| Some(d.old_file().path()?.to_str()?.to_string())))
}

/// Get a file's binary content as a base64 data URI from the working tree.
///
/// Returns a data URI like `data:image/png;base64,...` for use in `<img>` tags.
#[tauri::command]
pub async fn get_file_base64(
    file_path: String,
    state: State<'_, RepositoryState>,
) -> Result<String, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    read_file_base64(&repo_path, &file_path).await
}

pub(crate) async fn read_file_base64(repo_path: &Path, file_path: &str) -> Result<String, GitError> {
    let abs_path = resolve_within_repo(repo_path, file_path)?;
    let failed = |e| GitError::OperationFailed(format!("Failed to read file: {}", e));
    let metadata = tokio::fs::metadata(&abs_path).await.map_err(failed)?;
    if !metadata.is_file() {
        // Reading a pipe waits for somebody to write to it.
        return Err(GitError::OperationFailed(format!("{file_path} is not a file")));
    }
    refuse_too_large(metadata.len())?;
    let data = tokio::fs::read(&abs_path).await.map_err(failed)?;

    let mime = mime_from_extension(file_path);
    let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
    Ok(format!("data:{};base64,{}", mime, b64))
}

const MB: u64 = 1024 * 1024;
/// Largest file that travels to the window as text; larger ones froze it.
const MAX_BASE64_MB: u64 = 50;

fn refuse_too_large(size: u64) -> Result<(), GitError> {
    if size <= MAX_BASE64_MB * MB {
        return Ok(());
    }
    Err(GitError::OperationFailed(format!(
        "This file is too large to show ({} MB, the limit is {MAX_BASE64_MB} MB)",
        size.div_ceil(MB)
    )))
}

/// Get a file's binary content as a base64 data URI from a specific commit.
///
/// Extracts the blob from the commit's tree and returns it as a data URI.
#[tauri::command]
pub async fn get_commit_file_base64(
    oid: String,
    file_path: String,
    state: State<'_, RepositoryState>,
) -> Result<String, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        let commit_oid = git2::Oid::from_str(&oid)
            .map_err(|e| GitError::OperationFailed(format!("Invalid OID: {}", e)))?;
        let commit = shown_commit(&repo, commit_oid)?;
        download_missing_files(&repo, commit_oid)?;
        let tree = commit.tree()?;

        let entry = tree
            .get_path(Path::new(&file_path))
            .map_err(|_| GitError::NotFound(format!("File not found in commit: {}", file_path)))?;
        refuse_too_large(repo.odb()?.read_header(entry.id())?.0 as u64)?;
        let blob = repo.find_blob(entry.id())?;

        let mime = mime_from_extension(&file_path);
        let b64 = base64::engine::general_purpose::STANDARD.encode(blob.content());
        Ok(format!("data:{};base64,{}", mime, b64))
    })
    .await
    .map_err(|e| GitError::OperationFailed(format!("Task join error: {}", e)))?
}

/// Resolve a caller-supplied relative file path against the repository root,
/// guaranteeing the result stays inside the repository.
///
/// Rejects absolute paths and any path containing `..` components up front, then
/// canonicalizes both the repository root and the joined path and verifies the
/// resolved path is still contained within the (canonical) repository root. This
/// prevents path-traversal / arbitrary-file-read via crafted `file_path` values
/// reaching the IPC command.
fn resolve_within_repo(repo_path: &Path, file_path: &str) -> Result<std::path::PathBuf, GitError> {
    let candidate = Path::new(file_path);

    // Reject absolute paths (on Unix `join` discards the base for them) and any
    // parent-dir traversal before touching the filesystem.
    if candidate.is_absolute()
        || candidate
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(GitError::PathNotFound(file_path.to_string()));
    }

    let base = repo_path
        .canonicalize()
        .map_err(|_| GitError::PathNotFound(file_path.to_string()))?;
    let abs = base
        .join(candidate)
        .canonicalize()
        .map_err(|_| GitError::PathNotFound(file_path.to_string()))?;

    if !abs.starts_with(&base) {
        return Err(GitError::PathNotFound(file_path.to_string()));
    }

    Ok(abs)
}

/// Guess MIME type from file extension.
fn mime_from_extension(path: &str) -> &'static str {
    let lower = path.to_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else {
        "application/octet-stream"
    }
}

/// What git shows as the content of a submodule entry.
fn submodule_text(commit: git2::Oid) -> String {
    format!("Subproject commit {commit}\n")
}

/// Get blob content from a tree by path.
fn get_blob_content(
    repo: &git2::Repository,
    tree: &git2::Tree,
    path: &str,
) -> Result<String, GitError> {
    match tree.get_path(Path::new(path)) {
        // A submodule: the commit it points at lives in another repository.
        Ok(entry) if entry.kind() == Some(git2::ObjectType::Commit) => {
            Ok(submodule_text(entry.id()))
        }
        Ok(entry) => {
            let blob = repo.find_blob(entry.id())?;
            if blob.is_binary() {
                Ok(String::new())
            } else {
                Ok(String::from_utf8_lossy(blob.content()).to_string())
            }
        }
        Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(String::new()),
        Err(e) => Err(GitError::from(e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{checkout, commit_file, create_and_checkout, init_repo};

    #[test]
    fn resolve_within_repo_accepts_contained_file() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("image.png"), b"data").unwrap();

        let resolved = resolve_within_repo(dir.path(), "image.png").unwrap();
        assert!(resolved.ends_with("image.png"));
        assert!(resolved.starts_with(dir.path().canonicalize().unwrap()));
    }

    #[test]
    fn resolve_within_repo_accepts_nested_file() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/logo.png"), b"data").unwrap();

        let resolved = resolve_within_repo(dir.path(), "assets/logo.png").unwrap();
        assert!(resolved.ends_with("logo.png"));
    }

    #[test]
    fn resolve_within_repo_rejects_absolute_path() {
        let dir = tempfile::tempdir().unwrap();
        let err = resolve_within_repo(dir.path(), "/etc/passwd").unwrap_err();
        assert!(matches!(err, GitError::PathNotFound(_)));
    }

    #[test]
    fn resolve_within_repo_rejects_parent_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let err = resolve_within_repo(dir.path(), "../../etc/passwd").unwrap_err();
        assert!(matches!(err, GitError::PathNotFound(_)));
    }

    #[test]
    fn resolve_within_repo_rejects_embedded_parent_traversal() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("assets")).unwrap();
        let err = resolve_within_repo(dir.path(), "assets/../../secret").unwrap_err();
        assert!(matches!(err, GitError::PathNotFound(_)));
    }

    #[test]
    fn resolve_within_repo_rejects_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let err = resolve_within_repo(dir.path(), "does_not_exist.png").unwrap_err();
        assert!(matches!(err, GitError::PathNotFound(_)));
    }

    fn commit_all(repo: &git2::Repository) {
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = repo.signature().unwrap();
        let parent = repo.head().unwrap().peel_to_commit().unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "c", &tree, &[&parent])
            .unwrap();
    }

    /// `(old, new, is_binary)` as the unstaged diff viewer gets them.
    fn unstaged(repo: &git2::Repository, path: &str) -> (String, String, bool) {
        let (old, new, _, binary) =
            get_unstaged_diff(repo, path, &mut file_diff_options(path).unwrap(), 3).unwrap();
        (old, new, binary)
    }

    #[test]
    fn unstaged_diff_of_a_conflicted_file_has_the_markers() {
        let (_dir, repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "a.txt", "theirs\n", "theirs");
        checkout(&repo, "main");
        commit_file(&repo, "a.txt", "ours\n", "ours");
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();

        let (_, new, _) = unstaged(&repo, "a.txt");
        assert!(new.contains("<<<<<<<") && new.contains("theirs\n"), "{new}");
    }

    #[test]
    fn a_file_with_a_filter_or_another_encoding_is_compared_as_git_stores_it() {
        use crate::gitflow::test_support::{commit_filter, write_file};
        let (_dir, repo) = init_repo();
        commit_filter(&repo);
        let attributes = "*.up filter=up\n*.txt working-tree-encoding=UTF-16LE\n";
        commit_file(&repo, ".gitattributes", attributes, "utf-16");
        // As stored: in lower case, and in UTF-8.
        commit_file(&repo, "a.up", "one\ntwo\n", "up");
        commit_file(&repo, "a.txt", "one\ntwo\n", "txt");
        write_file(&repo, "a.up", "ONE\nNEW\n");
        write_file(&repo, "a.txt", "o\0n\0e\0\n\0n\0e\0w\0\n\0");

        for path in ["a.up", "a.txt"] {
            let expected = ("one\ntwo\n".to_string(), "one\nnew\n".to_string(), false);
            assert_eq!(unstaged(&repo, path), expected);
        }
    }

    #[test]
    fn unstaged_diff_of_non_utf8_and_untracked_files() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let write = |name: &str, content: &[u8]| {
            std::fs::write(dir.path().join(name), content).unwrap();
        };
        write("latin1.txt", b"caf\xe9\n");
        commit_all(&repo);
        write("latin1.txt", b"caf\xe9\nnew\n");
        write("logo.png", b"\x89PNG\0\0\xff");
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        write("sub/new.txt", b"hello");

        let text = |s: &str| s.to_string();
        assert_eq!(
            unstaged(&repo, "latin1.txt"),
            (text("caf\u{fffd}\n"), text("caf\u{fffd}\nnew\n"), false)
        );
        assert!(unstaged(&repo, "logo.png").2, "untracked image is binary");
        assert_eq!(unstaged(&repo, "sub/new.txt"), (text(""), text("hello"), false));
    }

    #[cfg(unix)]
    #[test]
    fn unstaged_diff_of_a_symlink_shows_its_target_path() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let link = dir.path().join("link");
        std::fs::create_dir(dir.path().join("folder")).unwrap();
        std::os::unix::fs::symlink("gone", &link).unwrap();
        std::fs::write(dir.path().join("file"), "text\n").unwrap();
        commit_all(&repo);
        for target in ["folder", "missing"] {
            std::fs::remove_file(&link).unwrap();
            std::os::unix::fs::symlink(target, &link).unwrap();
            assert_eq!(
                unstaged(&repo, "link"),
                ("gone".to_string(), target.to_string(), false)
            );
        }
        // A file replaced by a link.
        std::fs::remove_file(dir.path().join("file")).unwrap();
        std::os::unix::fs::symlink("gone", dir.path().join("file")).unwrap();
        assert_eq!(
            unstaged(&repo, "file"),
            ("text\n".to_string(), "gone".to_string(), false)
        );
    }

    #[test]
    fn a_submodule_in_conflict_is_shown_as_the_commit_checked_out_in_it() {
        let (dir, repo) = init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap().id();
        let sub = git2::Repository::init(dir.path().join("sub")).unwrap();
        let sig = repo.signature().unwrap();
        let tree = sub.find_tree(sub.index().unwrap().write_tree().unwrap()).unwrap();
        let checked_out = sub.commit(Some("HEAD"), &sig, &sig, "sub", &tree, &[]).unwrap();
        std::fs::write(dir.path().join(".gitmodules"), "[submodule \"sub\"]\npath = sub\nurl = ./sub\n").unwrap();
        let mut index = repo.index().unwrap();
        for stage in 1..=3u16 {
            let mut entry = crate::git::staging::index_entry("sub", head, 0o160000);
            entry.flags = stage << 12;
            index.add(&entry).unwrap();
        }
        index.write().unwrap();

        let (_, new, _) = unstaged(&repo, "sub");
        assert_eq!(new, submodule_text(checked_out));
    }

    #[test]
    fn a_submodule_is_shown_as_the_commit_it_points_at() {
        let (_dir, repo) = crate::gitflow::test_support::init_repo();
        let commit = repo.head().unwrap().target().unwrap();
        let mut builder = repo.treebuilder(None).unwrap();
        builder.insert("sub", commit, 0o160000).unwrap();
        let tree = repo.find_tree(builder.write().unwrap()).unwrap();
        assert_eq!(
            get_blob_content(&repo, &tree, "sub").unwrap(),
            format!("Subproject commit {commit}\n")
        );
    }

    #[test]
    fn a_file_renamed_in_a_commit_is_compared_with_its_old_version() {
        let (dir, repo) = init_repo();
        commit_file(&repo, "other.txt", "unrelated\n", "other");
        commit_file(&repo, "old.txt", "one\ntwo\nthree\nfour\n", "add");
        std::fs::remove_file(dir.path().join("old.txt")).unwrap();
        std::fs::write(dir.path().join("new.txt"), "one\ntwo\nthree\n4\n").unwrap();
        std::fs::write(dir.path().join("added.txt"), "added\n").unwrap();
        let mut index = repo.index().unwrap();
        index.remove_path(Path::new("old.txt")).unwrap();
        index.write().unwrap();
        commit_all(&repo);
        let oid = repo.head().unwrap().target().unwrap().to_string();

        let diff = commit_file_diff(&repo, &oid, "new.txt".into(), 0).unwrap();
        assert_eq!(diff.old_content, "one\ntwo\nthree\nfour\n");
        assert_eq!(diff.new_content, "one\ntwo\nthree\n4\n");
        assert_eq!(diff.hunks.len(), 1);
        assert_eq!((diff.hunks[0].old_start, diff.hunks[0].old_lines), (4, 1));

        let diff = commit_file_diff(&repo, &oid, "added.txt".into(), 3).unwrap();
        assert_eq!((diff.old_content.as_str(), diff.hunks.len()), ("", 1));
    }

    #[tokio::test]
    async fn a_file_too_large_to_show_is_refused_without_reading_it() {
        let dir = tempfile::tempdir().unwrap();
        let file = std::fs::File::create(dir.path().join("huge.png")).unwrap();
        file.set_len(900 * MB).unwrap();
        let error = read_file_base64(dir.path(), "huge.png").await.unwrap_err();
        assert!(error.to_string().contains("900 MB, the limit is 50 MB"));

        std::fs::write(dir.path().join("ok.png"), "x").unwrap();
        let ok = read_file_base64(dir.path(), "ok.png").await.unwrap();
        assert_eq!(ok, "data:image/png;base64,eA==");
    }

    #[test]
    fn languages_are_ones_monaco_knows() {
        assert_eq!(detect_language("src/App.tsx"), "typescript");
        assert_eq!(detect_language("src/App.jsx"), "javascript");
        assert_eq!(detect_language("docker/Dockerfile"), "dockerfile");
        assert_eq!(detect_language("LICENSE"), "plaintext");
    }
}
