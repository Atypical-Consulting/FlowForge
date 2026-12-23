use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use crate::git::cli::{git_available, git_command, run_git};
use crate::git::error::GitError;
use crate::git::staging::has_external_filter;

/// Repository status information sent to frontend.
///
/// This is a lightweight summary - we don't send raw git2 objects
/// across the IPC boundary.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    /// Current branch name (or short commit hash if detached)
    pub branch_name: String,
    /// Whether the working directory has uncommitted changes
    pub is_dirty: bool,
    /// Absolute path to the repository root
    pub repo_path: String,
    /// Repository display name (folder name)
    pub repo_name: String,
    /// Whether a merge is in progress (`.git/MERGE_HEAD` exists). The next
    /// commit will complete it as a real merge commit.
    pub merge_in_progress: bool,
    /// Branch being merged in, when a merge is in progress. Falls back to the
    /// short MERGE_HEAD oid when no branch points at it.
    pub merge_head_branch: Option<String>,
    /// Contents of `.git/MERGE_MSG` (the message git prepared for the merge,
    /// cherry-pick or revert commit), when one of those is in progress.
    pub merge_message: Option<String>,
    /// Whether a cherry-pick is in progress (`.git/CHERRY_PICK_HEAD` exists),
    /// on its own or as one step of a `git cherry-pick a..b` sequence. The
    /// next commit records the pick; a sequence is then continued with git.
    pub cherry_pick_in_progress: bool,
    /// Whether a revert is in progress (`.git/REVERT_HEAD` exists), on its
    /// own or as one step of a `git revert a..b` sequence.
    pub revert_in_progress: bool,
    /// Short oid of the commit being cherry-picked or reverted
    /// (CHERRY_PICK_HEAD / REVERT_HEAD), when one of those is in progress.
    pub sequencer_head: Option<String>,
}

/// All commits recorded in `.git/MERGE_HEAD` (empty when no merge is in progress).
///
/// Reads the file directly, one oid per line, the same way libgit2's
/// `git_repository_mergehead_foreach` does; that API needs `&mut Repository`,
/// which the shared `&Repository` helpers here cannot provide.
pub(crate) fn merge_head_oids(repo: &git2::Repository) -> Result<Vec<git2::Oid>, git2::Error> {
    let contents = match std::fs::read_to_string(repo.path().join("MERGE_HEAD")) {
        Ok(contents) => contents,
        // No MERGE_HEAD file at all: not an error, just no merge.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => {
            return Err(git2::Error::from_str(&format!(
                "could not read MERGE_HEAD: {e}"
            )))
        }
    };
    contents
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(git2::Oid::from_str)
        .collect()
}

/// Name of a local (or, failing that, remote-tracking) branch whose tip is `oid`.
pub(crate) fn branch_name_for_oid(repo: &git2::Repository, oid: git2::Oid) -> Option<String> {
    for branch_type in [git2::BranchType::Local, git2::BranchType::Remote] {
        let Ok(branches) = repo.branches(Some(branch_type)) else {
            continue;
        };
        for (branch, _) in branches.flatten() {
            if branch.get().target() == Some(oid)
                && let Ok(name) = branch.name()
            {
                return Some(name.to_string());
            }
        }
    }
    None
}

/// Human-readable name for what is being merged: the branch pointing at the
/// first MERGE_HEAD, or its short oid. `None` when no merge is in progress.
pub(crate) fn merge_head_label(repo: &git2::Repository) -> Option<String> {
    let oid = *merge_head_oids(repo).ok()?.first()?;
    Some(branch_name_for_oid(repo, oid).unwrap_or_else(|| format!("{:.7}", oid)))
}

/// Short oid recorded in `.git/<name>` (CHERRY_PICK_HEAD / REVERT_HEAD), if
/// the file exists and holds a valid oid.
pub(crate) fn short_oid_in_state_file(repo: &git2::Repository, name: &str) -> Option<String> {
    let contents = std::fs::read_to_string(repo.path().join(name)).ok()?;
    let oid = git2::Oid::from_str(contents.trim()).ok()?;
    Some(format!("{oid:.7}"))
}

/// Contents of `.git/MERGE_MSG`, if present.
pub(crate) fn merge_message(repo: &git2::Repository) -> Option<String> {
    std::fs::read_to_string(repo.path().join("MERGE_MSG"))
        .ok()
        .map(|m| m.trim_end().to_string())
        .filter(|m| !m.is_empty())
}

/// Taken by whatever rewrites the index or moves HEAD, see
/// [`RepositoryState::with_index`]. Not reentrant.
static INDEX_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn lock_index() -> MutexGuard<'static, ()> {
    // A panic in another command leaves nothing to repair here.
    INDEX_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// The entry of `path`, if it has one. [`git2::Index::get_path`] panics when the
/// path cannot be one of a repository.
pub(crate) fn entry_of(index: &git2::Index, path: impl AsRef<Path>) -> Option<git2::IndexEntry> {
    let path = path.as_ref();
    let inside = matches!(path.components().next(), Some(std::path::Component::Normal(_)));
    let possible = inside && !path.as_os_str().as_encoded_bytes().contains(&0);
    possible.then(|| index.get_path(path, 0)).flatten()
}

/// How long to wait for another git, such as the one in the prompt of a shell, to
/// let go of a file of `.git`. Most hold it for some milliseconds. Not longer: a
/// crash leaves a lock for ever, and every click then waits this long, twice.
const LOCK_PATIENCE: Duration = Duration::from_secs(1);

