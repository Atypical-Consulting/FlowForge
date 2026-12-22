use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Runtime};

use crate::git::error::GitError;

/// Delay used to coalesce bursts of filesystem events into a single batch (PERF-05).
pub const DEBOUNCE_DELAY: Duration = Duration::from_millis(500);

/// Global watcher state - one watcher per app instance
pub struct WatcherState {
    watcher: Option<RepositoryWatcher>,
    watched_path: Option<PathBuf>,
}

impl WatcherState {
    pub fn new() -> Self {
        Self {
            watcher: None,
            watched_path: None,
        }
    }
}

impl Default for WatcherState {
    fn default() -> Self {
        Self::new()
    }
}

/// Event emitted when repository files change
#[derive(Clone, serde::Serialize)]
pub struct FileChangeEvent {
    pub paths: Vec<String>,
}

/// Decide whether an event kind describes an actual change to the file system.
///
/// `notify`'s inotify backend subscribes to `IN_OPEN` / `IN_CLOSE`, so every
/// read of `.git/HEAD` or `.git/refs/**` performed by libgit2 (branch listing,
/// status polling, ...) surfaces as `EventKind::Access`. Forwarding those would
/// make the frontend refresh, which reads the refs again, which emits another
/// event: a self-sustaining loop. Only creates, modifies (data, metadata and
/// renames) and removes are real changes.
///
/// `Any` and `Other` are kept: backends use them when they cannot classify an
/// event (and inotify reports a queue overflow as `Other` + rescan), so the
/// only safe assumption is that something changed.
pub fn is_change_event(kind: &EventKind) -> bool {
    match kind {
        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => true,
        EventKind::Any | EventKind::Other => true,
        EventKind::Access(_) => false,
    }
}

/// Decide whether a changed path should be forwarded to the frontend.
///
/// Working-tree paths are always relevant. Inside `.git`, most writes are
/// internal bookkeeping produced by the app's own operations (index updates,
/// reflogs, objects, lock files) and would emit spurious `repository-changed`
/// events, so they are dropped. The exceptions are the files that carry a
/// branch switch, creation or deletion — `HEAD`, `packed-refs` and anything
/// under `refs/` — and `config`, which the UI must pick up even when the change happened
/// outside the app (e.g. `git checkout` from a terminal).
pub fn is_relevant_path(path: &Path) -> bool {
    let components: Vec<&std::ffi::OsStr> = path.components().map(|c| c.as_os_str()).collect();

    let Some(git_idx) = components.iter().position(|c| *c == ".git") else {
        // Working tree file
        return true;
    };

    is_relevant_git_file(&components[git_idx + 1..])
}

/// [`is_relevant_path`] for a path given relative to its git directory.
fn is_relevant_git_file(inside_git: &[&std::ffi::OsStr]) -> bool {
    let Some(first) = inside_git.first() else {
        // The `.git` directory itself
        return false;
    };

    // Lock files are transient (`HEAD.lock`, `refs/heads/x.lock`, ...)
    if inside_git
        .last()
        .and_then(|c| c.to_str())
        .is_some_and(|name| name.ends_with(".lock"))
    {
        return false;
    }

    match first.to_str() {
        // `config` names the remotes and the upstream of each branch.
        Some("HEAD" | "packed-refs" | "config") => inside_git.len() == 1,
        Some("refs") => true,
        _ => false,
    }
}

/// Git directories that lie outside the working tree at `root`: the working
/// tree of a linked worktree or a submodule only holds a `.git` *file*, and its
/// HEAD and refs live elsewhere. The more specific directory comes first.
fn external_git_dirs(root: &Path) -> Vec<PathBuf> {
    if !root.join(".git").is_file() {
        return Vec::new();
    }
    let Ok(repo) = git2::Repository::open(root) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = [repo.path(), repo.commondir()]
        .iter()
        // Events carry canonical paths.
        .filter_map(|dir| dir.canonicalize().ok())
        .collect();
    dirs.dedup();
    dirs
}

