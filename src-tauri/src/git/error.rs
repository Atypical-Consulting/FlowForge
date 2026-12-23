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
            _ => GitError::OperationFailed(explain(err.message())),
        }
    }
}

/// libgit2 opens reftable and SHA-256 repositories, but this app reads and writes
/// files of `.git` itself (operations in progress, refs to watch), which it gets
/// wrong there: an author or the work put aside by a merge would be lost.
pub(crate) fn refuse_untested_formats() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    // SAFETY: called before anything opens a repository.
    ONCE.call_once(|| unsafe {
        git2::opts::set_extensions(&["!refstorage", "!objectformat"]).expect("plain names");
    });
}

/// What to do about the repository formats that this app cannot handle, where
/// libgit2 just names what it does not know.
pub(crate) fn explain(message: &str) -> String {
    if let Some((folder, _)) = message.split_once("' is not owned by current user") {
        let folder = folder.trim_start_matches("repository path '");
        let folder = folder.strip_suffix("/.git").unwrap_or(folder);
        return format!(
            "The folder {folder} belongs to another user, whose settings Git would run. If you \
             trust it, run `git config --global --add safe.directory '{folder}'` to open it."
        );
    }
    let (what, instead) = if message.contains("extension: 'sdir'") {
        ("a sparse index", "Run `git sparse-checkout reapply --no-sparse-index` in it to open it.")
    } else if message.contains("extension: 'link'") {
        (
            "a split index",
            "Run `git config core.splitIndex false` and `git update-index --no-split-index` in it \
             to open it.",
        )
    } else if message.contains("extensions.refstorage") {
        (
            "the reftable format",
            "Run `git refs migrate --ref-format=files` in it to open it.",
        )
    } else if message.contains("extensions.objectformat") {
        ("SHA-256 object names", "FlowForge can only open SHA-1 repositories.")
    } else if message.contains("not allowed against bare repositories") {
        return "This is a bare repository, without files to work on. Open a clone or a worktree \
                of it instead."
            .to_string();
    } else {
        return message.to_string();
    };
    format!("This repository uses {what}, which FlowForge cannot read. {instead}")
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

    /// Only root could make the real thing here.
    #[test]
    fn a_repository_of_another_user_is_explained() {
        for path in ["/srv/x", "/srv/x/.git"] {
            let explained = explain(&format!("repository path '{path}' is not owned by current user"));
            assert!(explained.contains("--add safe.directory '/srv/x'`"), "{explained}");
        }
    }

    #[test]
    fn unsupported_repositories_are_explained() {
        use crate::gitflow::test_support::{git, init_repo};
        refuse_untested_formats();
        let bare = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init_bare(bare.path()).unwrap();
        let message = |err| GitError::from(err).to_string();
        assert!(message(repo.statuses(None).err().unwrap()).contains("bare repository"));

        let (dir, repo) = init_repo();
        crate::gitflow::test_support::commit_file(&repo, "a", "a\n", "a");
        git(&repo, &["update-index", "--split-index"]);
        let err = git2::Repository::open(dir.path()).unwrap().index().err().unwrap();
        assert!(message(err).contains("--no-split-index"));

        repo.config().unwrap().set_i32("core.repositoryformatversion", 1).unwrap();
        repo.config().unwrap().set_str("extensions.refstorage", "reftable").unwrap();
        let err = git2::Repository::open(dir.path()).err().unwrap();
        assert!(message(err).contains("refs migrate"));

        repo.config().unwrap().remove("extensions.refstorage").unwrap();
        repo.config().unwrap().set_str("extensions.objectformat", "sha256").unwrap();
        let err = git2::Repository::open(dir.path()).err().unwrap();
        assert!(message(err).contains("SHA-256"));
    }
}