/// Do what takes a lock in `.git`, again while something else has it. libgit2
/// gives up at once.
pub(crate) fn patiently<T>(
    mut attempt: impl FnMut() -> Result<T, git2::Error>,
) -> Result<T, git2::Error> {
    let start = Instant::now();
    loop {
        match attempt() {
            Err(e) if e.code() == git2::ErrorCode::Locked && start.elapsed() < LOCK_PATIENCE => {
                std::thread::sleep(Duration::from_millis(20));
            }
            done => return done,
        }
    }
}

fn ensure_index_unlocked(repo_dir: &Path) -> Result<(), git2::Error> {
    match repo_dir.join("index.lock").exists() {
        true => Err(git2::Error::new(
            git2::ErrorCode::Locked,
            git2::ErrorClass::Index,
            "the index is locked; this might be due to a concurrent or crashed process",
        )),
        false => Ok(()),
    }
}

/// Wait until no other git is changing the index, for the commands that give up
/// at once. A lock that stays is theirs to report.
fn wait_for_index(repo: &git2::Repository) -> Result<(), git2::Error> {
    patiently(|| ensure_index_unlocked(repo.path()))
}

pub(crate) type IndexVersion = Option<(std::time::SystemTime, u64)>;

/// Changes when another program writes the index. Writing a copy read before
/// that would take back what was staged there.
pub(crate) fn index_version(index: &git2::Index) -> IndexVersion {
    let file = index.path()?.metadata().ok()?;
    Some((file.modified().ok()?, file.len()))
}

/// The index as it is on disk, and its [`index_version`].
pub(crate) fn fresh_index(
    repo: &git2::Repository,
) -> Result<(git2::Index, IndexVersion), git2::Error> {
    let mut index = repo.index()?;
    index.read(false)?;
    let version = index_version(&index);
    Ok((index, version))
}

/// Write an index from [`fresh_index`] in which only `paths` were changed. When
/// another git wrote it since, put just those in what it left.
pub(crate) fn write_paths<P: AsRef<Path>>(
    index: &mut git2::Index,
    mut version: IndexVersion,
    paths: &[P],
) -> Result<(), git2::Error> {
    // ponytail: a git that takes and leaves the lock in the few milliseconds between
    // this look and the write is still undone; libgit2 cannot check under its lock.
    patiently(|| {
        if let Some(folder) = index.path().and_then(Path::parent) {
            ensure_index_unlocked(folder)?;
        }
        let current = index_version(index);
        if current != version {
            let ours: Vec<_> = paths.iter().map(|path| entry_of(index, path)).collect();
            index.read(true)?;
            for (path, entry) in paths.iter().zip(ours) {
                index.remove_path(path.as_ref())?;
                entry.map_or(Ok(()), |entry| index.add(&entry))?;
            }
            version = current;
        }
        index.write()
    })
}

/// Which untracked files [`file_statuses`] lists.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Untracked {
    No,
    /// Not what is inside untracked folders.
    Folders,
    Files,
}

/// `file_statuses` for those who ask at the same moment, as the panels do after
/// each change: the working tree is gone through once for all of them. Whoever
/// asks once that has started starts another, so nothing is older than its
/// question.
pub(crate) fn shared_file_statuses(
    repo: &git2::Repository,
    untracked: Untracked,
) -> Result<Vec<(String, git2::Status)>, GitError> {
    /// How long the others may take to ask.
    const GATHER: Duration = Duration::from_millis(10);
    type Statuses = Result<Vec<(String, git2::Status)>, GitError>;
    struct Scan {
        folder: PathBuf,
        /// Somebody wants the files inside untracked folders too
        lists_files: AtomicBool,
        statuses: OnceLock<Statuses>,
    }
    static WAITING: Mutex<Vec<Arc<Scan>>> = Mutex::new(Vec::new());
    let waiting = || WAITING.lock().unwrap_or_else(|e| e.into_inner());

    let folder = repo.workdir().unwrap_or(repo.path());
    let scan = {
        let mut waiting = waiting();
        let scan = waiting.iter().find(|scan| scan.folder == folder).cloned().unwrap_or_else(|| {
            let scan = Arc::new(Scan {
                folder: folder.to_path_buf(),
                lists_files: AtomicBool::new(false),
                statuses: OnceLock::new(),
            });
            waiting.push(scan.clone());
            scan
        });
        // Under the lock: it has not started yet.
        scan.lists_files.fetch_or(untracked == Untracked::Files, Ordering::Relaxed);
        scan
    };
    let statuses = scan.statuses.get_or_init(|| {
        std::thread::sleep(GATHER);
        waiting().retain(|other| !Arc::ptr_eq(other, &scan));
        let lists_files = scan.lists_files.load(Ordering::Relaxed);
        file_statuses(repo, if lists_files { Untracked::Files } else { Untracked::Folders })
    });
    statuses.clone()
}

