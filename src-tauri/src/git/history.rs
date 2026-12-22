use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use std::cell::RefCell;
use std::collections::HashMap;
use tauri::State;

use crate::git::cli::download_missing_files;
use crate::git::error::GitError;
use crate::git::repository::RepositoryState;

/// Summary of a commit for list display.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitSummary {
    pub oid: String,
    pub short_oid: String,
    /// First parent first
    pub parent_oids: Vec<String>,
    pub message_subject: String,
    pub author_name: String,
    pub author_email: String,
    /// Unix timestamp in milliseconds (safe for JS Number up to year 275760)
    #[specta(type = Number)]
    pub timestamp_ms: f64,
}

/// A file changed in a commit.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FileChanged {
    pub path: String,
    pub status: String,
    pub additions: i32,
    pub deletions: i32,
}

/// Full details of a commit.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitDetails {
    pub oid: String,
    pub short_oid: String,
    pub message: String,
    pub author_name: String,
    pub author_email: String,
    /// Unix timestamp in milliseconds (safe for JS Number)
    #[specta(type = Number)]
    pub author_timestamp_ms: f64,
    pub committer_name: String,
    pub committer_email: String,
    /// Unix timestamp in milliseconds (safe for JS Number)
    #[specta(type = Number)]
    pub committer_timestamp_ms: f64,
    pub parent_oids: Vec<String>,
    pub files_changed: Vec<FileChanged>,
}

/// Text of a commit field. Git does not enforce UTF-8, and what is not UTF-8 in
/// practice is Latin-1 from an older or misconfigured client.
pub(crate) fn decode(bytes: &[u8]) -> String {
    std::str::from_utf8(bytes)
        .map(str::to_string)
        .unwrap_or_else(|_| bytes.iter().map(|&b| char::from(b)).collect())
}

/// Text of a field of `commit`, in the encoding that the commit declares.
pub(crate) fn commit_text(commit: &git2::Commit<'_>, bytes: &[u8]) -> String {
    let Some(encoding) = commit.message_encoding().ok().flatten() else {
        return decode(bytes);
    };
    // libgit2 drops the escape that a name in ISO-2022-JP starts with.
    let escaped = [b"\x1b", bytes].concat();
    let cut = !bytes.is_empty()
        && commit.raw_header_bytes().windows(escaped.len()).any(|part| part == escaped);
    to_utf8(if cut { &escaped } else { bytes }, encoding).unwrap_or_else(|| decode(bytes))
}

/// `bytes` converted by the iconv of the system, as git does. None when it does
/// not know the encoding or the bytes are something else.
#[cfg(unix)]
fn to_utf8(bytes: &[u8], encoding: &str) -> Option<String> {
    use std::ffi::{CString, c_char, c_int, c_void};
    #[cfg_attr(target_os = "macos", link(name = "iconv"))]
    unsafe extern "C" {
        fn iconv_open(to: *const c_char, from: *const c_char) -> *mut c_void;
        fn iconv(
            cd: *mut c_void,
            from: *mut *mut c_char,
            from_left: *mut usize,
            to: *mut *mut c_char,
            to_left: *mut usize,
        ) -> usize;
        fn iconv_close(cd: *mut c_void) -> c_int;
    }

    if ["utf-8", "utf8"].contains(&encoding.to_lowercase().as_str()) {
        return None;
    }
    let from = CString::new(encoding).ok()?;
    // No character of another encoding takes more than four bytes per byte.
    let mut text = vec![0u8; bytes.len() * 4 + 16];
    let (mut input, mut input_left) = (bytes.as_ptr().cast_mut().cast::<c_char>(), bytes.len());
    let (mut output, mut output_left) = (text.as_mut_ptr().cast::<c_char>(), text.len());
    // SAFETY: both strings end with a zero, iconv writes at most `output_left`
    // bytes to `text`, only reads its input, and the descriptor is closed once.
    let converted = unsafe {
        let cd = iconv_open(c"UTF-8".as_ptr(), from.as_ptr());
        if cd as isize == -1 {
            return None;
        }
        let result = iconv(cd, &mut input, &mut input_left, &mut output, &mut output_left);
        iconv_close(cd);
        result != usize::MAX && input_left == 0
    };
    text.truncate(text.len() - output_left);
    converted.then(|| String::from_utf8(text).ok()).flatten()
}

// ponytail: Windows has no iconv; MultiByteToWideChar and a table of code pages
// would do it.
#[cfg(not(unix))]
fn to_utf8(_bytes: &[u8], _encoding: &str) -> Option<String> {
    None
}

