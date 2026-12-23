//! Git global configuration access.
//!
//! Provides read/write access to the user's global git configuration
//! (user.name, user.email, init.defaultBranch).

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::git::cli::{git_available, git_command};
use crate::git::error::GitError;

/// Snapshot of relevant global git configuration values.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GitGlobalConfig {
    /// user.name from global config, or None if unset.
    pub user_name: Option<String>,
    /// user.email from global config, or None if unset.
    pub user_email: Option<String>,
    /// init.defaultBranch from global config, or None if unset.
    pub default_branch: Option<String>,
}

/// Read the user's global git configuration.
///
/// Returns None for any value that is not set. Never errors —
/// if the config file cannot be opened, all fields are None.
#[tauri::command]
pub async fn get_git_global_config() -> Result<GitGlobalConfig, GitError> {
    tokio::task::spawn_blocking(|| {
        let cfg = match git2::Config::open_default() {
            Ok(c) => c,
            Err(_) => {
                return Ok(GitGlobalConfig {
                    user_name: None,
                    user_email: None,
                    default_branch: None,
                });
            }
        };

        let user_name = cfg.get_string("user.name").ok();
        let user_email = cfg.get_string("user.email").ok();
        let default_branch = cfg.get_string("init.defaultBranch").ok();

        Ok(GitGlobalConfig {
            user_name,
            user_email,
            default_branch,
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Set a value in the user's global git configuration.
///
/// # Arguments
/// * `key` - The config key (e.g. "user.name", "user.email", "init.defaultBranch")
/// * `value` - The value to set, or an empty string to unset it
#[tauri::command]
pub async fn set_git_global_config(key: String, value: String) -> Result<(), GitError> {
    tokio::task::spawn_blocking(move || {
        let path = git2::Config::find_global()
            .or_else(|_| git2::Config::find_xdg())
            .ok()
            .or_else(|| Some(std::env::home_dir()?.join(".gitconfig")))
            .ok_or_else(|| GitError::OperationFailed("No home folder was found".to_string()))?;
        write_config(&path, &key, value.trim())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Set `key` in the file at `path`, created if missing. An empty value removes
/// the key: git would take `name =` for an identity, and refuse it.
fn write_config(path: &std::path::Path, key: &str, value: &str) -> Result<(), GitError> {
    if git_available() {
        // libgit2 gives up when the value comes from an included file, or is
        // there twice.
        let mut command = git_command();
        command.args(["config", "--file"]).arg(path);
        let output = match value {
            "" => command.args(["--unset-all", key]).output(),
            _ => command.args(["--replace-all", "--", key, value]).output(),
        };
        let output = output.map_err(|e| GitError::OperationFailed(e.to_string()))?;
        const NOTHING_TO_UNSET: i32 = 5;
        if output.status.success() || value.is_empty() && output.status.code() == Some(NOTHING_TO_UNSET) {
            return Ok(());
        }
        let printed = String::from_utf8_lossy(&output.stderr);
        return Err(GitError::OperationFailed(format!("Failed to set config {key}: {}", printed.trim())));
    }
    let failed = |e| GitError::OperationFailed(format!("Failed to set config {key}: {e}"));
    let mut config = git2::Config::open(path).map_err(failed)?;
    if value.is_empty() {
        match config.remove(key) {
            Err(e) if e.code() != git2::ErrorCode::NotFound => Err(failed(e)),
            _ => Ok(()),
        }
    } else {
        config.set_str(key, value).map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_config_is_created_and_an_emptied_value_removed() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join(".gitconfig");
        let read = |key: &str| git2::Config::open(&path).unwrap().get_string(key).ok();

        write_config(&path, "user.name", "Ada").unwrap();
        write_config(&path, "user.email", "ada@example.com").unwrap();
        assert_eq!(read("user.name").as_deref(), Some("Ada"));

        write_config(&path, "user.name", "").unwrap();
        write_config(&path, "user.name", "").unwrap();
        assert_eq!(read("user.name"), None);
        assert_eq!(read("user.email").as_deref(), Some("ada@example.com"));
    }

    #[test]
    fn a_value_from_an_included_file_or_there_twice_can_be_changed() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join(".gitconfig");
        std::fs::write(home.path().join("identity"), "[user]\n\tname = Ada\n").unwrap();
        for config in ["[include]\n\tpath = identity\n", "[user]\n\tname = A\n\tname = B\n"] {
            std::fs::write(&path, config).unwrap();
            write_config(&path, "user.name", "-Grace").unwrap();
            let read = git2::Config::open(&path).unwrap().get_string("user.name").unwrap();
            assert_eq!(read, "-Grace");
        }
    }
}