/// Path and status of the changed files, as git sees them.
///
/// libgit2 takes the files a sparse checkout leaves out for deleted ones, those
/// that go through an external filter for edited ones once touched, and does
/// not let a nested `.gitignore` bring back what one above it ignores.
pub(crate) fn file_statuses(
    repo: &git2::Repository,
    untracked: Untracked,
) -> Result<Vec<(String, git2::Status)>, GitError> {
    use git2::Status;
    const SKIP_WORKTREE: u16 = 1 << 14;

    let index = repo.index()?;
    let mut opts = git2::StatusOptions::new();
    // Looking must not take the lock of the index, which the git of a terminal
    // may need, nor record there a file whose name only changed case.
    opts.update_index(false)
        .include_ignored(false)
        .include_untracked(untracked != Untracked::No)
        .recurse_untracked_dirs(untracked == Untracked::Files);
    let mut files: Vec<(String, Status)> = match repo.statuses(Some(&mut opts)) {
        Ok(statuses) => statuses
            .iter()
            .map(|entry| (String::from_utf8_lossy(entry.path_bytes()).into_owned(), entry.status()))
            .collect(),
        // One file that may not be read is enough for libgit2 to give up.
        Err(e) if git_available() => git_statuses(repo, untracked).ok_or(e)?,
        Err(e) => return Err(e.into()),
    };

    let mut filtered = HashSet::new();
    let mut conflicted = HashSet::new();
    for (path, status) in &mut files {
        if status.contains(Status::WT_DELETED)
            && index
                .get_path(Path::new(path), 0)
                .is_some_and(|entry| entry.flags_extended & SKIP_WORKTREE != 0)
        {
            status.remove(Status::WT_DELETED);
        }
        if status.contains(Status::WT_DELETED) && is_there_under_another_form(repo, path) {
            status.remove(Status::WT_DELETED);
            status.insert(Status::WT_MODIFIED);
            filtered.insert(path.clone());
        }
        if status.contains(Status::WT_MODIFIED) && has_external_filter(repo, Path::new(path)) {
            filtered.insert(path.clone());
        }
        if status.contains(Status::CONFLICTED) {
            conflicted.insert(path.clone());
        }
    }
    if !filtered.is_empty() {
        // Git remembers the answer in the index, unless a command here uses it.
        let lock = INDEX_LOCK.try_lock();
        let locks = if lock.is_ok() { "1" } else { "0" };
        let args = ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=no"];
        if let Ok(output) = run_git(repo, &args, &[("GIT_OPTIONAL_LOCKS", locks.to_string())], &[]) {
            for line in String::from_utf8_lossy(&output).split('\0') {
                if let Some((state, path)) = line.split_at_checked(3)
                    && state.as_bytes()[1] != b' '
                {
                    filtered.remove(path);
                }
            }
            for (path, status) in &mut files {
                if filtered.contains(path) {
                    status.remove(Status::WT_MODIFIED);
                }
            }
        }
    }
    if untracked != Untracked::No && has_nested_unignore(repo, &index, &files) {
        let args = ["ls-files", "--others", "--exclude-standard", "-z"];
        let output = run_git(repo, &args, &[], &[]).unwrap_or_default();
        let known: HashSet<String> = files.iter().map(|(path, _)| path.clone()).collect();
        let is_new = |path: &str| {
            !path.is_empty()
                && !known.contains(path)
                // Within an untracked folder that is listed as such.
                && !path.match_indices('/').any(|(i, _)| known.contains(&path[..=i]))
        };
        for path in String::from_utf8_lossy(&output).split('\0').filter(|path| is_new(path)) {
            files.push((path.to_string(), Status::WT_NEW));
        }
    }
    files.retain(|(path, status)| {
        // The folder of a submodule in conflict is no untracked repository.
        let folder = path.strip_suffix('/');
        !status.is_empty() && !folder.is_some_and(|folder| conflicted.contains(folder))
    });
    Ok(files)
}

/// Whether a file that libgit2 takes for deleted is on disk. An accent can be a
/// character of its own, which macOS treats as the same name and libgit2 does
/// not when `core.precomposeUnicode` is set.
pub(crate) fn is_there_under_another_form(repo: &git2::Repository, path: &str) -> bool {
    let on_disk = repo.workdir().unwrap_or(repo.path()).join(path);
    !path.is_ascii() && on_disk.symlink_metadata().is_ok_and(|file| !file.is_dir())
}

/// The paths behind those that [`file_statuses`] lists: a name that is not UTF-8
/// is only shown approximately, and does not name the file.
#[cfg(unix)]
pub(crate) fn real_paths<P: AsRef<Path>>(
    repo: &git2::Repository,
    shown: &[P],
) -> Result<Vec<PathBuf>, git2::Error> {
    use std::os::unix::ffi::OsStrExt;
    let approximate = |path: &Path| path.to_string_lossy().contains('\u{FFFD}');
    let mut changed: Vec<PathBuf> = Vec::new();
    if shown.iter().any(|path| approximate(path.as_ref())) {
        let mut opts = git2::StatusOptions::new();
        opts.update_index(false).include_untracked(true).recurse_untracked_dirs(true);
        for entry in repo.statuses(Some(&mut opts))?.iter() {
            changed.push(std::ffi::OsStr::from_bytes(entry.path_bytes()).into());
        }
    }
    let mut paths = Vec::new();
    for path in shown.iter().map(AsRef::as_ref) {
        let known = paths.len();
        if approximate(path) {
            let name = path.to_string_lossy();
            paths.extend(changed.iter().filter(|real| real.to_string_lossy() == name).cloned());
        }
        if paths.len() == known {
            paths.push(path.to_path_buf());
        }
    }
    Ok(paths)
}

/// Names are Unicode here.
#[cfg(not(unix))]
pub(crate) fn real_paths<P: AsRef<Path>>(
    _: &git2::Repository,
    shown: &[P],
) -> Result<Vec<PathBuf>, git2::Error> {
    Ok(shown.iter().map(|path| path.as_ref().to_path_buf()).collect())
}

