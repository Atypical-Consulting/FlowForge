use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use tauri::State;

use super::error::GitError;
use super::repository::RepositoryState;

/// A single entry in a repository directory listing.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[specta(type = Number)]
    pub size: u64,
}

/// File content read from the repository at HEAD.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoFileContent {
    pub content: String,
    pub is_binary: bool,
    #[specta(type = Number)]
    pub size: u64,
}

fn list_files(repo: &git2::Repository, path: &str) -> Result<Vec<RepoFileEntry>, GitError> {
    let mut known_names = std::collections::HashSet::new();
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    // 1. Collect entries from HEAD tree (if it exists)
    if let Ok(head) = repo.head()
        && let Ok(root_tree) = head.peel_to_tree() {
            let target_tree_opt = if path.is_empty() {
                Some(root_tree)
            } else {
                root_tree
                    .get_path(std::path::Path::new(path))
                    .ok()
                    .and_then(|e| e.to_object(repo).ok())
                    .and_then(|o| o.into_tree().ok())
            };

            if let Some(target_tree) = target_tree_opt {
                for entry in target_tree.iter() {
                    let name = entry.name().unwrap_or("").to_string();
                    if name.is_empty() { continue; }
                    let entry_path = if path.is_empty() {
                        name.clone()
                    } else {
                        format!("{}/{}", path, name)
                    };

                    known_names.insert(name.clone());

                    match entry.kind() {
                        // A submodule (a commit entry) is browsed like a folder.
                        Some(git2::ObjectType::Tree | git2::ObjectType::Commit) => {
                            dirs.push(RepoFileEntry {
                                name,
                                path: entry_path,
                                is_dir: true,
                                size: 0,
                            });
                        }
                        Some(git2::ObjectType::Blob) => {
                            let size = entry
                                .to_object(repo)
                                .ok()
                                .and_then(|o| o.as_blob().map(|b| b.size() as u64))
                                .unwrap_or(0);

                            files.push(RepoFileEntry {
                                name,
                                path: entry_path,
                                is_dir: false,
                                size,
                            });
                        }
                        _ => {}
                    }
                }
            }
        }

    // 2. Merge in working-directory entries not already in the tree
    if let Some(workdir) = repo.workdir() {
        // The directory may exist in HEAD only, but it must not lie outside.
        let dir_to_scan = match safe_join(workdir, path) {
            Ok(dir) => Some(dir),
            Err(GitError::PathNotFound(_)) => None,
            Err(e) => return Err(e),
        };

        if let Some(dir_to_scan) = dir_to_scan
            && let Ok(read_dir) = std::fs::read_dir(&dir_to_scan) {
                for dir_entry in read_dir.flatten() {
                    let name = dir_entry.file_name().to_string_lossy().into_owned();
                    if name == ".git" || known_names.contains(&name) {
                        continue;
                    }
                    let entry_path = if path.is_empty() {
                        name.clone()
                    } else {
                        format!("{}/{}", path, name)
                    };
                    let is_dir = dir_entry.file_type().is_ok_and(|t| t.is_dir());
                    let size = if is_dir {
                        0
                    } else {
                        dir_entry.metadata().map_or(0, |m| m.len())
                    };

                    if is_dir {
                        dirs.push(RepoFileEntry { name, path: entry_path, is_dir: true, size: 0 });
                    } else {
                        files.push(RepoFileEntry { name, path: entry_path, is_dir: false, size });
                    }
                }
            }
    }

    // Sort: dirs first alphabetically, then files alphabetically
    dirs.sort_by_key(|a| a.name.to_lowercase());
    files.sort_by_key(|a| a.name.to_lowercase());
    dirs.append(&mut files);

    Ok(dirs)
}

