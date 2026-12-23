//! Extension install/uninstall lifecycle commands.
//!
//! Provides Tauri commands for fetching extension manifests from
//! Git repositories, installing extensions to the local extensions
//! directory, and uninstalling them.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::ipc::Channel;

use super::manifest::ExtensionManifest;
use crate::git::clone::clone_into;

/// Validate an extension `id` before it is used to build a filesystem path.
///
/// The `id` originates from an untrusted `flowforge.extension.json` in an
/// arbitrary cloned Git repository, so it must never be allowed to escape the
/// extensions directory via absolute paths or `..` traversal. Only a strict
/// set of safe characters is permitted, and leading dots are rejected so the
/// id can never become `.`, `..`, or a hidden traversal segment.
fn validate_ext_id(ext_id: &str) -> Result<(), String> {
    if ext_id.is_empty() {
        return Err("Manifest 'id' field is empty".to_string());
    }
    if ext_id == "." || ext_id == ".." {
        return Err(format!("Invalid extension id '{}'", ext_id));
    }
    if ext_id.starts_with('.') {
        return Err(format!("Extension id '{}' must not start with '.'", ext_id));
    }
    if !ext_id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    {
        return Err(format!(
            "Extension id '{}' contains invalid characters (allowed: alphanumeric, '-', '_', '.')",
            ext_id
        ));
    }
    Ok(())
}

/// The text of a manifest, without the byte order mark that some editors write
/// on Windows and that JSON does not know.
pub(super) async fn read_manifest(path: &std::path::Path) -> std::io::Result<String> {
    let text = tokio::fs::read_to_string(path).await?;
    Ok(text.strip_prefix('\u{feff}').map(str::to_string).unwrap_or(text))
}

/// Where repositories are cloned while the user reviews the manifest.
fn clone_dir() -> PathBuf {
    std::env::temp_dir().join("flowforge-ext-install")
}

/// The path of a fetched clone, as sent back by the frontend. It is moved or
/// deleted recursively, so it must be one of ours.
fn fetched_clone(temp_path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(temp_path);
    // `file_name` is None for a path ending in `..`
    if path.parent() == Some(clone_dir().as_path()) && path.file_name().is_some() {
        Ok(path)
    } else {
        Err(format!("'{temp_path}' is not a fetched extension"))
    }
}

/// A folder of its own for each clone. The clock alone is not enough: on macOS
/// it is only precise to the microsecond.
fn new_clone_path() -> PathBuf {
    static CLONES: AtomicU32 = AtomicU32::new(0);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let clone = CLONES.fetch_add(1, Ordering::Relaxed);
    clone_dir().join(format!("ext-{now}-{}-{clone}", std::process::id()))
}

/// Result of fetching an extension manifest from a Git URL.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionFetchResult {
    pub manifest_json: String,
    pub temp_path: String,
}

