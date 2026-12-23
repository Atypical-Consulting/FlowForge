//! What a checkout downloads on its own: Git LFS files, and any file in a partial
//! clone. By then git has begun to replace files and nobody can be asked for a
//! password, so it is done before.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use tauri::Emitter;

use crate::git::branch::changed_paths;
use crate::git::cli::{git_available, is_partial_clone, run_git};
use crate::git::error::GitError;
use crate::git::remote::{ProgressSink, SyncProgress, sync_with_git};
use crate::git::transport;

/// Tree of a commit without files, which git knows without storing it.
pub(crate) const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// Shows the questions of the commands that have no channel of their own.
static ASK: OnceLock<ProgressSink> = OnceLock::new();

/// Have those questions sent to the window, as the event "server-question", and
/// that what was asking has ended.
pub(crate) fn ask_in<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    let _ = ASK.set(Arc::new(move |event| {
        if matches!(event, SyncProgress::Question { .. } | SyncProgress::Finished { .. }) {
            let _ = app.emit("server-question", event);
        }
    }));
}

/// Have the files at hand that are written to go `from` a tree, or from nothing,
/// `to` a commit. Fails when some are missing and cannot be downloaded.
pub(crate) fn download_files(
    repo: &git2::Repository,
    from: Option<git2::Oid>,
    to: git2::Oid,
    remote: Option<&str>,
    ask: Option<ProgressSink>,
) -> Result<(), GitError> {
    if !git_available() {
        return Ok(());
    }
    let Some(ask) = ask else {
        let ask = ASK.get().cloned().unwrap_or_else(|| Arc::new(|_| {}));
        let done = download_files(repo, from, to, remote, Some(ask.clone()));
        ask(SyncProgress::Finished { operation: "download".to_string() });
        return done;
    };
    let config = repo.config()?.snapshot()?;
    // Which files are written is for git to say, and they can be few of many.
    let sparse = config.get_bool("core.sparseCheckout").unwrap_or(false);
    let failed = |error: GitError| match error {
        e @ GitError::AuthenticationFailed(_) => e,
        e => GitError::OperationFailed(format!(
            "Some of the files could not be downloaded, so nothing was changed. {e}"
        )),
    };

    if !sparse && is_partial_clone(repo)? && !has_all_files(repo, from, to) {
        let from = from.map_or(EMPTY_TREE.to_string(), |oid| oid.to_string());
        let options = ["diff", "--numstat", "--no-renames", "--no-ext-diff", "--no-textconv"];
        let (done, _, said) =
            sync_with_git(repo, &[&options, &[&*from, &to.to_string()][..]].concat(), ask.clone())?;
        if !done {
            return Err(failed(transport::error(&said)));
        }
    }

    let filter = |name: &str| config.get_string(&format!("filter.lfs.{name}")).ok();
    let filters: Vec<String> = [filter("process"), filter("smudge")].into_iter().flatten().collect();
    // `git lfs install --skip-smudge` leaves them for later.
    let skipped = std::env::var_os("GIT_LFS_SKIP_SMUDGE").is_some()
        || filters.iter().any(|command| command.contains("--skip"));
    if filters.is_empty() || skipped || !misses_large_files(repo, &config, from, to)? {
        return Ok(());
    }
    // The one that the filter would ask.
    let of_branch = || {
        let head = repo.head().ok()?;
        let name = config.get_string(&format!("branch.{}.remote", head.shorthand().ok()?)).ok()?;
        repo.find_remote(&name).is_ok().then_some(name)
    };
    let remotes = repo.remotes()?;
    let mut names = remotes.iter().filter_map(Result::ok);
    let remote = remote.map(str::to_string).or_else(of_branch).unwrap_or_else(|| {
        let first = names.next().unwrap_or("origin");
        if names.any(|name| name == "origin") { "origin" } else { first }.to_string()
    });
    let (done, _, said) = sync_with_git(repo, &["lfs", "fetch", &remote, &to.to_string()], ask)?;
    // One that the server lost may not be needed.
    let optional = sparse
        || !config.get_bool("filter.lfs.required").unwrap_or(false)
        || config.get_bool("lfs.skipDownloadErrors").unwrap_or(false);
    if done || optional || !misses_large_files(repo, &config, from, to)? {
        return Ok(());
    }
    Err(failed(transport::error(&said)))
}

