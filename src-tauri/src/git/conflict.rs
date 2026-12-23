use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::Path;
use tauri::State;

use crate::git::cli::{git_available, run_git};
use crate::git::error::GitError;
use crate::git::repository::{IndexVersion, RepositoryState, fresh_index, patiently, write_paths};
use crate::git::staging::index_entry;

/// Content from all three sides of a merge conflict.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ConflictContent {
    /// Path of the conflicted file (relative to repo root)
    pub path: String,
    /// Content from the "ours" side (current branch / HEAD)
    pub ours: Option<String>,
    /// Content from the "theirs" side (incoming branch)
    pub theirs: Option<String>,
    /// Content from the common ancestor (base)
    pub base: Option<String>,
    /// Label for the "ours" side (e.g., "main" or "HEAD")
    pub ours_name: String,
    /// Label for the "theirs" side (e.g., "feature/xyz")
    pub theirs_name: String,
}

/// List all conflicted file paths from the git index.
///
/// Returns an empty Vec if no conflicts exist (not an error).
#[tauri::command]
pub async fn list_conflict_files(
    state: State<'_, RepositoryState>,
) -> Result<Vec<String>, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        let index = repo.index()?;

        let mut paths = Vec::new();
        for conflict in index.conflicts()?.flatten() {
            // Prefer our path, then their, then ancestor
            let path = conflict
                .our
                .as_ref()
                .or(conflict.their.as_ref())
                .or(conflict.ancestor.as_ref())
                .and_then(|entry| std::str::from_utf8(&entry.path).ok())
                .map(|s| s.to_string());

            if let Some(p) = path {
                paths.push(p);
            }
        }

        Ok(paths)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Name of the "theirs" side, whichever operation caused the conflict.
fn incoming_label(repo: &git2::Repository) -> String {
    use crate::git::repository::{merge_head_label, short_oid_in_state_file};

    merge_head_label(repo)
        .or_else(|| short_oid_in_state_file(repo, "CHERRY_PICK_HEAD"))
        .or_else(|| {
            let reverted = short_oid_in_state_file(repo, "REVERT_HEAD")?;
            Some(format!("parent of {reverted}"))
        })
        .or_else(|| short_oid_in_state_file(repo, "REBASE_HEAD"))
        .unwrap_or_else(|| "Incoming changes".to_string())
}

/// Bytes of one side of a conflict. For a submodule, the line `git diff` shows.
fn side_content(repo: &git2::Repository, side: &git2::IndexEntry) -> Result<Vec<u8>, GitError> {
    if side.mode == 0o160000 {
        return Ok(format!("Subproject commit {}\n", side.id).into_bytes());
    }
    Ok(repo.find_blob(side.id)?.content().to_vec())
}

/// Read ours/theirs/base content for a specific conflicted file from index stages.
///
/// Uses git2 index stages (1=ancestor, 2=ours, 3=theirs) to read clean content
/// without conflict markers. Returns NotFound if the file is not in the conflict list.
#[tauri::command]
pub async fn get_conflict_content(
    path: String,
    state: State<'_, RepositoryState>,
) -> Result<ConflictContent, GitError> {
    let repo_path = state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

    tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        let index = repo.index()?;

        // Get conflict entry for this specific path
        let conflict = index
            .conflict_get(Path::new(&path))
            .map_err(|_| GitError::FileNotConflicted(path.clone()))?;

        // Read blob content for each side that exists
        let read_blob = |entry: &Option<git2::IndexEntry>| -> Option<String> {
            let content = side_content(&repo, entry.as_ref()?).ok()?;
            Some(String::from_utf8_lossy(&content).to_string())
        };

        let ours = read_blob(&conflict.our);
        let theirs = read_blob(&conflict.their);
        let base = read_blob(&conflict.ancestor);

        // Determine branch names
        let ours_name = repo
            .head()
            .ok()
            .and_then(|h| h.shorthand().ok().map(|s| s.to_string()))
            .unwrap_or_else(|| "HEAD".to_string());

        let theirs_name = incoming_label(&repo);

        // Verify at least one side has content
        if ours.is_none() && theirs.is_none() && base.is_none() {
            return Err(GitError::FileNotConflicted(path));
        }

        Ok(ConflictContent {
            path,
            ours,
            theirs,
            base,
            ours_name,
            theirs_name,
        })
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// One side of a conflict.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum ConflictSide {
    Ours,
    Theirs,
}