/// Calendar day (YYYY-MM-DD) of `time` where it was recorded, like
/// `git log --date=short`.
pub(crate) fn commit_day(time: git2::Time) -> String {
    let offset = chrono::FixedOffset::east_opt(time.offset_minutes() * 60);
    chrono::DateTime::from_timestamp(time.seconds(), 0)
        .zip(offset)
        .map(|(at, offset)| at.with_timezone(&offset).format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

/// Whether git looks at what `git replace` made, unless told not to.
pub(crate) fn uses_replace_refs(repo: &git2::Repository) -> bool {
    repo.config().and_then(|config| config.get_bool("core.useReplaceRefs")).unwrap_or(true)
}

/// The commit `oid`, or what `git replace` put in its place, like git shows it.
pub(crate) fn shown_commit(
    repo: &git2::Repository,
    oid: git2::Oid,
) -> Result<git2::Commit<'_>, git2::Error> {
    let mut shown = oid;
    // Git gives up on a longer chain too.
    for _ in 0..5 {
        match repo.refname_to_id(&format!("refs/replace/{shown}")) {
            Ok(replacement) if uses_replace_refs(repo) => shown = replacement,
            _ => break,
        }
    }
    repo.find_commit(shown)
}

pub(crate) fn commit_summary(commit: &git2::Commit<'_>) -> CommitSummary {
    let author = commit.author();
    CommitSummary {
        oid: commit.id().to_string(),
        short_oid: format!("{:.7}", commit.id()),
        parent_oids: commit.parent_ids().map(|id| id.to_string()).collect(),
        message_subject: commit_text(commit, commit.summary_bytes().unwrap_or_default()),
        author_name: commit_text(commit, author.name_bytes()),
        author_email: commit_text(commit, author.email_bytes()),
        timestamp_ms: (author.when().seconds() as f64) * 1000.0,
    }
}

pub(crate) fn commit_details(repo: &git2::Repository, oid: &str) -> Result<CommitDetails, GitError> {
    let commit_oid = git2::Oid::from_str(oid)
        .map_err(|e| GitError::OperationFailed(format!("Invalid OID: {}", e)))?;

    let commit = shown_commit(repo, commit_oid)?;
    download_missing_files(repo, commit_oid)?;
    let author = commit.author();
    let committer = commit.committer();

    // Get parent OIDs
    let parent_oids: Vec<String> = commit.parent_ids().map(|id| id.to_string()).collect();

    // Get files changed by diffing against first parent (or empty tree)
    let commit_tree = commit.tree()?;
    let parent_tree = if commit.parent_count() > 0 {
        Some(shown_commit(repo, commit.parent_id(0)?)?.tree()?)
    } else {
        None
    };

    let mut diff = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&commit_tree), None)?;
    diff.find_similar(None)?;

    // Use RefCell to allow interior mutability for the closures
    let files_changed: RefCell<Vec<FileChanged>> = RefCell::new(Vec::new());
    let stats_map: RefCell<HashMap<String, (i32, i32)>> = RefCell::new(HashMap::new());

    // First pass: collect file list and initialize stats
    diff.foreach(
        &mut |delta, _| {
            let path = delta
                .new_file()
                .path()
                .or_else(|| delta.old_file().path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();

            let status = match delta.status() {
                git2::Delta::Added => "added",
                git2::Delta::Deleted => "deleted",
                git2::Delta::Modified => "modified",
                git2::Delta::Renamed => "renamed",
                git2::Delta::Copied => "copied",
                _ => "modified",
            };

            // A file replaced by a link is deleted, then added: one change to git.
            // As a "type change", libgit2 would not count its lines.
            if stats_map.borrow().contains_key(&path) {
                for file in files_changed.borrow_mut().iter_mut().filter(|file| file.path == path) {
                    file.status = "modified".to_string();
                }
                return true;
            }

            files_changed.borrow_mut().push(FileChanged {
                path: path.clone(),
                status: status.to_string(),
                additions: 0,
                deletions: 0,
            });

            stats_map.borrow_mut().insert(path, (0, 0));
            true
        },
        None,
        None,
        Some(&mut |delta, _hunk, line| {
            let path = delta
                .new_file()
                .path()
                .or_else(|| delta.old_file().path())
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();

            if let Some(stats) = stats_map.borrow_mut().get_mut(&path) {
                match line.origin() {
                    '+' => stats.0 += 1,
                    '-' => stats.1 += 1,
                    _ => {}
                }
            }
            true
        }),
    )?;

    // Apply stats to files_changed
    let stats = stats_map.into_inner();
    let mut files = files_changed.into_inner();
    for file in &mut files {
        if let Some((additions, deletions)) = stats.get(&file.path) {
            file.additions = *additions;
            file.deletions = *deletions;
        }
    }

    Ok(CommitDetails {
        oid: commit_oid.to_string(),
        short_oid: format!("{:.7}", commit_oid),
        message: commit_text(&commit, commit.message_bytes()),
        author_name: commit_text(&commit, author.name_bytes()),
        author_email: commit_text(&commit, author.email_bytes()),
        author_timestamp_ms: (author.when().seconds() as f64) * 1000.0,
        committer_name: commit_text(&commit, committer.name_bytes()),
        committer_email: commit_text(&commit, committer.email_bytes()),
        committer_timestamp_ms: (committer.when().seconds() as f64) * 1000.0,
        parent_oids,
        files_changed: files,
    })
}