/// The status according to git itself.
fn git_statuses(
    repo: &git2::Repository,
    untracked: Untracked,
) -> Option<Vec<(String, git2::Status)>> {
    use git2::Status;
    let untracked = match untracked {
        Untracked::No => "--untracked-files=no",
        Untracked::Folders => "--untracked-files=normal",
        Untracked::Files => "--untracked-files=all",
    };
    let args = ["status", "--porcelain", "-z", "--no-renames", untracked];
    let output = run_git(repo, &args, &[("GIT_OPTIONAL_LOCKS", "0".to_string())], &[]).ok()?;
    let output = String::from_utf8_lossy(&output);
    let files = output.split('\0').filter_map(|line| {
        let (state, path) = line.split_at_checked(3)?;
        let status = match &state[..2] {
            "??" => Status::WT_NEW,
            "DD" | "AU" | "UD" | "UA" | "DU" | "AA" | "UU" => Status::CONFLICTED,
            state => {
                let staged = match &state[..1] {
                    "A" => Status::INDEX_NEW,
                    "M" => Status::INDEX_MODIFIED,
                    "D" => Status::INDEX_DELETED,
                    "T" => Status::INDEX_TYPECHANGE,
                    _ => Status::empty(),
                };
                staged
                    | match &state[1..] {
                        "A" => Status::INDEX_NEW | Status::WT_MODIFIED, // git add -N
                        "M" => Status::WT_MODIFIED,
                        "D" => Status::WT_DELETED,
                        "T" => Status::WT_TYPECHANGE,
                        _ => Status::empty(),
                    }
            }
        };
        Some((path.to_string(), status))
    });
    Some(files.collect())
}

/// Whether a `.gitignore` below the root, tracked or among the changed `files`,
/// has a `!pattern`.
fn has_nested_unignore(
    repo: &git2::Repository,
    index: &git2::Index,
    files: &[(String, git2::Status)],
) -> bool {
    let Some(workdir) = repo.workdir() else { return false };
    let unignores = |path: &str| {
        path.ends_with("/.gitignore")
            && std::fs::read_to_string(workdir.join(path))
                .is_ok_and(|rules| rules.lines().any(|line| line.starts_with('!')))
    };
    index.iter().any(|entry| unignores(&String::from_utf8_lossy(&entry.path)))
        || files.iter().any(|(path, _)| unignores(path))
}

/// Keep edits made in the same second as the last index write visible to git.
///
/// Git compares file times by the second. It re-reads a file whose time is not
/// older than the index's, so writing the index again later would make a
/// same-size edit look clean. Like git, clear the recorded size of such files.
/// libgit2 does it too, but down to the nanosecond, which misses these.
pub(crate) fn unhide_racy_edits(repo: &git2::Repository) -> Result<(), git2::Error> {
    use std::time::UNIX_EPOCH;
    let mut index = repo.index()?;
    let version = index_version(&index);
    let written = index
        .path()
        .and_then(|path| path.metadata().ok()?.modified().ok())
        .and_then(|time| Some(time.duration_since(UNIX_EPOCH).ok()?.as_secs()));
    let Some(written) = written else { return Ok(()) };
    let racy = |entry: &git2::IndexEntry| {
        entry.file_size != 0 && i64::from(entry.mtime.seconds()) >= written as i64
    };
    if !index.iter().any(|entry| racy(&entry)) {
        return Ok(());
    }

    let edited: Vec<_> = repo
        .diff_index_to_workdir(Some(&index), Some(git2::DiffOptions::new().update_index(false)))?
        .deltas()
        .filter(|delta| delta.status() == git2::Delta::Modified)
        .filter_map(|delta| index.get_path(delta.old_file().path()?, 0))
        .filter(racy)
        .collect();
    for mut entry in edited {
        entry.file_size = 0;
        index.add(&entry)?;
    }
    if index_version(&index) != version {
        // Git did the same when it wrote it.
        return index.read(true);
    }
    patiently(|| index.write())
}

/// Whether git, which knows more formats than this app, has files of `folder` in
/// the repository `root`.
fn git_tracks(root: &Path, folder: &Path) -> bool {
    git_available()
        && git_command()
            .arg("-C")
            .arg(root)
            .args(["ls-files", "-z", "--"])
            .arg(folder)
            .output()
            .is_ok_and(|listed| listed.status.success() && !listed.stdout.is_empty())
}

/// Root of the repository `path` belongs to: itself, or a parent that tracks
/// files in it. A folder the parent knows nothing about is not part of it (a
/// new project somewhere below a versioned home folder).
pub(crate) fn repository_root(path: &Path) -> Result<Option<PathBuf>, git2::Error> {
    for dir in path.ancestors() {
        let repo = match git2::Repository::open(dir) {
            Ok(repo) => repo,
            Err(e) if e.code() == git2::ErrorCode::NotFound => continue,
            Err(e) if dir == path || git_tracks(dir, path) => return Err(e),
            // A parent that cannot be read says nothing about this folder.
            Err(_) => return Ok(None),
        };
        let Ok(folder) = path.strip_prefix(dir) else { return Ok(None) };
        if folder.as_os_str().is_empty() {
            return Ok(Some(dir.to_path_buf()));
        }
        let prefix: String = folder.iter().map(|name| name.to_string_lossy() + "/").collect();
        let tracked = repo.index()?.iter().any(|e| e.path.starts_with(prefix.as_bytes()));
        return Ok(tracked.then(|| dir.to_path_buf()));
    }
    Ok(None)
}

/// Application state holding the current repository path.
///
/// CRITICAL: We store the PATH, not the Repository object.
/// git2::Repository cannot be safely shared across threads.
/// Instead, we open a fresh Repository handle for each operation
/// inside spawn_blocking. See PITFALLS.md #3.
pub struct RepositoryState {
    current_path: Arc<Mutex<Option<PathBuf>>>,
}

impl RepositoryState {
    pub fn new() -> Self {
        Self {
            current_path: Arc::new(Mutex::new(None)),
        }
    }