/// Stage one side exactly as committed, or the deletion when that side has no
/// file. Unlike [`resolve_in_repo`] this never goes through text.
fn take_side(repo: &git2::Repository, path: &str, side: ConflictSide) -> Result<(), GitError> {
    let (mut index, version) = fresh_index(repo)?;
    let conflict = index
        .conflict_get(Path::new(path))
        .map_err(|_| GitError::FileNotConflicted(path.to_string()))?;
    let entry = match side {
        ConflictSide::Ours => conflict.our,
        ConflictSide::Theirs => conflict.their,
    };
    match entry {
        Some(entry) => {
            index.remove_path(Path::new(path))?; // the conflict entries
            index.add(&index_entry(path, entry.id, entry.mode))?;
            write_resolved(repo, index, version, path)
        }
        None => delete_conflicted(repo, index, version, path),
    }
}

/// Let git write the resolved file: it handles links, the exec bit, line endings
/// and filters.
fn write_resolved(
    repo: &git2::Repository,
    mut index: git2::Index,
    version: IndexVersion,
    path: &str,
) -> Result<(), GitError> {
    write_paths(&mut index, version, &[path])?;
    if git_available() {
        return run_git(repo, &["checkout-index", "--force", "--index", "--", path], &[], &[])
            .map(drop)
            .map_err(GitError::OperationFailed);
    }
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.force().disable_pathspec_match(true).path(path)?;
    repo.checkout_index(Some(&mut index), Some(&mut checkout))?;
    patiently(|| index.write())?;
    Ok(())
}

fn delete_conflicted(
    repo: &git2::Repository,
    mut index: git2::Index,
    version: IndexVersion,
    path: &str,
) -> Result<(), GitError> {
    let on_disk = repo.workdir().unwrap_or(repo.path()).join(path);
    match std::fs::remove_file(&on_disk) {
        // A submodule's directory stays, as with git.
        Err(_) if on_disk.is_dir() => {}
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(GitError::OperationFailed(format!(
                "Failed to remove {path}: {e}"
            )));
        }
        _ => {}
    }
    index.remove_path(Path::new(path))?;
    write_paths(&mut index, version, &[path])?;
    Ok(())
}

fn resolve_in_repo(repo: &git2::Repository, path: &str, content: &str) -> Result<(), GitError> {
    // The index is what tells whether there is a conflict, whichever command
    // caused it: merge, any kind of rebase, cherry-pick, revert, stash pop...
    let (mut index, version) = fresh_index(repo)?;
    let conflict = index
        .conflict_get(Path::new(path))
        .map_err(|_| GitError::FileNotConflicted(path.to_string()))?;

    // Taking the side that deleted the file arrives as empty content.
    if content.is_empty()
        && let (Some(kept), None) | (None, Some(kept)) = (&conflict.our, &conflict.their)
        && !side_content(repo, kept)?.is_empty()
    {
        return delete_conflicted(repo, index, version, path);
    }

    // The editor got a lossy UTF-8 view of each side. When one was picked as it
    // is, stage that side's own blob rather than the text shown on screen.
    let mut picked = None;
    let mut mode = None;
    let mut is_text = true;
    for side in [&conflict.our, &conflict.their].into_iter().flatten() {
        let bytes = side_content(repo, side)?;
        is_text &= side.mode != 0o160000 && std::str::from_utf8(&bytes).is_ok();
        if picked.is_none() && String::from_utf8_lossy(&bytes) == content {
            picked = Some(side);
        }
        mode = mode.or(Some(side.mode));
    }
    if picked.is_none() && !is_text {
        return Err(GitError::OperationFailed(format!(
            "{path} is not a UTF-8 text file: pick one of the two versions as it is"
        )));
    }
    index.remove_path(Path::new(path))?; // the conflict entries
    if let Some(side) = picked {
        index.add(&index_entry(path, side.id, side.mode))?;
    } else {
        let entry = index_entry(path, git2::Oid::ZERO_SHA1, mode.unwrap_or(0o100644));
        index.add_frombuffer(&entry, content.as_bytes())?;
    }
    write_resolved(repo, index, version, path)
}

/// Resolve a conflict with one side as it is, whatever it contains: binary
/// data, text in another encoding, or the deletion of the file.
#[tauri::command]
pub async fn resolve_conflict_with_side(
    path: String,
    side: ConflictSide,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| take_side(repo, &path, side))
        .await
}