/// [`download_files`] to merge `source`: those that it changed.
pub(crate) fn download_for_merge(
    repo: &git2::Repository,
    source: git2::Oid,
    remote: Option<&str>,
    ask: Option<ProgressSink>,
) -> Result<(), GitError> {
    let head = repo.head()?.peel_to_commit()?.id();
    let base = repo.merge_base(head, source).unwrap_or(head);
    if base == source {
        return Ok(()); // merged already
    }
    let base = repo.find_commit(base)?.tree_id();
    download_files(repo, Some(base), source, remote, ask)
}

fn changes<'r>(
    repo: &'r git2::Repository,
    from: Option<git2::Oid>,
    to: git2::Oid,
) -> Result<git2::Diff<'r>, git2::Error> {
    let from = from.map(|oid| repo.find_object(oid, None)?.peel_to_tree()).transpose()?;
    let to = repo.find_object(to, None)?.peel_to_tree()?;
    repo.diff_tree_to_tree(from.as_ref(), Some(&to), None)
}

fn has_all_files(repo: &git2::Repository, from: Option<git2::Oid>, to: git2::Oid) -> bool {
    // A folder can be missing too.
    let (Ok(diff), Ok(odb)) = (changes(repo, from, to), repo.odb()) else { return false };
    diff.deltas().map(|delta| delta.new_file()).all(|file| {
        // The commit of a submodule is not here.
        file.id().is_zero() || file.mode() == git2::FileMode::Commit || odb.exists(file.id())
    })
}

/// Whether a changed file is a Git LFS pointer to something not downloaded yet.
fn misses_large_files(
    repo: &git2::Repository,
    config: &git2::Config,
    from: Option<git2::Oid>,
    to: git2::Oid,
) -> Result<bool, GitError> {
    let storage = match config.get_path("lfs.storage") {
        Ok(folder) => repo.commondir().join(folder),
        Err(_) => repo.commondir().join("lfs"),
    };
    let attributes = || {
        let tree = repo.find_object(to, None).and_then(|object| object.peel_to_tree()).ok()?;
        tree.get_name(".gitattributes")?.to_object(repo).ok()?.into_blob().ok()
    };
    let uses_lfs = storage.is_dir()
        || attributes().is_some_and(|file| String::from_utf8_lossy(file.content()).contains("filter=lfs"));
    if !uses_lfs {
        return Ok(false);
    }
    // Trees that are missing: git gets them.
    let Ok(diff) = changes(repo, from, to) else { return Ok(false) };
    let odb = repo.odb()?;
    Ok(diff.deltas().map(|delta| delta.new_file().id()).filter(|id| !id.is_zero()).any(|id| {
        if !odb.read_header(id).is_ok_and(|(size, _)| size < 1024) {
            return false;
        }
        let pointer = odb.read(id).map(|file| String::from_utf8_lossy(file.data()).into_owned());
        let pointer = pointer.unwrap_or_default();
        let line = |start: &str| pointer.lines().find_map(|line| line.strip_prefix(start));
        line("version https://git-lfs").is_some()
            && line("size ") != Some("0")
            && line("oid sha256:").is_some_and(|oid| {
                oid.len() == 64 && oid.is_ascii() && !storage.join("objects").join(&oid[..2]).join(&oid[2..4]).join(oid).exists()
            })
    }))
}