    fn current(&self) -> MutexGuard<'_, Option<PathBuf>> {
        self.current_path.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Whether `path` is the repository commands act on right now.
    pub(crate) fn is_current(&self, path: &Path) -> bool {
        self.current().as_deref() == Some(path)
    }

    /// Open repository at path and validate it's a git repo.
    ///
    /// This validates the path, stores the root it belongs to, and returns initial status.
    pub async fn open(&self, path: PathBuf) -> Result<RepoStatus, GitError> {
        // First validate it's a git repository (in blocking task)
        let path = tokio::task::spawn_blocking(move || {
            repository_root(&path)?
                .ok_or_else(|| GitError::NotARepository(path.display().to_string()))
        })
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))??;

        // Only switch once the status could be read: on failure the UI keeps
        // showing the previous repository, and commands must keep acting on it.
        let status = self.get_status_internal(&path).await?;
        *self.current() = Some(path);
        Ok(status)
    }

    /// Get status of current repository.
    pub async fn get_status(&self) -> Result<RepoStatus, GitError> {
        let path = self
            .get_path()
            .await
            .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;

        self.get_status_internal(&path).await
    }

    /// Internal status fetch - always runs in spawn_blocking.
    async fn get_status_internal(&self, path: &Path) -> Result<RepoStatus, GitError> {
        let path = path.to_path_buf();

        tokio::task::spawn_blocking(move || {
            let repo = git2::Repository::open(&path)?;

            // Get current branch name
            let branch_name = match repo.head() {
                Ok(head) => {
                    if head.is_branch() {
                        head.shorthand().unwrap_or("HEAD").to_string()
                    } else {
                        // Detached HEAD - show short commit hash
                        head.peel_to_commit()
                            .map(|c| format!("{:.7}", c.id()))
                            .unwrap_or_else(|_| "HEAD".to_string())
                    }
                }
                Err(e) if e.code() == git2::ErrorCode::UnbornBranch => {
                    // Fresh repo with no commits - HEAD names the future branch
                    let head = repo.find_reference("HEAD")?;
                    let target = head.symbolic_target()?.unwrap_or("HEAD");
                    target.strip_prefix("refs/heads/").unwrap_or(target).to_string()
                }
                Err(e) => return Err(GitError::from(e)),
            };

            // Check if working directory is dirty
            let is_dirty = !shared_file_statuses(&repo, Untracked::Folders)?.is_empty();

            // Extract repo name from path
            let repo_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("unknown")
                .to_string();

            let state = repo.state();
            let merge_in_progress = state == git2::RepositoryState::Merge;
            let cherry_pick_in_progress = matches!(
                state,
                git2::RepositoryState::CherryPick | git2::RepositoryState::CherryPickSequence
            );
            let revert_in_progress = matches!(
                state,
                git2::RepositoryState::Revert | git2::RepositoryState::RevertSequence
            );
            let merge_head_branch = merge_in_progress
                .then(|| merge_head_label(&repo))
                .flatten();
            let sequencer_head = if cherry_pick_in_progress {
                short_oid_in_state_file(&repo, "CHERRY_PICK_HEAD")
            } else if revert_in_progress {
                short_oid_in_state_file(&repo, "REVERT_HEAD")
            } else {
                None
            };
            // MERGE_MSG is what git prepared for the pending commit, whichever
            // operation is in progress; it prefills the commit form.
            let merge_message = (merge_in_progress || cherry_pick_in_progress || revert_in_progress)
                .then(|| merge_message(&repo))
                .flatten();

            Ok(RepoStatus {
                branch_name,
                is_dirty,
                repo_path: path.display().to_string(),
                repo_name,
                merge_in_progress,
                merge_head_branch,
                merge_message,
                cherry_pick_in_progress,
                revert_in_progress,
                sequencer_head,
            })
        })
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
    }

    /// Check if a repository is currently open.
    #[allow(dead_code)]
    pub async fn is_open(&self) -> bool {
        self.current().is_some()
    }

    /// Get the current repository path.
    pub async fn get_path(&self) -> Option<PathBuf> {
        self.current().clone()
    }

    /// Run `f` on the current repository, one caller at a time.
    ///
    /// Every command that rewrites the index goes through here: two commands
    /// in parallel would each load the index, change it and write it back, and
    /// the slower one would erase what the faster one had just staged.
    pub(crate) async fn with_index<T, E>(
        &self,
        f: impl FnOnce(&mut git2::Repository) -> Result<T, E> + Send + 'static,
    ) -> Result<T, E>
    where
        T: Send + 'static,
        E: From<GitError> + Send + 'static,
    {
        let path = self
            .get_path()
            .await
            .ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;
        tokio::task::spawn_blocking(move || {
            let _guard = lock_index();
            let mut repo = git2::Repository::open(&path).map_err(GitError::from)?;
            // Failing here must not prevent the operation itself.
            let _ = wait_for_index(&repo).and_then(|()| unhide_racy_edits(&repo));
            f(&mut repo)
        })
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
    }

    /// Close the current repository.
    pub async fn close(&self) {
        *self.current() = None;
    }
}

impl Default for RepositoryState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn those_who_ask_at_the_same_moment_share_a_scan_that_misses_nothing() {
        use crate::gitflow::test_support::{commit_file, init_repo};
        let (dir, repo) = init_repo();
        commit_file(&repo, "a.txt", "1\n", "a");
        std::fs::create_dir_all(dir.path().join("new/empty")).unwrap();
        let ask = |untracked| {
            let repo = git2::Repository::open(dir.path()).unwrap();
            let files = shared_file_statuses(&repo, untracked).unwrap();
            files.into_iter().map(|(path, _)| path).collect::<Vec<_>>()
        };
        // Nothing to list in folders without files, for either.
        assert!(ask(Untracked::Folders).is_empty() && ask(Untracked::Files).is_empty());