/// Write resolved content to a conflicted file, stage it, and clear the conflict.
///
/// Writes the resolved content to the working directory file, then stages it
/// via `index.add_path()` which automatically clears the conflict entry.
#[tauri::command]
pub async fn resolve_conflict_file(
    path: String,
    content: String,
    state: State<'_, RepositoryState>,
) -> Result<(), GitError> {
    state
        .with_index(move |repo| resolve_in_repo(repo, &path, &content))
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{
        checkout, commit_file, commit_filter, create_and_checkout, git, init_repo, read_file,
        write_file,
    };

    #[test]
    fn a_conflict_left_by_stash_pop_can_be_resolved() {
        let (_dir, mut repo) = init_repo();
        commit_file(&repo, "a.txt", "base\n", "base");
        write_file(&repo, "a.txt", "stashed\n");
        let sig = repo.signature().unwrap();
        repo.stash_save(&sig, "wip", None).unwrap();
        commit_file(&repo, "a.txt", "ours\n", "ours");
        repo.stash_apply(0, None).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Clean);

        resolve_in_repo(&repo, "a.txt", "resolved\n").unwrap();
        assert!(!repo.index().unwrap().has_conflicts());
        assert_eq!(read_file(&repo, "a.txt"), "resolved\n");
        let err = resolve_in_repo(&repo, "a.txt", "again\n").unwrap_err();
        assert!(matches!(err, GitError::FileNotConflicted(_)), "got {err:?}");
    }

    /// A path with its content on our side and on theirs; `None` deletes it.
    #[cfg(unix)]
    type Sides<'a> = (&'a str, Option<&'a [u8]>, Option<&'a [u8]>);

    /// `main` and `topic` both changed every file of `files`:
    /// `(name, ours, theirs)`, with `None` for a deletion.
    #[cfg(unix)]
    fn conflicting(
        files: &[Sides],
        link: bool,
    ) -> (tempfile::TempDir, git2::Repository) {
        let (dir, repo) = init_repo();
        let commit = |side: usize| {
            let mut index = repo.index().unwrap();
            for (name, ours, theirs) in files {
                let file = dir.path().join(name);
                let _ = std::fs::remove_file(&file);
                match [Some(&b"base\n"[..]), *ours, *theirs][side] {
                    None => index.remove_path(Path::new(name)).unwrap(),
                    Some(content) if link => {
                        let target = std::str::from_utf8(content).unwrap().trim();
                        std::os::unix::fs::symlink(target, &file).unwrap();
                        index.add_path(Path::new(name)).unwrap();
                    }
                    Some(content) => {
                        std::fs::write(&file, content).unwrap();
                        index.add_path(Path::new(name)).unwrap();
                    }
                }
            }
            index.write().unwrap();
            commit_file(&repo, &format!("side{side}"), "x", "side");
        };
        commit(0);
        create_and_checkout(&repo, "topic");
        commit(2);
        checkout(&repo, "main");
        commit(1);
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();
        (dir, repo)
    }

    #[cfg(unix)]
    #[test]
    fn picking_a_side_of_a_binary_conflict_keeps_its_bytes() {
        let ours = Some(&b"\0\x01\xffours"[..]);
        let theirs = &b"\0\x02\xfetheirs"[..];
        let (dir, repo) = conflicting(&[("a.bin", ours, Some(theirs)), ("b.bin", ours, Some(theirs))], false);
        std::fs::write(dir.path().join("b.bin"), "in progress").unwrap();
        let shown = String::from_utf8_lossy(theirs).to_string();

        resolve_in_repo(&repo, "a.bin", &format!("{shown} edited")).unwrap_err();
        resolve_in_repo(&repo, "a.bin", &shown).unwrap();

        assert_eq!(std::fs::read(dir.path().join("a.bin")).unwrap(), theirs);
        let index = repo.index().unwrap();
        let staged = index.get_path(Path::new("a.bin"), 0).unwrap();
        assert_eq!(repo.find_blob(staged.id).unwrap().content(), theirs);
        // The other conflict is left alone.
        assert_eq!(read_file(&repo, "b.bin"), "in progress");
        assert!(index.conflict_get(Path::new("a.bin")).is_err());
        assert!(index.conflict_get(Path::new("b.bin")).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn resolving_a_symlink_conflict_changes_the_link_not_its_target() {
        let (dir, repo) = conflicting(&[("link", Some(b"ours"), Some(b"theirs"))], true);
        std::fs::write(dir.path().join("ours"), "a real file").unwrap();

        resolve_in_repo(&repo, "link", "theirs").unwrap();
        assert_eq!(
            std::fs::read_link(dir.path().join("link")).unwrap(),
            Path::new("theirs")
        );
        assert_eq!(read_file(&repo, "ours"), "a real file");
    }

    #[cfg(unix)]
    #[test]
    fn picking_the_deletion_deletes_the_file() {
        let (dir, repo) = conflicting(
            &[("a", None, Some(b"theirs\n")), ("b", Some(b"ours\n"), None)],
            false,
        );
        for name in ["a", "b"] {
            resolve_in_repo(&repo, name, "").unwrap();
            assert!(!dir.path().join(name).exists());
        }
        let index = repo.index().unwrap();
        assert!(!index.has_conflicts());
        assert!(index.get_path(Path::new("a"), 0).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn a_whole_side_can_be_taken_whatever_it_is() {
        let ours = Some(&b"\0\x01\xffours"[..]);
        let theirs = Some(&b"\0\x02\xfetheirs"[..]);
        let (dir, repo) = conflicting(
            &[("a", ours, theirs), ("b", ours, theirs), ("c", None, theirs), ("d", ours, None)],
            false,
        );
        // Both sides removed `e`, as when each renames it differently.
        let mut index = repo.index().unwrap();
        let ancestor = index.conflict_get(Path::new("a")).unwrap().ancestor.unwrap();
        index
            .add(&git2::IndexEntry { path: b"e".to_vec(), flags: 1 << 12, ..ancestor })
            .unwrap();
        index.write().unwrap();

        use ConflictSide::*;
        for (name, side, expected) in [
            ("a", Ours, ours),
            ("b", Theirs, theirs),
            ("c", Ours, None),
            ("d", Ours, ours),
            ("e", Theirs, None),
        ] {
            take_side(&repo, name, side).unwrap();
            assert_eq!(std::fs::read(dir.path().join(name)).ok().as_deref(), expected, "{name}");
            let staged = repo.index().unwrap().get_path(Path::new(name), 0);
            let staged = staged.map(|e| repo.find_blob(e.id).unwrap().content().to_vec());
            assert_eq!(staged.as_deref(), expected, "{name}");
        }
        assert!(!repo.index().unwrap().has_conflicts());
        take_side(&repo, "a", Ours).unwrap_err();
    }

    #[test]
    fn the_incoming_side_is_named_after_the_operation() {
        let (_dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        let picked = commit_file(&repo, "a.txt", "one\n", "one");
        checkout(&repo, "main");
        assert_eq!(incoming_label(&repo), "Incoming changes");
        repo.cherrypick(&repo.find_commit(picked).unwrap(), None).unwrap();
        assert_eq!(incoming_label(&repo), format!("{picked:.7}"));
        let head = repo.head().unwrap().peel(git2::ObjectType::Commit).unwrap();
        repo.reset(&head, git2::ResetType::Hard, None).unwrap();
        checkout(&repo, "topic");
        repo.revert(&repo.find_commit(picked).unwrap(), None).unwrap();
        assert_eq!(incoming_label(&repo), format!("parent of {picked:.7}"));
    }

    #[test]
    fn a_resolved_file_goes_through_the_filters_of_the_repository() {
        let (_dir, repo) = init_repo();
        commit_filter(&repo);
        commit_file(&repo, "a.up", "base\n", "base");
        create_and_checkout(&repo, "topic");
        commit_file(&repo, "a.up", "topic\n", "topic");
        checkout(&repo, "main");
        commit_file(&repo, "a.up", "main\n", "main");
        crate::git::merge::merge_branch_in_repo(&repo, "topic").unwrap();

        take_side(&repo, "a.up", ConflictSide::Theirs).unwrap();

        assert_eq!(read_file(&repo, "a.up"), "TOPIC\n");
        assert_eq!(git(&repo, &["status", "--short"]), "M  a.up");
    }

    #[test]
    fn a_conflict_between_two_commits_of_a_submodule_can_be_resolved() {
        let (dir, repo) = init_repo();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        let commits = ["base", "ours", "theirs"]
            .map(|name| commit_file(&repo, "log.txt", name, name));
        let mut index = repo.index().unwrap();
        for (stage, id) in (1..).zip(commits) {
            let mut entry = index_entry("sub", id, 0o160000);
            entry.flags = stage << 12;
            index.add(&entry).unwrap();
        }
        index.write().unwrap();
        let sides = |index: git2::Index| index.conflict_get(Path::new("sub")).unwrap();
        let theirs = sides(repo.index().unwrap()).their.unwrap();
        let shown = String::from_utf8(side_content(&repo, &theirs).unwrap()).unwrap();
        assert_eq!(shown, format!("Subproject commit {}\n", commits[2]));

        assert!(resolve_in_repo(&repo, "sub", "something else\n").is_err());
        resolve_in_repo(&repo, "sub", &shown).unwrap();

        let staged = repo.index().unwrap().get_path(Path::new("sub"), 0).unwrap();
        assert_eq!((staged.id, staged.mode), (commits[2], 0o160000));
    }
}