/// Get full details of a specific commit.
#[tauri::command]
pub async fn get_commit_details(
    oid: String,
    state: State<'_, RepositoryState>,
) -> Result<CommitDetails, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        commit_details(&repo, &oid)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{commit_file, init_repo};

    #[test]
    fn details_show_a_moved_file_as_a_rename() {
        let (_dir, repo) = init_repo();
        let old = commit_file(&repo, "old.txt", "1\n2\n3\n4\n5\n", "add");
        let mut index = repo.index().unwrap();
        let mut entry = index.get_path(std::path::Path::new("old.txt"), 0).unwrap();
        index.remove_path(std::path::Path::new("old.txt")).unwrap();
        entry.path = b"new.txt".to_vec();
        index.add(&entry).unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = repo.signature().unwrap();
        let parent = repo.find_commit(old).unwrap();
        let oid = repo.commit(Some("HEAD"), &sig, &sig, "move", &tree, &[&parent]).unwrap();

        let files = commit_details(&repo, &oid.to_string()).unwrap().files_changed;

        assert_eq!(files.len(), 1);
        assert_eq!((files[0].path.as_str(), files[0].status.as_str()), ("new.txt", "renamed"));
        assert_eq!((files[0].additions, files[0].deletions), (0, 0));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_replaced_by_a_link_is_one_change() {
        let (_dir, repo) = init_repo();
        commit_file(&repo, "f.txt", "one\ntwo\n", "file");
        let path = repo.workdir().unwrap().join("f.txt");
        std::fs::remove_file(&path).unwrap();
        std::os::unix::fs::symlink("elsewhere", &path).unwrap();
        crate::gitflow::test_support::git(&repo, &["commit", "-qam", "link"]);

        let head = repo.head().unwrap().target().unwrap().to_string();
        let files = commit_details(&repo, &head).unwrap().files_changed;

        // As `git show --numstat` counts them.
        let files: Vec<_> =
            files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.additions, f.deletions)).collect();
        assert_eq!(files, [("f.txt", "modified", 1, 2)]);
    }

    #[cfg(unix)]
    #[test]
    fn commits_in_a_declared_encoding_read_as_in_git() {
        let (_dir, repo) = init_repo();
        let tree = repo.head().unwrap().peel_to_tree().unwrap().id();
        let commits: [(&str, &[u8], &str); 4] = [
            ("Shift_JIS", b"\x93\xfa\x96\x7b", "\u{65e5}\u{672c}"),
            ("ISO-2022-JP", b"\x1b$BF|K\\\x1b(B", "\u{65e5}\u{672c}"),
            ("CP1252", b"5 \x80", "5 \u{20ac}"),
            // Unknown to iconv: as without a declaration.
            ("nonsense", b"caf\xe9", "caf\u{e9}"),
        ];
        for (encoding, text, expected) in commits {
            let mut raw = format!("tree {tree}\n").into_bytes();
            for role in ["author", "committer"] {
                raw.extend([role.as_bytes(), b" ", text, b" <a@x> 1700000000 +0100\n"].concat());
            }
            raw.extend([b"encoding ", encoding.as_bytes(), b"\n\n", text, b"\n"].concat());
            let oid = repo.odb().unwrap().write(git2::ObjectType::Commit, &raw).unwrap();
            repo.reference("refs/heads/main", oid, true, "").unwrap();

            let details = commit_details(&repo, &oid.to_string()).unwrap();
            let shown = format!("{}|{}", details.author_name, details.message.trim_end());
            assert_eq!(shown, format!("{expected}|{expected}"), "{encoding}");
            let summary = commit_summary(&repo.find_commit(oid).unwrap());
            assert_eq!(summary.message_subject, expected);
            if encoding != "nonsense" {
                let log = crate::gitflow::test_support::git(&repo, &["log", "-1", "--format=%an|%s"]);
                assert_eq!(shown, log);
            }
        }
    }

    #[test]
    fn a_partial_clone_downloads_the_files_of_the_commit_shown() {
        use crate::gitflow::test_support::{commit_file, git, init_repo};
        let (dir, repo) = init_repo();
        git(&repo, &["config", "uploadpack.allowFilter", "true"]);
        let first = commit_file(&repo, "a.txt", "one\n", "one");
        commit_file(&repo, "a.txt", "two\n", "two");
        let parent = tempfile::tempdir().unwrap();
        let path = dir.path().to_string_lossy().replace('\\', "/");
        let url = format!("file:///{}", path.trim_start_matches('/'));
        let clone = parent.path().join("clone");
        git(&repo, &["clone", "--quiet", "--filter=blob:none", &url, clone.to_str().unwrap()]);

        let clone = git2::Repository::open(clone).unwrap();
        let details = commit_details(&clone, &first.to_string()).unwrap();

        assert_eq!(details.files_changed[0].additions, 1);
    }
}
