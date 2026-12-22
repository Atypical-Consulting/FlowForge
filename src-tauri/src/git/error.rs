use serde::{Deserialize, Serialize};
use specta::Type;
use thiserror::Error;

/// Git operation errors that serialize across the IPC boundary.
///
/// These errors are sent to the frontend as typed objects,
/// allowing proper error handling in TypeScript.
#[derive(Debug, Error, Serialize, Deserialize, Type, Clone)]
#[serde(tag = "type", content = "message")]
pub enum GitError {
    #[error("Repository not found: {0}")]
    NotFound(String),

    #[error("Not a Git repository: {0}")]
    NotARepository(String),

    #[error("Repository has no commits yet")]
    EmptyRepository,

    #[error("Failed to get repository status: {0}")]
    StatusError(String),

    #[error("Git operation failed: {0}")]
    OperationFailed(String),

    #[error("Path does not exist: {0}")]
    PathNotFound(String),

    #[error("Internal error: {0}")]
    Internal(String),

    // Commit errors
    #[error("No staged changes to commit")]
    NoStagedChanges,

    #[error("Could not determine commit author: {0}")]
    SignatureError(String),

    /// The index still holds conflict entries for the listed paths
    /// (comma-separated). Committing would record conflict markers, so the
    /// commit is refused until every file is resolved and staged.
    #[error("Cannot commit with unresolved conflicts in: {0}")]
    UnresolvedConflicts(String),

    /// `amend` was requested while a merge is in progress. Amending the
    /// pre-merge HEAD would silently drop the merge, so it is refused.
    #[error("Cannot amend while a merge is in progress; complete or abort the merge first")]
    AmendDuringMerge,

    // Remote errors
    #[error("Remote not found: {0}")]
    RemoteNotFound(String),

    #[error("Authentication failed: {0}")]
    AuthenticationFailed(String),

    #[error("Push rejected: {0}")]
    PushRejected(String),

    #[error("Network error: {0}")]
    NetworkError(String),

    // Branch errors
    #[error("Branch not found: {0}")]
    BranchNotFound(String),

    #[error("Cannot delete the currently checked out branch")]
    CannotDeleteCurrentBranch,

    #[error("Branch has unmerged commits: {0}")]
    BranchNotMerged(String),

    #[error("Invalid branch name: {0}")]
    InvalidBranchName(String),

    #[error("Branch already exists: {0}")]
    BranchAlreadyExists(String),

    #[error("Cannot checkout with uncommitted changes")]
    DirtyWorkingDirectory,

    /// Switching branches would overwrite uncommitted local changes to the
    /// listed paths (comma-separated). The checkout was refused and HEAD,
    /// index and working tree are untouched.
    #[error("Local changes to {0} would be overwritten by checkout; commit or stash them first")]
    CheckoutWouldOverwrite(String),

    // Stash errors
    #[error("Stash not found at index {0}")]
    StashNotFound(u32),

    #[error("No local changes to stash")]
    NothingToStash,

    // Tag errors
    #[error("Tag already exists: {0}")]
    TagAlreadyExists(String),

    #[error("Tag not found: {0}")]
    TagNotFound(String),

    // Merge errors
    #[error("No merge in progress")]
    NoMergeInProgress,

    // Conflict errors
    #[error("File is not conflicted: {0}")]
    FileNotConflicted(String),

    // Clone errors
    #[error("Invalid URL: {0}")]
    InvalidUrl(String),

    #[error("Path already exists: {0}")]
    PathExists(String),

    #[error("Clone failed: {0}")]
    CloneFailed(String),

    #[error("Invalid path: {0}")]
    InvalidPath(String),

    // Partial staging errors
    #[error("Hunk index {0} out of range")]
    HunkIndexOutOfRange(u32),

    #[error("Line range invalid: {0}")]
    LineRangeInvalid(String),

    #[error("Cannot partially stage a binary file")]
    BinaryPartialStaging,
}

impl From<git2::Error> for GitError {
    fn from(err: git2::Error) -> Self {
        match err.code() {
            git2::ErrorCode::NotFound => GitError::NotFound(err.message().to_string()),
            _ => GitError::OperationFailed(err.message().to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_invalid_name_is_not_reported_as_a_missing_repository() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        let err = repo.find_reference("refs/tags/bad name").err().unwrap();
        assert_eq!(err.code(), git2::ErrorCode::InvalidSpec);
        let err = GitError::from(err);
        assert!(matches!(err, GitError::OperationFailed(_)), "got {err:?}");
    }
}