        std::fs::write(dir.path().join("new/b.txt"), "x").unwrap();
        assert_eq!(ask(Untracked::Folders), ["new/"]);
        let start = std::sync::Barrier::new(3);
        let together: Vec<_> = std::thread::scope(|scope| {
            let asked = [Untracked::Folders, Untracked::Files, Untracked::Folders].map(|untracked| {
                let (ask, start) = (&ask, &start);
                scope.spawn(move || {
                    start.wait();
                    ask(untracked)
                })
            });
            asked.into_iter().map(|thread| thread.join().unwrap()).collect()
        });
        assert_eq!(together[1], ["new/b.txt"]);
        assert!(together.iter().all(|files| files.len() == 1));

        // What changed before the question is always in the answer.
        for i in 0..20 {
            std::thread::scope(|scope| {
                let other = scope.spawn(|| ask(Untracked::Files));
                let file = format!("c{i}.txt");
                std::fs::write(dir.path().join(&file), "x").unwrap();
                assert!(ask(Untracked::Files).contains(&file));
                other.join().unwrap();
            });
        }
    }
    use tempfile::TempDir;

    /// Fresh repository with an initial commit on `main` and a local signature.
    fn init_repo() -> (TempDir, git2::Repository) {
        let dir = TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        {
            let mut cfg = repo.config().unwrap();
            cfg.set_str("user.name", "Test").unwrap();
            cfg.set_str("user.email", "test@example.com").unwrap();
        }
        repo.set_head("refs/heads/main").unwrap();
        let sig = repo.signature().unwrap();
        let tree_oid = {
            let mut index = repo.index().unwrap();
            index.write_tree().unwrap()
        };
        {
            let tree = repo.find_tree(tree_oid).unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "initial", &tree, &[])
                .unwrap();
        }
        (dir, repo)
    }

    #[tokio::test]
    async fn get_status_reflects_head_switched_after_open() {
        let (dir, repo) = init_repo();
        let state = RepositoryState::new();

        let initial = state.open(dir.path().to_path_buf()).await.unwrap();
        assert_eq!(initial.branch_name, "main");

        // Branch switch after the repository was opened (gitflow start, or an
        // external `git checkout -b` from a terminal).
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        repo.branch("feature/payments", &head, false).unwrap();
        repo.set_head("refs/heads/feature/payments").unwrap();

        // The state stores only the path and re-reads HEAD on every call, so
        // the status must not be cached.
        let status = state.get_status().await.unwrap();
        assert_eq!(status.branch_name, "feature/payments");
    }
}

#[cfg(test)]
mod open_tests {
    use super::*;
    use crate::gitflow::test_support::init_repo;

    #[tokio::test]
    async fn an_empty_repository_reports_its_real_branch_name() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        repo.set_head("refs/heads/trunk").unwrap();
        let status = RepositoryState::new().open(dir.path().to_path_buf()).await.unwrap();
        assert_eq!(status.branch_name, "trunk");
    }

    #[tokio::test]
    async fn a_repository_that_fails_to_open_does_not_replace_the_current_one() {
        let (dir, _repo) = init_repo();
        let bare = tempfile::TempDir::new().unwrap();
        git2::Repository::init_bare(bare.path()).unwrap();
        let state = RepositoryState::new();
        state.open(dir.path().to_path_buf()).await.unwrap();

        state.open(bare.path().to_path_buf()).await.unwrap_err();
        assert_eq!(state.get_path().await.as_deref(), Some(dir.path()));
    }
}

#[cfg(test)]
mod index_lock_tests {
    use super::*;
    use crate::gitflow::test_support::{commit_file, init_repo};

    #[test]
    fn an_edit_in_the_same_second_as_the_index_stays_visible_to_git() {
        let (dir, repo) = init_repo();
        for name in ["edited.txt", "clean.txt"] {
            commit_file(&repo, name, "aaa\n", name);
        }
        // The state git sees after a same-size edit within the second: the
        // times it can compare are equal.
        let index = repo.index().unwrap();
        let written = index.path().unwrap().metadata().unwrap().modified().unwrap();
        std::fs::write(dir.path().join("edited.txt"), "bbb\n").unwrap();
        let mut index = repo.index().unwrap();
        for name in ["edited.txt", "clean.txt"] {
            let file = std::fs::File::options().write(true).open(dir.path().join(name)).unwrap();
            file.set_modified(written).unwrap();
            let secs = written.duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i32;
            let mut entry = index.get_path(Path::new(name), 0).unwrap();
            entry.mtime = git2::IndexTime::new(secs, 0);
            index.add(&entry).unwrap();
        }
        index.write().unwrap();
        let file = std::fs::File::options().write(true).open(repo.path().join("index")).unwrap();
        file.set_modified(written).unwrap();
        // Windows cannot replace a file that is open.
        drop(file);

        let repo = git2::Repository::open(dir.path()).unwrap();
        unhide_racy_edits(&repo).unwrap();

        let size = |name| repo.index().unwrap().get_path(Path::new(name), 0).unwrap().file_size;
        assert_eq!((size("edited.txt"), size("clean.txt")), (0, 4));
    }