/// Fetch an extension manifest from a Git repository URL.
///
/// Clones the repo to a temp directory, reads the manifest file,
/// and returns both the manifest JSON and the temp path for subsequent install.
#[tauri::command]
pub async fn extension_fetch_manifest(git_url: String) -> Result<ExtensionFetchResult, String> {
    let temp_base = clone_dir();
    tokio::fs::create_dir_all(&temp_base)
        .await
        .map_err(|e| format!("Failed to create temp directory: {}", e))?;

    let temp_path = new_clone_path();

    let url_clone = git_url.clone();
    let path_clone = temp_path.clone();

    // Clone the repository (blocking)
    tokio::task::spawn_blocking(move || {
        clone_into(&url_clone, &path_clone, Channel::new(|_| Ok(())), false, || false)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("Clone task failed: {}", e))??;

    let manifest_json = read_cloned_manifest(&temp_path).await;
    if manifest_json.is_err() {
        tokio::fs::remove_dir_all(&temp_path).await.ok();
    }

    Ok(ExtensionFetchResult {
        manifest_json: manifest_json?,
        temp_path: temp_path.to_string_lossy().into_owned(),
    })
}

/// Read and validate the manifest of a freshly cloned extension.
async fn read_cloned_manifest(temp_path: &std::path::Path) -> Result<String, String> {
    // Check for manifest file
    let manifest_path = temp_path.join("flowforge.extension.json");
    if !manifest_path.exists() {
        return Err("No flowforge.extension.json found in repository root".to_string());
    }

    let manifest_json = read_manifest(&manifest_path)
        .await
        .map_err(|e| format!("Failed to read manifest: {}", e))?;

    // Validate the manifest against the full ExtensionManifest schema so that
    // required fields (id, name, version, apiVersion, main) are present and
    // well-formed before we offer to install it.
    let manifest = serde_json::from_str::<ExtensionManifest>(&manifest_json)
        .map_err(|e| format!("Invalid extension manifest: {}", e))?;

    // Reject ids that could escape the extensions directory on install.
    validate_ext_id(&manifest.id)?;

    Ok(manifest_json)
}

/// Install an extension from a previously fetched temp path.
///
/// Moves the cloned repository to the extensions directory under
/// the extension's ID extracted from the manifest.
#[tauri::command]
pub async fn extension_install(
    temp_path: String,
    extensions_dir: String,
) -> Result<(), String> {
    let temp = fetched_clone(&temp_path)?;
    let manifest_path = temp.join("flowforge.extension.json");

    let manifest_str = read_manifest(&manifest_path)
        .await
        .map_err(|e| format!("Failed to read manifest: {}", e))?;

    // Validate the manifest against the full schema (not just a generic JSON
    // value) so malformed extensions cannot be installed.
    let manifest = serde_json::from_str::<ExtensionManifest>(&manifest_str)
        .map_err(|e| format!("Invalid extension manifest: {}", e))?;

    let ext_id = manifest.id.clone();

    // The id is attacker-controlled (from the cloned repo's manifest). Reject
    // anything that could escape the extensions directory before joining.
    validate_ext_id(&ext_id)?;

    let ext_dir = std::path::PathBuf::from(&extensions_dir);
    let target = ext_dir.join(&ext_id);

    // Defense-in-depth: ensure the target stays directly inside ext_dir.
    if target.parent() != Some(ext_dir.as_path()) {
        return Err(format!("Invalid extension id '{}'", ext_id));
    }

    if target.exists() {
        // Clean up temp dir
        tokio::fs::remove_dir_all(&temp).await.ok();
        return Err(format!("Extension '{}' is already installed", ext_id));
    }

    // Create extensions directory if needed
    tokio::fs::create_dir_all(&ext_dir)
        .await
        .map_err(|e| format!("Failed to create extensions directory: {}", e))?;

    // The extension lives in the user's repository, where a nested .git would
    // make git track it as an embedded repository, without its files.
    match tokio::fs::remove_dir_all(temp.join(".git")).await {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("Failed to prepare the extension: {}", e));
        }
        _ => {}
    }

    // Try rename (same filesystem) first, fall back to copy
    if tokio::fs::rename(&temp, &target).await.is_err() {
        // Cross-filesystem: copy recursively then delete temp.
        if let Err(e) = copy_dir_recursive(&temp, &target).await {
            // Best-effort cleanup of the partially-copied target so it does
            // not block reinstall or get picked up by discovery, and of the
            // leftover temp clone.
            tokio::fs::remove_dir_all(&target).await.ok();
            tokio::fs::remove_dir_all(&temp).await.ok();
            return Err(e);
        }
        tokio::fs::remove_dir_all(&temp).await.ok();
    }

    Ok(())
}