/// List files and directories at a given path within the repository.
///
/// Merges entries from the HEAD tree and the working directory so that
/// uncommitted/untracked files are also visible in the browser.
/// Pass an empty string for `path` to list the root directory.
/// Returns directories first, then files, both sorted alphabetically.
#[tauri::command]
pub async fn list_repo_files(
    path: String,
    state: State<'_, RepositoryState>,
) -> Result<Vec<RepoFileEntry>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        list_files(&repo, &path)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Read file content from the repository at HEAD, with working-directory fallback.
///
/// First tries the git HEAD tree. If the file is not found there (e.g. uncommitted),
/// falls back to reading from the working directory on disk.
/// Binary files are returned as base64-encoded content.
/// Text files are returned as UTF-8 strings.
#[tauri::command]
pub async fn read_repo_file(
    file_path: String,
    state: State<'_, RepositoryState>,
) -> Result<RepoFileContent, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        // Try reading from HEAD tree first
        if let Ok(result) = read_from_head(&repo, &file_path) {
            return Ok(result);
        }

        // Fallback: read from working directory on disk
        read_from_workdir(&repo, &file_path)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Read a file from the HEAD tree.
fn read_from_head(repo: &git2::Repository, file_path: &str) -> Result<RepoFileContent, GitError> {
    let tree = match repo.head() {
        Ok(head) => head.peel_to_tree().map_err(GitError::from)?,
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => {
            return Err(GitError::EmptyRepository);
        }
        Err(e) => return Err(GitError::from(e)),
    };

    let entry = tree
        .get_path(std::path::Path::new(file_path))
        .map_err(|_| GitError::PathNotFound(file_path.to_string()))?;

    let obj = entry
        .to_object(repo)
        .map_err(|e| GitError::OperationFailed(format!("Failed to resolve file: {}", e)))?;

    let blob = obj
        .as_blob()
        .ok_or_else(|| GitError::OperationFailed(format!("Path is not a file: {}", file_path)))?;

    blob_to_content(blob)
}

/// Safely join a user-supplied relative path to a trusted root directory.
///
/// Rejects absolute paths and any path containing a `..` (parent-dir) component,
/// then canonicalizes the result and verifies it stays inside the root. This
/// prevents path-traversal escapes (e.g. `../../../../etc/passwd` or `/etc/passwd`)
/// across the IPC boundary.
fn safe_join(root: &std::path::Path, rel: &str) -> Result<std::path::PathBuf, GitError> {
    let rel_path = std::path::Path::new(rel);
    if rel_path.is_absolute()
        || rel_path
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(GitError::InvalidPath(rel.to_string()));
    }

    let full = root.join(rel_path);
    let canon = full
        .canonicalize()
        .map_err(|_| GitError::PathNotFound(rel.to_string()))?;
    let root_canon = root
        .canonicalize()
        .map_err(|e| GitError::Internal(e.to_string()))?;
    if !canon.starts_with(&root_canon) {
        return Err(GitError::InvalidPath(rel.to_string()));
    }

    Ok(canon)
}

/// Read a file from the working directory on disk.
pub(crate) fn read_from_workdir(repo: &git2::Repository, file_path: &str) -> Result<RepoFileContent, GitError> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| GitError::OperationFailed("Bare repository has no working directory".to_string()))?;

    // A link is shown as git stores it, its target path: the target may be a
    // folder, or lie outside the repository.
    let parent = std::path::Path::new(file_path).parent().and_then(|p| p.to_str());
    safe_join(workdir, parent.unwrap_or(file_path))?;
    let data = match std::fs::read_link(workdir.join(file_path)) {
        Ok(target) => target.to_string_lossy().into_owned().into_bytes(),
        Err(_) => {
            let file = safe_join(workdir, file_path)?;
            // Reading a pipe waits for somebody to write to it.
            if !file.is_file() {
                return Err(GitError::OperationFailed(format!("{file_path} is not a file")));
            }
            std::fs::read(file).map_err(|_| GitError::PathNotFound(file_path.to_string()))?
        }
    };

    let size = data.len() as u64;

    // Binary detection: check first 8000 bytes for null byte
    let check_len = data.len().min(8000);
    let is_binary = data[..check_len].contains(&0);

    let content = if is_binary {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(&data)
    } else {
        String::from_utf8_lossy(&data).into_owned()
    };

    Ok(RepoFileContent {
        content,
        is_binary,
        size,
    })
}