    /// The prompt of a shell runs `git status`, which locks the index.
    #[test]
    fn a_lock_that_another_git_holds_for_a_moment_is_waited_for() {
        let (dir, repo) = init_repo();
        std::fs::write(dir.path().join("a"), "a\n").unwrap();
        let while_locked = |file: &str, action: &dyn Fn()| {
            let lock = repo.path().join(file);
            std::fs::write(&lock, "").unwrap();
            let release = std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(100));
                std::fs::remove_file(lock).unwrap();
            });
            action();
            release.join().unwrap();
        };
        while_locked("index.lock", &|| crate::git::staging::stage_paths(&repo, &["a"]).unwrap());
        while_locked("refs/heads/main.lock", &|| {
            crate::git::commit::create_commit_in_repo(&repo, "a", false).unwrap();
        });
        assert!(file_statuses(&repo, Untracked::Files).unwrap().is_empty());
    }

    /// Only macOS finds the file under both names.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_file_committed_with_separate_accents_is_not_deleted() {
        let (dir, repo) = init_repo();
        repo.config().unwrap().set_bool("core.precomposeunicode", false).unwrap();
        for name in ["cafe\u{301}", "the\u{301}"] {
            commit_file(&repo, name, "a\n", name);
        }
        let repo = git2::Repository::open(dir.path()).unwrap();
        repo.config().unwrap().set_bool("core.precomposeunicode", true).unwrap();
        std::fs::write(dir.path().join("the\u{301}"), "edited\n").unwrap();

        let files = file_statuses(&repo, Untracked::No).unwrap();

        assert_eq!(files, [("the\u{301}".to_string(), git2::Status::WT_MODIFIED)]);
        let mut opts = git2::DiffOptions::new();
        opts.pathspec("the\u{301}").unwrap();
        let diff = crate::git::diff::workdir_diff(&repo, "the\u{301}", &mut opts, 3).unwrap();
        assert_eq!(diff.deltas().next().unwrap().status(), git2::Delta::Modified);
    }

    /// macOS refuses such a name on disk, but not in what others committed.
    #[cfg(unix)]
    #[test]
    fn a_name_that_is_not_utf8_can_be_listed_staged_and_unstaged() {
        use crate::git::staging::{stage_all_in_repo, stage_paths, unstage_paths};
        use std::os::unix::ffi::OsStrExt;
        let (_dir, repo) = init_repo();
        commit_file(&repo, "a", "a\n", "a");
        let name = Path::new(std::ffi::OsStr::from_bytes(b"caf\xe9"));
        let mut index = repo.index().unwrap();
        let mut entry = index.get_path(Path::new("a"), 0).unwrap();
        entry.path = b"caf\xe9".to_vec();
        index.add(&entry).unwrap();
        index.write().unwrap();
        commit_file(&repo, "b", "b\n", "b");
        let status = || file_statuses(&repo, Untracked::Files).unwrap();
        let listed = |status| vec![("caf\u{FFFD}".to_string(), status)];
        assert_eq!(status(), listed(git2::Status::WT_DELETED));

        stage_paths(&repo, &["caf\u{FFFD}"]).unwrap();
        assert_eq!(status(), listed(git2::Status::INDEX_DELETED));

        unstage_paths(&repo, &["caf\u{FFFD}"]).unwrap();
        assert_eq!(status(), listed(git2::Status::WT_DELETED));
        assert!(repo.index().unwrap().get_path(name, 0).is_some());

        stage_all_in_repo(&repo).unwrap();
        assert_eq!(status(), listed(git2::Status::INDEX_DELETED));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_may_not_be_read_does_not_hide_the_other_changes() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = init_repo();
        for name in ["secret", "edited", "gone"] {
            commit_file(&repo, name, "a\n", name);
        }
        let names = ["staged", "new"].map(|name| dir.path().join(name));
        names.iter().for_each(|path| std::fs::write(path, "n\n").unwrap());
        crate::gitflow::test_support::stage_file(&repo, "staged");
        std::fs::write(dir.path().join("edited"), "edited\n").unwrap();
        std::fs::remove_file(dir.path().join("gone")).unwrap();
        let mode = std::fs::Permissions::from_mode(0o0);
        std::fs::set_permissions(dir.path().join("secret"), mode).unwrap();
        if std::fs::read(dir.path().join("secret")).is_ok() {
            return; // root may read everything
        }

        let mut files = file_statuses(&repo, Untracked::Files).unwrap();

        files.sort();
        let file = |name: &str, status| (name.to_string(), status);
        assert_eq!(files, [
            file("edited", git2::Status::WT_MODIFIED),
            file("gone", git2::Status::WT_DELETED),
            file("new", git2::Status::WT_NEW),
            file("secret", git2::Status::WT_MODIFIED),
            file("staged", git2::Status::INDEX_NEW),
        ]);
    }

    #[test]
    fn looking_at_changes_does_not_write_the_index() {
        let (dir, repo) = init_repo();
        commit_file(&repo, "Readme.md", "a\n", "a");
        commit_file(&repo, "touched.txt", "b\n", "b");
        std::fs::rename(dir.path().join("Readme.md"), dir.path().join("README.md")).unwrap();
        std::fs::File::options()
            .write(true)
            .open(dir.path().join("touched.txt"))
            .and_then(|file| file.set_modified(std::time::UNIX_EPOCH))
            .unwrap();
        let index = || std::fs::read(repo.path().join("index")).unwrap();
        let before = index();

        for _ in 0..2 {
            let repo = git2::Repository::open(dir.path()).unwrap();
            file_statuses(&repo, Untracked::Files).unwrap();
            let mut opts = crate::git::diff::file_diff_options("touched.txt").unwrap();
            repo.diff_index_to_workdir(None, Some(&mut opts)).unwrap();
        }
        assert!(before == index());
    }

    #[tokio::test]
    async fn concurrent_index_updates_are_all_kept() {
        let (dir, _repo) = init_repo();
        let state = RepositoryState::new();
        state.open(dir.path().to_path_buf()).await.unwrap();

        let mut tasks = Vec::new();
        for i in 0..20 {
            let name = format!("file{i}");
            std::fs::write(dir.path().join(&name), "x").unwrap();
            let state = RepositoryState {
                current_path: state.current_path.clone(),
            };
            tasks.push(tokio::spawn(async move {
                state
                    .with_index(move |repo| {
                        let mut index = repo.index()?;
                        index.add_path(Path::new(&name))?;
                        index.write()?;
                        Ok::<_, GitError>(())
                    })
                    .await
            }));
        }
        for task in tasks {
            task.await.unwrap().unwrap();
        }
        let index = git2::Index::open(&dir.path().join(".git/index")).unwrap();
        assert_eq!(index.len(), 20);
    }
}

