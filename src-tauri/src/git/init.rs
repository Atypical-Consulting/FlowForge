//! Git repository initialization.
//!
//! Provides git init functionality with configurable default branch name.

use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::PathBuf;

use crate::git::error::GitError;

/// Result of a successful git init operation.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct InitResult {
    /// Absolute path to the initialized repository.
    pub repo_path: String,
    /// Name of the initial branch (e.g. "main").
    pub initial_branch: String,
}

/// Branch to start on: "main" unless a name was given. libgit2 would write any
/// text into HEAD, leaving a repository that git refuses to open.
fn initial_branch(requested: Option<String>) -> Result<String, GitError> {
    let name = requested.unwrap_or_default().trim().to_string();
    if name.is_empty() {
        Ok("main".to_string())
    } else if git2::Branch::name_is_valid(&name)? {
        Ok(name)
    } else {
        Err(GitError::InvalidBranchName(name))
    }
}

/// Initialize a new Git repository at the specified path.
///
/// Validates the path exists and is a directory that is not already a git repository,
/// then creates a new repository with an optional default branch name.
///
/// # Arguments
/// * `path` - Directory where the repository will be initialized
/// * `default_branch` - Optional initial branch name (defaults to "main")
#[tauri::command]
pub async fn git_init(
    path: String,
    default_branch: Option<String>,
) -> Result<InitResult, GitError> {
    let path_buf = PathBuf::from(&path);

    // Validate path exists
    if !path_buf.exists() {
        return Err(GitError::PathNotFound(path_buf.display().to_string()));
    }

    // Validate path is a directory
    if !path_buf.is_dir() {
        return Err(GitError::InvalidPath(format!(
            "Path is not a directory: {}",
            path_buf.display()
        )));
    }

    // Check if already a git repository
    if path_buf.join(".git").exists() {
        return Err(GitError::PathExists(format!(
            "Already a git repository: {}",
            path_buf.display()
        )));
    }

    let branch = initial_branch(default_branch)?;
    let branch_clone = branch.clone();

    let repo_path = tokio::task::spawn_blocking(move || {
        let mut opts = git2::RepositoryInitOptions::new();
        opts.initial_head(&branch_clone)?;

        git2::Repository::init_opts(&path_buf, &opts)
            .map_err(|e| GitError::OperationFailed(format!("Failed to initialize repository: {}", e)))?;

        Ok::<_, GitError>(path)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))??;

    Ok(InitResult {
        repo_path,
        initial_branch: branch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_branch_is_validated() {
        let branch = |name: &str| initial_branch(Some(name.to_string()));
        assert_eq!(initial_branch(None).unwrap(), "main");
        assert_eq!(branch(" ").unwrap(), "main");
        assert_eq!(branch("feat/x").unwrap(), "feat/x");
        assert!(matches!(branch("my branch"), Err(GitError::InvalidBranchName(_))));
    }
}