/// Extract the paths of a raw `notify` event that should reach the frontend.
///
/// Combines [`is_change_event`] and [`is_relevant_path`]. When the backend
/// signals that events were lost (`Flag::Rescan`, e.g. an inotify queue
/// overflow) the event carries no paths, so the watched root is reported
/// instead, with its `.git`: anything may have changed, the branch included.
/// The same goes for the root itself, another folder may have taken its place.
pub fn relevant_paths(event: &Event, root: &Path, git_dirs: &[PathBuf]) -> Vec<PathBuf> {
    if !is_change_event(&event.kind) {
        return Vec::new();
    }

    if event.need_rescan() || event.paths.iter().any(|path| path == root) {
        return vec![root.to_path_buf(), root.join(".git")];
    }

    event
        .paths
        .iter()
        .filter(|path| {
            match git_dirs.iter().find_map(|dir| path.strip_prefix(dir).ok()) {
                Some(inside) => {
                    let inside: Vec<_> = inside.components().map(|c| c.as_os_str()).collect();
                    is_relevant_git_file(&inside)
                }
                None => is_relevant_path(path),
            }
        })
        .cloned()
        .collect()
}

/// Callback receiving one coalesced batch of changed paths.
type BatchSink = Box<dyn Fn(Vec<PathBuf>) + Send + 'static>;

/// Recursive filesystem watcher that filters raw `notify` events and delivers
/// the relevant paths in debounced batches.
///
/// Independent of Tauri so it can be exercised in tests: the sink is an
/// arbitrary callback.
pub struct RepositoryWatcher {
    // Dropping the watcher drops its event handler and therefore the sender
    // side of the channel, which terminates the debounce thread.
    watcher: Arc<Mutex<RecommendedWatcher>>,
}

impl RepositoryWatcher {
    pub fn new(
        root: PathBuf,
        delay: Duration,
        sink: impl Fn(Vec<PathBuf>) + Send + 'static,
    ) -> Result<Self, notify::Error> {
        let (tx, rx) = mpsc::channel::<PathBuf>();
        let sink: BatchSink = Box::new(sink);

        let handler_root = root.clone();
        let git_dirs = external_git_dirs(&root);
        let handler_git_dirs = git_dirs.clone();
        let mut watcher = RecommendedWatcher::new(
            move |result: Result<Event, notify::Error>| match result {
                Ok(event) => forward_event(&tx, &event, &handler_root, &handler_git_dirs),
                Err(e) => {
                    eprintln!("Watcher error: {:?}", e);
                    // The watch has ended: the folder was replaced too quickly to see.
                    if cfg!(windows) {
                        let _ = tx.send(handler_root.clone());
                    }
                }
            },
            Config::default(),
        )?;

        watcher.watch(&root, RecursiveMode::Recursive)?;
        for dir in &git_dirs {
            // Not recursive: `objects` alone can hold thousands of directories.
            watcher.watch(dir, RecursiveMode::NonRecursive)?;
            let refs = dir.join("refs");
            if refs.is_dir() {
                watcher.watch(&refs, RecursiveMode::Recursive)?;
            }
        }

        let watcher = Arc::new(Mutex::new(watcher));
        let weak = Arc::downgrade(&watcher);
        thread::Builder::new()
            .name("repository-watcher-debounce".into())
            .spawn(move || run_debounce_loop(rx, delay, sink, &root, || watch_again(&weak, &root)))
            .map_err(|e| notify::Error::generic(&e.to_string()))?;

        Ok(Self { watcher })
    }

    pub fn unwatch(&mut self, root: &Path) -> Result<(), notify::Error> {
        self.watcher.lock().unwrap_or_else(|e| e.into_inner()).unwatch(root)
    }
}

/// Watch the folder that is at `root` now: Linux and Windows go on watching the
/// one that was there, deleted or moved away. Returns whether there is one.
fn watch_again(watcher: &Weak<Mutex<RecommendedWatcher>>, root: &Path) -> bool {
    if cfg!(target_os = "macos") {
        return true; // watches paths
    }
    let Some(watcher) = watcher.upgrade() else { return true };
    let mut watcher = watcher.lock().unwrap_or_else(|e| e.into_inner());
    let _ = watcher.unwatch(root);
    root.is_dir() && watcher.watch(root, RecursiveMode::Recursive).is_ok()
}