/// Convert a git blob to RepoFileContent.
fn blob_to_content(blob: &git2::Blob<'_>) -> Result<RepoFileContent, GitError> {
    let size = blob.size() as u64;
    let data = blob.content();

    // Binary detection: check first 8000 bytes for null byte
    let check_len = data.len().min(8000);
    let is_binary = data[..check_len].contains(&0);

    let content = if is_binary {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(data)
    } else {
        String::from_utf8_lossy(data).into_owned()
    };

    Ok(RepoFileContent {
        content,
        is_binary,
        size,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn safe_join_reads_file_inside_root() {
        let dir = tempfile::TempDir::new().unwrap();
        fs::write(dir.path().join("hello.txt"), "hi").unwrap();

        let joined = safe_join(dir.path(), "hello.txt").unwrap();
        assert!(joined.ends_with("hello.txt"));
        assert_eq!(fs::read_to_string(&joined).unwrap(), "hi");
    }

    #[test]
    fn safe_join_rejects_parent_dir_traversal() {
        let dir = tempfile::TempDir::new().unwrap();
        let err = safe_join(dir.path(), "../../etc/passwd").unwrap_err();
        assert!(matches!(err, GitError::InvalidPath(_)));
    }

    #[test]
    fn safe_join_rejects_absolute_path() {
        let dir = tempfile::TempDir::new().unwrap();
        let abs = if cfg!(windows) {
            "C:\\Windows\\System32\\drivers\\etc\\hosts"
        } else {
            "/etc/passwd"
        };
        let err = safe_join(dir.path(), abs).unwrap_err();
        assert!(matches!(err, GitError::InvalidPath(_)));
    }

    #[test]
    fn safe_join_missing_file_is_path_not_found() {
        let dir = tempfile::TempDir::new().unwrap();
        let err = safe_join(dir.path(), "does_not_exist.txt").unwrap_err();
        assert!(matches!(err, GitError::PathNotFound(_)));
    }

    #[test]
    fn listing_cannot_leave_the_repository() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        fs::write(dir.path().join("a.txt"), "a").unwrap();
        let outside = tempfile::TempDir::new().unwrap();
        fs::write(outside.path().join("secret.txt"), "s").unwrap();

        assert_eq!(list_files(&repo, "").unwrap().len(), 1);
        for path in ["..", outside.path().to_str().unwrap()] {
            let err = list_files(&repo, path).unwrap_err();
            assert!(matches!(err, GitError::InvalidPath(_)), "{path}: {err:?}");
        }
    }

    #[test]
    fn untracked_dotfiles_are_listed() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        fs::write(dir.path().join(".env"), "A=1").unwrap();
        fs::create_dir(dir.path().join(".github")).unwrap();

        let names: Vec<_> = list_files(&repo, "").unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, [".github", ".env"]);
    }

    #[cfg(unix)]
    #[test]
    fn an_untracked_link_shows_its_target() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let outside = tempfile::TempDir::new().unwrap();
        fs::write(outside.path().join("secret"), "s").unwrap();
        fs::create_dir(dir.path().join("folder")).unwrap();
        for (link, target) in [("a", "folder"), ("b", outside.path().to_str().unwrap())] {
            std::os::unix::fs::symlink(target, dir.path().join(link)).unwrap();
            assert_eq!(read_from_workdir(&repo, link).unwrap().content, target);
        }
        read_from_workdir(&repo, "b/secret").unwrap_err();
    }

    #[test]
    fn submodule_is_listed_as_a_folder() {
        let (dir, repo) = crate::gitflow::test_support::init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        let mut builder = repo.treebuilder(None).unwrap();
        builder.insert("lib", head.id(), 0o160000).unwrap();
        let tree = repo.find_tree(builder.write().unwrap()).unwrap();
        let sig = repo.signature().unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "sub", &tree, &[&head]).unwrap();
        fs::create_dir(dir.path().join("lib")).unwrap();
        fs::write(dir.path().join("lib/x.txt"), "x").unwrap();

        let root = list_files(&repo, "").unwrap();
        assert_eq!((root[0].name.as_str(), root[0].is_dir), ("lib", true));
        assert_eq!(list_files(&repo, "lib").unwrap()[0].path, "lib/x.txt");
    }
}