/// Uninstall an extension by removing its directory.
#[tauri::command]
pub async fn extension_uninstall(
    extension_id: String,
    extensions_dir: String,
) -> Result<(), String> {
    // The extension_id comes verbatim from a (potentially untrusted) manifest
    // id, so it must be validated before being used to build a path for a
    // recursive delete.
    validate_ext_id(&extension_id)?;

    let ext_dir = std::path::PathBuf::from(&extensions_dir);
    let target = ext_dir.join(&extension_id);

    // Defense-in-depth: the target must be a direct child of ext_dir.
    if target.parent() != Some(ext_dir.as_path()) {
        return Err(format!("Invalid extension id '{}'", extension_id));
    }

    if !target.exists() {
        return Err(format!("Extension '{}' is not installed", extension_id));
    }

    tokio::fs::remove_dir_all(&target)
        .await
        .map_err(|e| format!("Failed to remove extension directory: {}", e))?;

    Ok(())
}

/// Cancel an in-progress extension install by cleaning up the temp directory.
#[tauri::command]
pub async fn extension_cancel_install(temp_path: String) -> Result<(), String> {
    let path = fetched_clone(&temp_path)?;
    if path.exists() {
        tokio::fs::remove_dir_all(&path)
            .await
            .map_err(|e| format!("Failed to clean up temp directory: {}", e))?;
    }
    Ok(())
}