#[cfg(test)]
mod merge_state_tests {
    use super::*;
    use crate::gitflow::test_support::{checkout, commit_file, create_and_checkout, init_repo};

    /// Start a merge of `topic` into `main` where both sides edited `shared.txt`,
    /// leaving the repository in the Merge state with a conflicted index.
    fn start_conflicting_merge(repo: &git2::Repository) {
        commit_file(repo, "shared.txt", "base\n", "base");
        create_and_checkout(repo, "topic");
        let topic_oid = commit_file(repo, "shared.txt", "topic\n", "topic edit");
        checkout(repo, "main");
        commit_file(repo, "shared.txt", "main\n", "main edit");
        let annotated = repo.find_annotated_commit(topic_oid).unwrap();
        repo.merge(&[&annotated], None, None).unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Merge);
    }

    #[tokio::test]
    async fn status_reports_merge_in_progress_with_branch_and_message() {
        let (dir, repo) = init_repo();
        start_conflicting_merge(&repo);
        std::fs::write(repo.path().join("MERGE_MSG"), "Merge branch 'topic'\n").unwrap();

        let state = RepositoryState::new();
        let status = state.open(dir.path().to_path_buf()).await.unwrap();

        assert!(status.merge_in_progress);
        assert_eq!(status.merge_head_branch.as_deref(), Some("topic"));
        assert_eq!(status.merge_message.as_deref(), Some("Merge branch 'topic'"));
    }

    #[tokio::test]
    async fn status_has_no_merge_fields_when_clean() {
        let (dir, _repo) = init_repo();

        let state = RepositoryState::new();
        let status = state.open(dir.path().to_path_buf()).await.unwrap();

        assert!(!status.merge_in_progress);
        assert!(status.merge_head_branch.is_none());
        assert!(status.merge_message.is_none());
        assert!(!status.cherry_pick_in_progress);
        assert!(!status.revert_in_progress);
        assert!(status.sequencer_head.is_none());
    }

    #[tokio::test]
    async fn status_reports_cherry_pick_in_progress_with_head_and_message() {
        let (dir, repo) = init_repo();
        create_and_checkout(&repo, "topic");
        let picked = commit_file(&repo, "picked.txt", "picked\n", "picked commit");
        checkout(&repo, "main");
        repo.cherrypick(&repo.find_commit(picked).unwrap(), None)
            .unwrap();
        // Simulate the sequencer of a multi-commit `git cherry-pick a..b`.
        std::fs::create_dir_all(repo.path().join("sequencer")).unwrap();
        std::fs::write(
            repo.path().join("sequencer").join("todo"),
            format!("pick {picked:.7} picked commit\npick 0000000 next\n"),
        )
        .unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::CherryPickSequence);

        let state = RepositoryState::new();
        let status = state.open(dir.path().to_path_buf()).await.unwrap();

        assert!(status.cherry_pick_in_progress);
        assert!(!status.revert_in_progress);
        assert!(!status.merge_in_progress);
        assert_eq!(status.sequencer_head.as_deref(), Some(&format!("{picked:.7}")[..]));
        assert_eq!(status.merge_message.as_deref(), Some("picked commit"));
    }

    #[tokio::test]
    async fn status_reports_revert_in_progress_with_head_and_message() {
        let (dir, repo) = init_repo();
        let reverted = commit_file(&repo, "a.txt", "a\n", "add a");
        repo.revert(&repo.find_commit(reverted).unwrap(), None)
            .unwrap();
        assert_eq!(repo.state(), git2::RepositoryState::Revert);

        let state = RepositoryState::new();
        let status = state.open(dir.path().to_path_buf()).await.unwrap();

        assert!(status.revert_in_progress);
        assert!(!status.cherry_pick_in_progress);
        assert_eq!(status.sequencer_head.as_deref(), Some(&format!("{reverted:.7}")[..]));
        let message = status.merge_message.expect("MERGE_MSG prefill");
        assert!(message.starts_with("Revert \"add a\""), "got {message:?}");
        assert!(message.contains(&reverted.to_string()), "got {message:?}");
    }

    #[test]
    fn merge_head_label_falls_back_to_short_oid_without_branch() {
        let (_dir, repo) = init_repo();
        start_conflicting_merge(&repo);
        // Delete the branch so nothing points at MERGE_HEAD any more.
        let topic_oid = merge_head_oids(&repo).unwrap()[0];
        repo.find_branch("topic", git2::BranchType::Local)
            .unwrap()
            .delete()
            .unwrap();

        assert_eq!(merge_head_label(&repo), Some(format!("{:.7}", topic_oid)));
    }
}