/// Run a git command that writes some of the files that differ between each two of
/// `trees`. Git stops at the first one it cannot write, with the old one deleted
/// and those before it replaced: then put them all back.
pub(crate) fn all_or_nothing(
    repo: &git2::Repository,
    trees: &[(Option<git2::Oid>, git2::Oid)],
    args: &[&str],
) -> Result<Vec<u8>, String> {
    let folder = repo.workdir().unwrap_or(repo.path());
    let state = |path: &Path| {
        let file = folder.join(path).symlink_metadata().ok()?;
        Some((file.modified().ok(), file.len(), file.file_type()))
    };
    let mut paths = std::collections::HashSet::new();
    for (from, to) in trees {
        paths.extend(changes(repo, *from, *to).iter().flat_map(changed_paths));
    }
    let before: Vec<(PathBuf, _)> = paths.into_iter().map(|path| (path.clone(), state(&path))).collect();
    let done = run_git(repo, args, &[], &[]);
    // It looks for edits in the way before it writes anything, and says so in other
    // words. With these, what has changed is its own doing.
    let broke_off = |printed: &String| printed.contains("fatal: ") || printed.contains("unable to ");
    if !done.as_ref().is_err_and(broke_off) || repo.state() != git2::RepositoryState::Clean {
        return done;
    }
    let mut lost = Vec::new();
    for (path, before) in before {
        let now = state(&path);
        if now == before {
            continue;
        }
        if before.is_none() && now.is_some_and(|(_, _, kind)| !kind.is_dir()) {
            let _ = std::fs::remove_file(folder.join(&path));
        } else if before.is_some() {
            lost.extend(path.as_os_str().as_encoded_bytes());
            lost.push(0);
        }
    }
    // The index is as it was.
    if !lost.is_empty() {
        let _ = run_git(repo, &["checkout-index", "--force", "--index", "-z", "--stdin"], &[], &lost);
    }
    done
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::branch::switch_to_local_branch;
    use crate::git::merge::merge_branch_in_repo;
    use crate::git::worktree::{CreateWorktreeOptions, create_worktree_internal};
    use crate::gitflow::test_support::git;
    use std::fs;

    /// `main` and `topic`, which changes and adds files of all kinds, cloned with
    /// `options` and without what only `topic` has.
    fn clone_of(options: &[&str]) -> (tempfile::TempDir, git2::Repository) {
        let dir = tempfile::tempdir().unwrap();
        let server = git2::Repository::init(dir.path().join("server")).unwrap();
        let folder = server.workdir().unwrap();
        let write = |name: &str, text: &str| fs::write(folder.join(name), text).unwrap();
        let commit = |message: &str| {
            git(&server, &["add", "-A"]);
            git(&server, &["-c", "user.name=T", "-c", "user.email=t@x", "commit", "-qm", message]);
        };
        server.set_head("refs/heads/main").unwrap();
        for (key, value) in LFS.into_iter().chain([("uploadpack.allowFilter", "true")]) {
            git(&server, &["config", key, value]);
        }
        write(".gitattributes", "*.bin filter=lfs -text\n");
        for name in ["a.txt", "gone.txt", "m.bin", "z.txt"] {
            write(name, "main\n");
        }
        commit("main");
        git(&server, &["checkout", "-qb", "topic"]);
        for name in ["a.txt", "b.txt", "m.bin", "new.bin", "z.txt"] {
            write(name, "topic\n");
        }
        fs::remove_file(folder.join("gone.txt")).unwrap();
        commit("topic");
        git(&server, &["checkout", "-q", "main"]);

        let path = folder.display().to_string().replace('\\', "/");
        let url = format!("file:///{}", path.trim_start_matches('/'));
        let work = dir.path().join("work");
        let mut args = vec!["-c", "protocol.file.allow=always"];
        let lfs = LFS.map(|(key, value)| format!("{key}={value}"));
        args.extend(lfs.iter().flat_map(|setting| ["-c", setting]));
        args.extend(["clone", "--quiet"]);
        args.extend(options);
        args.extend([&url, work.to_str().unwrap()]);
        git(&server, &args);
        let work = git2::Repository::open(work).unwrap();
        for (key, value) in LFS.into_iter().chain([("user.name", "T"), ("user.email", "t@x")]) {
            git(&work, &["config", key, value]);
        }
        git(&work, &["branch", "-q", "topic", "origin/topic"]);
        (dir, work)
    }

    const LFS: [(&str, &str); 4] = [
        ("filter.lfs.clean", "git-lfs clean -- %f"),
        ("filter.lfs.smudge", "git-lfs smudge -- %f"),
        ("filter.lfs.required", "true"),
        ("lfs.locksverify", "false"),
    ];

    fn has_lfs() -> bool {
        crate::git::cli::git_command().args(["lfs", "version"]).output().unwrap().status.success()
    }

    fn files(repo: &git2::Repository) -> Vec<(String, String)> {
        let entries = fs::read_dir(repo.workdir().unwrap()).unwrap().flatten();
        let mut files: Vec<_> = entries
            .filter(|entry| entry.path().is_file())
            .map(|entry| {
                (entry.file_name().into_string().unwrap(), fs::read_to_string(entry.path()).unwrap())
            })
            .collect();
        files.sort();
        files
    }

    fn worktree(repo: &git2::Repository) -> Result<(), GitError> {
        let folder = repo.workdir().unwrap();
        let options = CreateWorktreeOptions {
            name: "wt".to_string(),
            path: folder.with_file_name("wt").display().to_string(),
            branch: Some("topic".to_string()),
            create_branch: false,
        };
        create_worktree_internal(folder, options).map(drop)
    }

    /// Each fails, and leaves everything as it was.
    fn assert_nothing_happens(repo: &git2::Repository) {
        let before = (files(repo), git(repo, &["rev-parse", "HEAD"]));
        // One where the branch cannot simply be moved forward, too.
        for merges in [false, true] {
            if merges {
                git(repo, &["commit", "-q", "--allow-empty", "-m", "mine"]);
            }
            let head = git(repo, &["rev-parse", "HEAD"]);
            let tries = [
                switch_to_local_branch(repo, "topic"),
                merge_branch_in_repo(repo, "topic").map(drop),
                worktree(repo),
            ];
            for tried in tries {
                let error = tried.unwrap_err().to_string();
                assert!(error.contains("nothing was changed"), "{error}");
                assert_eq!(files(repo), before.0);
                assert_eq!(git(repo, &["status", "--porcelain"]), "");
                assert_eq!(git(repo, &["symbolic-ref", "HEAD"]), "refs/heads/main");
                assert_eq!(git(repo, &["rev-parse", "HEAD"]), head);
                assert_eq!(repo.state(), git2::RepositoryState::Clean);
            }
        }
        assert!(!repo.workdir().unwrap().with_file_name("wt").exists());
        git(repo, &["reset", "-q", "--hard", &before.1]);
    }

    #[test]
    fn large_files_that_cannot_be_downloaded_change_nothing() {
        if !has_lfs() {
            return;
        }
        let (_dir, repo) = clone_of(&[]);
        git(&repo, &["config", "lfs.url", "file:///nowhere"]);
        assert_nothing_happens(&repo);
        git(&repo, &["config", "--unset", "lfs.url"]);
        // The filter cannot ask for a password: it has nothing left to download.
        git(&repo, &["config", "filter.lfs.smudge", "git -c lfs.url=file:///nowhere lfs smudge -- %f"]);

        worktree(&repo).unwrap();
        fs::remove_dir_all(repo.workdir().unwrap().with_file_name("wt")).unwrap();
        git(&repo, &["worktree", "prune"]);
        switch_to_local_branch(&repo, "topic").unwrap();
        assert_eq!(fs::read_to_string(repo.workdir().unwrap().join("new.bin")).unwrap(), "topic\n");
    }

    #[test]
    fn files_a_partial_clone_cannot_download_change_nothing() {
        if !has_lfs() {
            return;
        }
        let (_dir, repo) = clone_of(&["--filter=blob:none"]);
        let url = git(&repo, &["remote", "get-url", "origin"]);
        git(&repo, &["remote", "set-url", "origin", "file:///nowhere"]);
        assert_nothing_happens(&repo);
        git(&repo, &["remote", "set-url", "origin", &url]);

        switch_to_local_branch(&repo, "topic").unwrap();
        assert!(files(&repo).iter().all(|(name, text)| name.starts_with('.') || text == "topic\n"));
    }

    /// A filter that fails, a disk that is full: only found out halfway.
    #[test]
    fn a_checkout_that_breaks_off_is_taken_back() {
        use crate::gitflow::test_support::{commit_file, init_repo, write_file};
        let (_dir, repo) = init_repo();
        git(&repo, &["config", "filter.picky.smudge", "f=$(cat); [ \"$f\" != bad ] && echo \"$f\""]);
        git(&repo, &["config", "filter.picky.clean", "cat"]);
        git(&repo, &["config", "filter.picky.required", "true"]);
        commit_file(&repo, ".gitattributes", "*.bin filter=picky\n", "attributes");
        for name in ["a.txt", "gone.txt", "m.bin", "z.txt"] {
            commit_file(&repo, name, "main\n", name);
        }
        git(&repo, &["checkout", "-qb", "topic"]);
        git(&repo, &["rm", "-q", "gone.txt"]);
        for name in ["a.txt", "b.txt", "m.bin", "z.txt"] {
            write_file(&repo, name, "topic\n");
        }
        write_file(&repo, "m.bin", "bad\n");
        git(&repo, &["add", "-A"]);
        git(&repo, &["commit", "-qm", "topic"]);
        git(&repo, &["checkout", "-q", "main"]);
        // Not touched by any of it.
        write_file(&repo, "own.txt", "own\n");
        let before = files(&repo);
        for merges in [false, true] {
            if merges {
                git(&repo, &["commit", "-q", "--allow-empty", "-m", "mine"]);
            }
            for tried in [switch_to_local_branch(&repo, "topic"), merge_branch_in_repo(&repo, "topic").map(drop)] {
                assert!(tried.unwrap_err().to_string().contains("m.bin"));
                assert_eq!(files(&repo), before);
                assert_eq!(git(&repo, &["status", "--porcelain"]), "?? own.txt");
                assert_eq!(repo.state(), git2::RepositoryState::Clean);
            }
        }
    }
}