fn forward_event(tx: &Sender<PathBuf>, event: &Event, root: &Path, git_dirs: &[PathBuf]) {
    for path in relevant_paths(event, root, git_dirs) {
        // A send error only means the debounce thread is gone (shutdown).
        if tx.send(path).is_err() {
            return;
        }
    }
}

/// How often to look whether a folder that is gone has come back.
const RETURN_DELAY: Duration = Duration::from_secs(1);

/// Collect paths for `delay` after the first one arrives, then deliver the
/// deduplicated batch. Exits when the sender side is dropped. When something
/// happened to `root` itself, calls `watch_again` until it returns true.
fn run_debounce_loop(
    rx: Receiver<PathBuf>,
    delay: Duration,
    sink: BatchSink,
    root: &Path,
    watch_again: impl Fn() -> bool,
) {
    let mut lost = false;
    loop {
        let mut batch = BTreeSet::new();
        let first = if lost {
            rx.recv_timeout(RETURN_DELAY)
        } else {
            rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        match first {
            Ok(first) => batch.insert(first),
            Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {
                lost = !watch_again();
                if !lost {
                    // Nobody saw what happened meanwhile.
                    sink(vec![root.to_path_buf(), root.join(".git")]);
                }
                continue;
            }
        };

        let deadline = Instant::now() + delay;
        loop {
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            match rx.recv_timeout(deadline - now) {
                Ok(path) => {
                    batch.insert(path);
                }
                Err(RecvTimeoutError::Timeout) => break,
                // Watcher stopped: the repository is being closed, drop the batch.
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }

        lost |= batch.contains(root) && !watch_again();
        sink(batch.into_iter().collect());
    }
}

/// Start watching a repository directory for changes.
/// Debounces events with 500ms delay as per PERF-05.
pub fn start_watching<R: Runtime>(
    state: &mut WatcherState,
    repo_path: PathBuf,
    app_handle: AppHandle<R>,
) -> Result<(), GitError> {
    // Stop any existing watcher first
    stop_watching(state);

    let watcher = RepositoryWatcher::new(repo_path.clone(), DEBOUNCE_DELAY, move |paths| {
        let paths = paths
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();
        // Emit event to frontend
        let _ = app_handle.emit("repository-changed", FileChangeEvent { paths });
    })
    .map_err(|e| GitError::Internal(format!("Failed to watch path: {}", e)))?;

    state.watcher = Some(watcher);
    state.watched_path = Some(repo_path);

    Ok(())
}

/// Stop watching the current repository.
pub fn stop_watching(state: &mut WatcherState) {
    if let (Some(mut watcher), Some(path)) = (state.watcher.take(), state.watched_path.take()) {
        let _ = watcher.unwatch(&path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::event::{
        AccessKind, AccessMode, CreateKind, DataChange, MetadataKind, ModifyKind, RemoveKind,
        RenameMode,
    };

    fn p(s: &str) -> PathBuf {
        PathBuf::from(s)
    }

    #[test]
    fn working_tree_paths_are_relevant() {
        assert!(is_relevant_path(&p("/repo/src/main.rs")));
        assert!(is_relevant_path(&p("/repo/README.md")));
        // A directory merely named like git metadata is still working tree
        assert!(is_relevant_path(&p("/repo/docs/.gitignore")));
    }

    #[test]
    fn head_and_refs_changes_are_relevant() {
        // External `git checkout` / gitflow start rewrite HEAD
        assert!(is_relevant_path(&p("/repo/.git/HEAD")));
        // Branch create/delete/update
        assert!(is_relevant_path(&p("/repo/.git/refs/heads/feature/payments")));
        assert!(is_relevant_path(&p("/repo/.git/refs/heads/develop")));
        // Fetch, tags, stash
        assert!(is_relevant_path(&p("/repo/.git/refs/remotes/origin/main")));
        assert!(is_relevant_path(&p("/repo/.git/refs/tags/v1.0.0")));
        assert!(is_relevant_path(&p("/repo/.git/refs/stash")));
        // `git pack-refs` / gc rewrite packed-refs
        assert!(is_relevant_path(&p("/repo/.git/packed-refs")));
        assert!(is_relevant_path(&p("/repo/.git/config")));
    }

    #[test]
    fn internal_git_writes_are_ignored() {
        assert!(!is_relevant_path(&p("/repo/.git")));
        assert!(!is_relevant_path(&p("/repo/.git/index")));
        assert!(!is_relevant_path(&p("/repo/.git/logs/HEAD")));
        assert!(!is_relevant_path(&p("/repo/.git/logs/refs/heads/main")));
        assert!(!is_relevant_path(&p("/repo/.git/objects/ab/cdef")));
        assert!(!is_relevant_path(&p("/repo/.git/ORIG_HEAD")));
        assert!(!is_relevant_path(&p("/repo/.git/FETCH_HEAD")));
        assert!(!is_relevant_path(&p("/repo/.git/modules/sub/config")));
    }

    #[test]
    fn lock_files_are_ignored() {
        assert!(!is_relevant_path(&p("/repo/.git/HEAD.lock")));
        assert!(!is_relevant_path(&p("/repo/.git/refs/heads/main.lock")));
        assert!(!is_relevant_path(&p("/repo/.git/packed-refs.lock")));
    }

    #[test]
    fn access_events_are_not_changes() {
        // What libgit2 produces when it merely reads HEAD / refs
        assert!(!is_change_event(&EventKind::Access(AccessKind::Open(
            AccessMode::Any
        ))));
        assert!(!is_change_event(&EventKind::Access(AccessKind::Open(
            AccessMode::Read
        ))));
        assert!(!is_change_event(&EventKind::Access(AccessKind::Close(
            AccessMode::Read
        ))));
        assert!(!is_change_event(&EventKind::Access(AccessKind::Read)));
        // CLOSE_WRITE always follows a MODIFY, so it adds nothing
        assert!(!is_change_event(&EventKind::Access(AccessKind::Close(
            AccessMode::Write
        ))));
        assert!(!is_change_event(&EventKind::Access(AccessKind::Any)));
    }

    #[test]
    fn create_modify_remove_events_are_changes() {
        assert!(is_change_event(&EventKind::Create(CreateKind::File)));
        assert!(is_change_event(&EventKind::Create(CreateKind::Folder)));
        assert!(is_change_event(&EventKind::Create(CreateKind::Any)));
        assert!(is_change_event(&EventKind::Modify(ModifyKind::Data(
            DataChange::Any
        ))));
        assert!(is_change_event(&EventKind::Modify(ModifyKind::Metadata(
            MetadataKind::Any
        ))));
        assert!(is_change_event(&EventKind::Modify(ModifyKind::Name(
            RenameMode::From
        ))));
        assert!(is_change_event(&EventKind::Modify(ModifyKind::Name(
            RenameMode::To
        ))));
        assert!(is_change_event(&EventKind::Modify(ModifyKind::Any)));
        assert!(is_change_event(&EventKind::Remove(RemoveKind::File)));
        assert!(is_change_event(&EventKind::Remove(RemoveKind::Any)));
    }

    #[test]
    fn unclassified_events_are_treated_as_changes() {
        assert!(is_change_event(&EventKind::Any));
        assert!(is_change_event(&EventKind::Other));
    }

    #[test]
    fn relevant_paths_drops_access_events_even_on_relevant_paths() {
        let event = Event::new(EventKind::Access(AccessKind::Open(AccessMode::Any)))
            .add_path(p("/repo/.git/HEAD"))
            .add_path(p("/repo/src/main.rs"));
        assert!(relevant_paths(&event, &p("/repo"), &[]).is_empty());
    }

    #[test]
    fn relevant_paths_applies_path_filter_to_change_events() {
        let event = Event::new(EventKind::Modify(ModifyKind::Data(DataChange::Any)))
            .add_path(p("/repo/.git/HEAD"))
            .add_path(p("/repo/.git/index"))
            .add_path(p("/repo/src/main.rs"));
        assert_eq!(
            relevant_paths(&event, &p("/repo"), &[]),
            vec![p("/repo/.git/HEAD"), p("/repo/src/main.rs")]
        );
    }

    #[test]
    fn a_rescan_or_another_folder_in_place_of_the_root_may_change_the_branch() {
        // inotify queue overflow: kind Other, no paths, rescan flag
        let event = Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan);
        assert_eq!(relevant_paths(&event, &p("/repo"), &[]), vec![p("/repo"), p("/repo/.git")]);

        // `mv repo old && mv new repo`
        let event = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Any)))
            .add_path(p("/repo"));
        assert_eq!(relevant_paths(&event, &p("/repo"), &[]), vec![p("/repo"), p("/repo/.git")]);
    }

    #[test]
    fn debounce_loop_coalesces_a_burst_and_deduplicates() {
        let (tx, rx) = mpsc::channel();
        let (out_tx, out_rx) = mpsc::channel();
        let handle = thread::spawn(move || {
            run_debounce_loop(
                rx,
                Duration::from_millis(50),
                Box::new(move |batch| {
                    let _ = out_tx.send(batch);
                }),
                &p("/repo"),
                || true,
            )
        });

        // A commit touches these within a few milliseconds
        tx.send(p("/repo/.git/refs/heads/main")).unwrap();
        tx.send(p("/repo/.git/HEAD")).unwrap();
        tx.send(p("/repo/.git/refs/heads/main")).unwrap();

        let batch = out_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("one batch should be delivered");
        assert_eq!(batch, vec![p("/repo/.git/HEAD"), p("/repo/.git/refs/heads/main")]);
        assert!(
            out_rx.recv_timeout(Duration::from_millis(150)).is_err(),
            "a single burst must produce a single batch"
        );

        drop(tx);
        handle.join().unwrap();
    }

    // Integration tests against the real backend. They rely on the platform
    // watcher reporting a read-open as `Access` (inotify on Linux) and are
    // timing sensitive by nature, so the debounce delay is kept short.
    mod integration {
        use super::*;

        const DELAY: Duration = Duration::from_millis(100);

        fn watch(root: &Path) -> (RepositoryWatcher, Receiver<Vec<PathBuf>>) {
            let (tx, rx) = mpsc::channel();
            let watcher = RepositoryWatcher::new(root.to_path_buf(), DELAY, move |batch| {
                let _ = tx.send(batch);
            })
            .expect("watcher should start");
            // Let the backend settle before producing events. FSEvents also
            // reports what happened just before the watch started.
            while rx.recv_timeout(Duration::from_millis(500)).is_ok() {}
            (watcher, rx)
        }

        fn assert_quiet(rx: &Receiver<Vec<PathBuf>>, what: &str) {
            match rx.recv_timeout(DELAY * 4) {
                Ok(batch) => panic!("{what} must not emit, but got {batch:?}"),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => panic!("watcher died"),
            }
        }

        fn next_batch(rx: &Receiver<Vec<PathBuf>>) -> Vec<PathBuf> {
            rx.recv_timeout(Duration::from_secs(15))
                .expect("a batch should be delivered")
        }

        #[test]
        fn reading_a_file_does_not_emit_but_writing_does() {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("tracked.txt");
            std::fs::write(&file, "initial").unwrap();

            let (_watcher, rx) = watch(dir.path());

            // Read-open, like libgit2 reading HEAD / refs
            let _ = std::fs::read(&file).unwrap();
            assert_quiet(&rx, "a read");

            std::fs::write(&file, "changed").unwrap();
            let batch = next_batch(&rx);
            assert!(
                batch.iter().any(|p| p.ends_with("tracked.txt")),
                "unexpected batch {batch:?}"
            );
        }

        #[test]
        fn git_ref_reads_are_ignored_and_a_commit_is_noticed() {
            let dir = tempfile::tempdir().unwrap();
            let git = dir.path().join(".git");
            std::fs::create_dir_all(git.join("refs/heads")).unwrap();
            std::fs::write(git.join("HEAD"), "ref: refs/heads/main\n").unwrap();
            std::fs::write(git.join("refs/heads/main"), "aaaa\n").unwrap();
            std::fs::write(git.join("index"), "index").unwrap();

            let (_watcher, rx) = watch(dir.path());

            // Status polling / branch listing only read the refs
            for _ in 0..20 {
                let _ = std::fs::read(git.join("HEAD")).unwrap();
                let _ = std::fs::read(git.join("refs/heads/main")).unwrap();
            }
            assert_quiet(&rx, "reading HEAD and refs");

            // Internal bookkeeping is filtered by path
            std::fs::write(git.join("index"), "index2").unwrap();
            assert_quiet(&rx, "an index write");

            // A commit rewrites the branch ref, the index and (on checkout) HEAD
            std::fs::write(git.join("refs/heads/main"), "bbbb\n").unwrap();
            std::fs::write(git.join("index"), "index3").unwrap();
            std::fs::write(git.join("HEAD"), "ref: refs/heads/main\n").unwrap();

            let mut batch = next_batch(&rx);
            // The changes may come in separate batches on a busy machine.
            while let Ok(more) = rx.recv_timeout(Duration::from_secs(1)) {
                batch.extend(more);
            }
            assert!(batch.iter().any(|p| p.ends_with(".git/HEAD")), "{batch:?}");
            assert!(
                batch.iter().any(|p| p.ends_with(".git/refs/heads/main")),
                "{batch:?}"
            );
            assert!(
                !batch.iter().any(|p| p.ends_with(".git/index")),
                "{batch:?}"
            );
        }

        #[test]
        fn a_branch_switch_in_a_linked_worktree_is_noticed() {
            let (_dir, repo) = crate::gitflow::test_support::init_repo();
            let parent = tempfile::tempdir().unwrap();
            let path = parent.path().join("linked");
            repo.worktree("linked", &path, None).unwrap();
            let linked = git2::Repository::open(&path).unwrap();
            let head = linked.head().unwrap().peel_to_commit().unwrap();

            let (_watcher, rx) = watch(&path);
            linked.branch("other", &head, false).unwrap();
            linked.set_head("refs/heads/other").unwrap();

            let mut seen = next_batch(&rx);
            // The two changes may come in separate batches on a busy machine.
            while !seen.iter().any(|p| p.ends_with("worktrees/linked/HEAD")) {
                seen.extend(next_batch(&rx));
            }
            assert!(seen.iter().any(|p| p.ends_with("refs/heads/other")), "{seen:?}");
            assert!(!seen.iter().any(|p| p.ends_with("logs/HEAD")), "{seen:?}");
        }

        #[test]
        fn a_folder_that_was_deleted_and_made_again_is_watched() {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().join("repo");
            std::fs::create_dir(&root).unwrap();
            let (_watcher, rx) = watch(&root);

            // With and without the time to notice that it is gone.
            for pause in [DELAY * 3, Duration::ZERO] {
                std::fs::remove_dir_all(&root).unwrap();
                std::thread::sleep(pause);
                std::fs::create_dir(&root).unwrap();
                while rx.recv_timeout(RETURN_DELAY * 2).is_ok() {}

                std::fs::write(root.join("new.txt"), "x").unwrap();
                let batch = next_batch(&rx);
                assert!(batch.iter().any(|p| p.ends_with("new.txt")), "{batch:?}");
            }
        }

        #[test]
        fn stopping_the_watcher_silences_it() {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("tracked.txt");

            let (mut watcher, rx) = watch(dir.path());
            watcher.unwatch(dir.path()).unwrap();
            drop(watcher);

            std::fs::write(&file, "after stop").unwrap();
            if let Ok(batch) = rx.recv_timeout(DELAY * 4) {
                panic!("stopped watcher emitted {batch:?}");
            }
        }
    }
}