/// Recursively copy a directory and its contents, symbolic links excepted.
async fn copy_dir_recursive(
    src: &std::path::Path,
    dst: &std::path::Path,
) -> Result<(), String> {
    tokio::fs::create_dir_all(dst)
        .await
        .map_err(|e| format!("Failed to create directory: {}", e))?;

    let mut entries = tokio::fs::read_dir(src)
        .await
        .map_err(|e| format!("Failed to read directory: {}", e))?;

    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|e| format!("Failed to iterate directory: {}", e))?
    {
        let entry_path = entry.path();
        let dest_path = dst.join(entry.file_name());

        // Not followed: a link in an untrusted repository can point anywhere.
        let file_type = entry
            .file_type()
            .await
            .map_err(|e| format!("Failed to inspect file: {}", e))?;
        if file_type.is_symlink() {
            continue;
        }

        if file_type.is_dir() {
            Box::pin(copy_dir_recursive(&entry_path, &dest_path)).await?;
        } else {
            tokio::fs::copy(&entry_path, &dest_path)
                .await
                .map_err(|e| format!("Failed to copy file: {}", e))?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{commit_file, init_repo};

    #[test]
    fn accepts_valid_ids() {
        for id in ["github", "git-flow", "my_ext", "ext.2", "Abc123"] {
            assert!(validate_ext_id(id).is_ok(), "expected '{}' to be valid", id);
        }
    }

    #[test]
    fn rejects_empty_id() {
        assert!(validate_ext_id("").is_err());
    }

    #[test]
    fn rejects_dot_and_dotdot() {
        assert!(validate_ext_id(".").is_err());
        assert!(validate_ext_id("..").is_err());
    }

    #[test]
    fn rejects_leading_dot() {
        assert!(validate_ext_id(".hidden").is_err());
    }

    #[test]
    fn rejects_path_separators_and_traversal() {
        for id in [
            "../../etc/passwd",
            "..\\..\\windows",
            "foo/bar",
            "/Users/victim/.zshrc",
            "a/b",
            "x\\y",
        ] {
            assert!(
                validate_ext_id(id).is_err(),
                "expected '{}' to be rejected",
                id
            );
        }
    }

    #[test]
    fn join_with_validated_id_stays_inside_dir() {
        // A validated id always produces a target that is a direct child of
        // the extensions directory.
        let ext_dir = std::path::PathBuf::from("/tmp/extensions");
        let id = "github";
        validate_ext_id(id).unwrap();
        let target = ext_dir.join(id);
        assert_eq!(target.parent(), Some(ext_dir.as_path()));
    }

    /// A repository that can be "cloned" from its path.
    fn extension_repo(manifest: &str) -> (tempfile::TempDir, git2::Repository) {
        let (dir, repo) = init_repo();
        commit_file(&repo, "flowforge.extension.json", manifest, "feat: extension");
        (dir, repo)
    }

    fn clones_of(needle: &str) -> usize {
        std::fs::read_dir(std::env::temp_dir().join("flowforge-ext-install"))
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| {
                std::fs::read_to_string(e.path().join("flowforge.extension.json"))
                    .is_ok_and(|text| text.contains(needle))
            })
            .count()
    }

    #[tokio::test]
    async fn a_refused_manifest_leaves_no_clone_behind() {
        let marker = "refused-manifest-7f3a";
        let (dir, _repo) = extension_repo(&format!(r#"{{"id":"{marker}"}}"#));
        let url = dir.path().to_string_lossy().into_owned();
        assert!(extension_fetch_manifest(url).await.is_err());
        assert_eq!(clones_of(marker), 0);
    }

    #[tokio::test]
    async fn only_fetched_clones_can_be_cancelled_or_installed() {
        let precious = tempfile::tempdir().unwrap();
        let path = precious.path().to_string_lossy().into_owned();
        assert!(extension_cancel_install(path.clone()).await.is_err());
        assert!(extension_install(path.clone(), path).await.is_err());
        assert!(precious.path().exists());

        let climbing = clone_dir().join("..").to_string_lossy().into_owned();
        assert!(fetched_clone(&climbing).is_err());
        assert!(fetched_clone(&clone_dir().to_string_lossy()).is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn copying_does_not_follow_links_out_of_the_extension() {
        let dir = tempfile::tempdir().unwrap();
        let (src, dst) = (dir.path().join("src"), dir.path().join("dst"));
        std::fs::create_dir(&src).unwrap();
        std::fs::write(dir.path().join("secret"), "s").unwrap();
        std::fs::write(src.join("index.js"), "").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret"), src.join("file")).unwrap();
        std::os::unix::fs::symlink(&src, src.join("loop")).unwrap();

        copy_dir_recursive(&src, &dst).await.unwrap();
        let copied: Vec<_> = std::fs::read_dir(&dst)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(copied, ["index.js"]);
    }

    #[test]
    fn extensions_fetched_at_once_do_not_share_a_folder() {
        let fetch = || (0..1_000).map(|_| new_clone_path()).collect::<Vec<_>>();
        let fetches: Vec<_> = (0..8).map(|_| std::thread::spawn(fetch)).collect();
        let paths: std::collections::HashSet<_> =
            fetches.into_iter().flat_map(|fetch| fetch.join().unwrap()).collect();
        assert_eq!(paths.len(), 8_000);
    }

    #[tokio::test]
    async fn a_manifest_with_a_byte_order_mark_is_accepted() {
        let (dir, _repo) = extension_repo(
            "\u{feff}{\"id\":\"bom\",\"name\":\"Demo\",\"version\":\"1.0.0\",\"apiVersion\":\"1\",\"main\":\"index.js\"}",
        );
        let url = dir.path().to_string_lossy().into_owned();
        let fetched = extension_fetch_manifest(url).await.unwrap();
        // The window parses it too.
        serde_json::from_str::<ExtensionManifest>(&fetched.manifest_json).unwrap();
        let extensions = tempfile::tempdir().unwrap();
        let target = extensions.path().to_string_lossy().into_owned();
        extension_install(fetched.temp_path, target.clone()).await.unwrap();
        let found = crate::extensions::discovery::discover_extensions(target).await.unwrap();
        assert_eq!(found.len(), 1);
    }

    #[tokio::test]
    async fn installs_without_the_git_directory() {
        let (dir, _repo) = extension_repo(
            r#"{"id":"demo","name":"Demo","version":"1.0.0","apiVersion":"1","main":"index.js"}"#,
        );
        let url = dir.path().to_string_lossy().into_owned();
        let fetched = extension_fetch_manifest(url).await.unwrap();
        let extensions = tempfile::tempdir().unwrap();
        let target = extensions.path().to_string_lossy().into_owned();
        extension_install(fetched.temp_path, target).await.unwrap();

        let installed = extensions.path().join("demo");
        assert!(installed.join("flowforge.extension.json").exists());
        assert!(!installed.join(".git").exists());
    }
}
