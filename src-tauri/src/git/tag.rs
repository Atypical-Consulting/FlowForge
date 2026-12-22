use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use tauri::State;

use crate::git::cli::run_git;
use crate::git::error::GitError;
use crate::git::history::decode;
use crate::git::repository::{RepositoryState, patiently};

/// Information about a git tag.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    /// Tag name (e.g., "v1.0.0")
    pub name: String,
    /// OID of the tag object (for annotated) or target commit (for lightweight)
    pub oid: String,
    /// OID of the commit the tag points to
    pub target_oid: String,
    /// Tag message (None for lightweight tags)
    pub message: Option<String>,
    /// Tagger name (None for lightweight tags)
    pub tagger: Option<String>,
    /// True for annotated tags, false for lightweight
    pub is_annotated: bool,
    /// Creation timestamp in milliseconds since epoch
    #[specta(type = Number)]
    pub created_at_ms: f64,
}

fn collect_tags(repo: &git2::Repository) -> Result<Vec<TagInfo>, GitError> {
    let mut tags = Vec::new();

    // Not `tag_names`, which stops at an alias of a tag that was deleted.
    for reference in repo.references_glob("refs/tags/*")?.flatten() {
        // A tag may legally name a tree, a file or a missing commit. Such a tag
        // has nothing to show here and must not hide all the others.
        let Some(name) = reference.name().ok().and_then(|name| name.strip_prefix("refs/tags/")) else {
            continue;
        };
        let Ok(resolved) = reference.resolve() else {
            continue;
        };
        let oid = resolved
            .target()
            .ok_or_else(|| GitError::Internal(format!("Tag {} has no target", name)))?;
        let Ok(obj) = repo.find_object(oid, None) else {
            continue;
        };

        let tag_info = if let Some(tag) = obj.as_tag() {
            let Ok(target) = tag.as_object().peel_to_commit() else {
                continue;
            };
            let tagger_info = tag.tagger().map(|sig: git2::Signature| {
                format!(
                    "{} <{}>",
                    decode(sig.name_bytes()),
                    decode(sig.email_bytes())
                )
            });
            TagInfo {
                name: name.to_string(),
                oid: oid.to_string(),
                target_oid: target.id().to_string(),
                message: tag.message_bytes().map(|m| decode(m).trim().to_string()),
                tagger: tagger_info,
                is_annotated: true,
                created_at_ms: tag
                    .tagger()
                    .map(|sig| (sig.when().seconds() as f64) * 1000.0)
                    .unwrap_or_else(|| (target.time().seconds() as f64) * 1000.0),
            }
        } else {
            let Ok(commit) = obj.peel_to_commit() else {
                continue;
            };
            TagInfo {
                name: name.to_string(),
                oid: commit.id().to_string(),
                target_oid: commit.id().to_string(),
                message: None,
                tagger: None,
                is_annotated: false,
                created_at_ms: (commit.time().seconds() as f64) * 1000.0,
            }
        };
        tags.push(tag_info);
    }

    tags.sort_by(|a, b| {
        b.created_at_ms
            .partial_cmp(&a.created_at_ms)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(tags)
}

/// List all tags in the repository.
#[tauri::command]
pub async fn list_tags(state: State<'_, RepositoryState>) -> Result<Vec<TagInfo>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        collect_tags(&repo)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

fn validate_tag_name(name: &str) -> Result<(), GitError> {
    if git2::Tag::is_valid_name(name) {
        Ok(())
    } else {
        Err(GitError::OperationFailed(format!(
            "'{}' is not a valid tag name",
            name
        )))
    }
}

/// Create an annotated tag, signed when the user wants tags to be.
pub(crate) fn create_annotated_tag(
    repo: &git2::Repository,
    name: &str,
    target: &git2::Object<'_>,
    tagger: &git2::Signature<'_>,
    message: &str,
) -> Result<git2::Oid, GitError> {
    let config = repo.config()?.snapshot()?;
    let signs = ["tag.gpgSign", "tag.forceSignAnnotated"]
        .iter()
        .any(|key| config.get_bool(key).unwrap_or(false));
    if !signs {
        return Ok(patiently(|| repo.tag(name, target, tagger, message, false))?);
    }
    let target = target.id().to_string();
    run_git(repo, &["tag", "--sign", "--cleanup=verbatim", "--file=-", name, &target], &[], message.as_bytes())
        .map_err(|printed| GitError::OperationFailed(format!("Git refused the tag: {printed}")))?;
    Ok(repo.refname_to_id(&format!("refs/tags/{name}"))?)
}

/// Create a new tag.
#[tauri::command]
pub async fn create_tag(
    name: String,
    message: Option<String>,
    target_oid: Option<String>,
    state: State<'_, RepositoryState>,
) -> Result<TagInfo, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        validate_tag_name(&name)?;

        // Check if tag already exists
        let ref_name = format!("refs/tags/{}", name);
        if repo.find_reference(&ref_name).is_ok() {
            return Err(GitError::TagAlreadyExists(name.clone()));
        }

        // Get target commit
        let target_commit = if let Some(oid_str) = target_oid {
            let oid = git2::Oid::from_str(&oid_str)
                .map_err(|e| GitError::OperationFailed(format!("Invalid OID: {}", e)))?;
            repo.find_commit(oid)?
        } else {
            crate::git::branch::head_commit(&repo)?
        };

        let target_obj = target_commit.as_object();

        if let Some(msg) = &message {
            // Annotated tag
            let sig = repo.signature().map_err(|e| {
                GitError::SignatureError(format!(
                    "Could not determine tagger. Please configure git: {}",
                    e.message()
                ))
            })?;
            let tag_oid = create_annotated_tag(&repo, &name, target_obj, &sig, msg)?;
            let tagger_info = format!(
                "{} <{}>",
                sig.name().unwrap_or(""),
                sig.email().unwrap_or("")
            );
            Ok(TagInfo {
                name: name.clone(),
                oid: tag_oid.to_string(),
                target_oid: target_commit.id().to_string(),
                message: Some(msg.trim().to_string()),
                tagger: Some(tagger_info),
                is_annotated: true,
                created_at_ms: (sig.when().seconds() as f64) * 1000.0,
            })
        } else {
            // Lightweight tag
            patiently(|| repo.tag_lightweight(&name, target_obj, false))?;
            Ok(TagInfo {
                name: name.clone(),
                oid: target_commit.id().to_string(),
                target_oid: target_commit.id().to_string(),
                message: None,
                tagger: None,
                is_annotated: false,
                created_at_ms: (target_commit.time().seconds() as f64) * 1000.0,
            })
        }
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Delete a tag by name.
#[tauri::command]
pub async fn delete_tag(name: String, state: State<'_, RepositoryState>) -> Result<(), GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;

        let ref_name = format!("refs/tags/{}", name);
        let mut reference = repo
            .find_reference(&ref_name)
            .map_err(|_| GitError::TagNotFound(name.clone()))?;

        patiently(|| reference.delete())?;

        Ok(())
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::init_repo;

    #[test]
    fn a_tag_without_commit_does_not_hide_the_others() {
        let (_dir, repo) = init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        let sig = repo.signature().unwrap();
        repo.tag("tree-tag", head.tree().unwrap().as_object(), &sig, "m", false)
            .unwrap();
        repo.tag_lightweight("raw-tree", head.tree().unwrap().as_object(), false)
            .unwrap();
        repo.tag("v1", head.as_object(), &sig, "one", false).unwrap();
        repo.reference_symbolic("refs/tags/latest", "refs/tags/v2", false, "").unwrap();

        let tags = collect_tags(&repo).unwrap();

        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].name, "v1");
        assert_eq!(tags[0].target_oid, head.id().to_string());
    }

    #[test]
    fn invalid_tag_name_is_explained() {
        assert!(validate_tag_name("v1.0").is_ok());
        let err = validate_tag_name("my tag").unwrap_err();
        assert!(err.to_string().contains("not a valid tag name"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn annotated_tags_are_signed_when_configured() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        let gpg = dir.path().join(".git/fake-gpg");
        let script = "#!/bin/sh\ncat > /dev/null; echo '[GNUPG:] SIG_CREATED ' >&2; echo SIGNED\n";
        std::fs::write(&gpg, script).unwrap();
        std::fs::set_permissions(&gpg, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut config = repo.config().unwrap();
        config.set_bool("tag.gpgSign", true).unwrap();
        config.set_str("gpg.program", gpg.to_str().unwrap()).unwrap();
        let sig = repo.signature().unwrap();

        let oid = create_annotated_tag(&repo, "v1", head.as_object(), &sig, "# one").unwrap();

        let tag = repo.find_tag(oid).unwrap();
        assert_eq!(tag.target_id(), head.id());
        let message = tag.message().unwrap().unwrap();
        assert!(message.starts_with("# one") && message.contains("SIGNED"), "{message}");
    }
}
