//! Remote operations: push, pull, fetch with progress streaming.
//!
//! Uses Tauri Channels for real-time progress events.
//!
//! The Tauri commands are thin wrappers around `push_branch`, `fetch_remote`
//! and `pull_branch`, which operate on an open `git2::Repository` and report
//! progress through a `ProgressSink`. Keeping the core logic free of Tauri
//! types lets it be exercised directly in unit tests against local repos.

use serde::{Deserialize, Serialize};
use specta::Type;
use specta_typescript::Number;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

use crate::git::askpass::Question;
use crate::git::branch::{ensure_no_operation_in_progress, head_commit};
use crate::git::credentials::create_credentials_callback;
use crate::git::cli::{git_available, run_git, run_hook};
use crate::git::error::GitError;
use crate::git::repository::{lock_index, patiently, unhide_racy_edits};
use crate::git::RepositoryState;
use crate::git::transport::{self, Progress, UNKNOWN_HOST_KEY};

/// Progress events for remote sync operations.
/// Uses tagged enum serialization for frontend type safety.
#[derive(Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum SyncProgress {
    Started {
        operation: String,
    },
    Counting {
        current: u32,
        total: u32,
    },
    Compressing {
        current: u32,
        total: u32,
    },
    Transferring {
        current: u32,
        total: u32,
        #[specta(type = Number)]
        bytes: u64,
    },
    Resolving {
        current: u32,
        total: u32,
    },
    /// To be answered with `answer_question`
    Question {
        id: u32,
        prompt: String,
    },
    Finished {
        operation: String,
    },
    Error {
        message: String,
    },
}

/// Result of a sync operation (push/pull/fetch).
///
/// Every field is derived from what the operation actually did, so the
/// frontend can build self-contained feedback ("Pushed feature/x to origin,
/// 3 commits") without relying on possibly-stale UI state.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub success: bool,
    pub message: String,
    /// Number of commits sent (push) or received (fetch/pull).
    pub commits_transferred: u32,
    /// Name of the remote the operation targeted.
    pub remote: String,
    /// Local branch involved (`None` for fetch, which touches no local branch).
    pub branch: Option<String>,
    /// Remote-tracking refs created or updated by a fetch/pull.
    pub updated_refs: u32,
    /// True when there was nothing to transfer.
    pub up_to_date: bool,
    /// True when this push configured `<remote>/<branch>` as the upstream
    /// of the local branch (first push of a branch).
    pub upstream_set: bool,
}

/// Information about a configured remote.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RemoteInfo {
    pub name: String,
    pub url: String,
    /// The current branch pulls from this remote.
    pub pulls_here: bool,
    /// Git would push the current branch to this remote.
    pub pushes_here: bool,
}

/// Where git pulls the branch checked out from, and where it pushes it to: names
/// of remotes, or addresses.
fn remotes_of_head(repo: &git2::Repository) -> Result<(Option<String>, Option<String>), GitError> {
    let config = repo.config()?.snapshot()?;
    let get = |key: &str| config.get_string(key).ok();
    let head = repo.find_reference("HEAD")?;
    let branch = head.symbolic_target()?.and_then(|name| name.strip_prefix("refs/heads/"));
    let of_branch = |key: &str| get(&format!("branch.{}.{key}", branch?));
    let pull = of_branch("remote");
    let push =
        of_branch("pushRemote").or_else(|| get("remote.pushDefault")).or_else(|| pull.clone());
    Ok((pull, push))
}

/// Not the name of a remote, be it one that was removed.
fn is_address(repo: &git2::Repository, remote: &str) -> bool {
    remote.contains(['/', '\\', ':']) && repo.find_remote(remote).is_err()
}

fn list_remotes(repo: &git2::Repository) -> Result<Vec<RemoteInfo>, GitError> {
    let (pull, push) = remotes_of_head(repo)?;
    let mut result = Vec::new();
    for name in repo.remotes()?.iter().filter_map(Result::ok) {
        if let Ok(remote) = repo.find_remote(name) {
            result.push(RemoteInfo {
                name: name.to_string(),
                url: remote.url().unwrap_or("").to_string(),
                pulls_here: pull.as_deref() == Some(name),
                pushes_here: push.as_deref() == Some(name),
            });
        }
    }
    Ok(result)
}

/// Receiver for progress events. A Tauri `Channel` in production, a no-op
/// closure in tests.
pub type ProgressSink = Arc<dyn Fn(SyncProgress) + Send + Sync>;

/// libgit2 reports every single object: 190,000 events for a 20 MB repository,
/// each of them a message to the window. True at most once per interval.
pub(crate) fn at_most_every(interval: Duration) -> impl FnMut() -> bool {
    let mut last: Option<Instant> = None;
    move || {
        let due = last.is_none_or(|last| last.elapsed() >= interval);
        if due {
            last = Some(Instant::now());
        }
        due
    }
}

pub(crate) const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

fn channel_sink(channel: Channel<SyncProgress>) -> ProgressSink {
    Arc::new(move |event| {
        let _ = channel.send(event);
    })
}

/// Helper to get repository path or return error.
async fn get_repo_path(state: &State<'_, RepositoryState>) -> Result<PathBuf, GitError> {
    state
        .get_path()
        .await
        .ok_or_else(|| GitError::NotFound("No repository open".to_string()))
}

/// What libgit2 reports, in words when it is only "invalid ssh hostkey".
pub(crate) fn transport_message(e: &git2::Error) -> String {
    if e.class() == git2::ErrorClass::Ssh && e.message().to_lowercase().contains("hostkey") {
        UNKNOWN_HOST_KEY.to_string()
    } else {
        e.message().to_string()
    }
}

/// Map a libgit2 transport error to the closest typed `GitError`.
fn map_transport_error(e: git2::Error) -> GitError {
    let message = transport_message(&e);
    let lower = message.to_lowercase();
    match e.class() {
        git2::ErrorClass::Net => GitError::NetworkError(message),
        // A remote that is a folder, on a disk that is not there.
        git2::ErrorClass::Os | git2::ErrorClass::Repository
            if e.code() == git2::ErrorCode::NotFound =>
        {
            GitError::NetworkError(message)
        }
        git2::ErrorClass::Ssh if message == UNKNOWN_HOST_KEY => GitError::OperationFailed(message),
        git2::ErrorClass::Ssh => GitError::AuthenticationFailed(message),
        _ if lower.contains("auth") || lower.contains("credential") => {
            GitError::AuthenticationFailed(message)
        }
        _ => GitError::OperationFailed(message),
    }
}

/// Current branch name and tip, refusing detached HEAD.
fn current_branch(repo: &git2::Repository, verb: &str) -> Result<(String, git2::Oid), GitError> {
    head_commit(repo)?;
    let head = repo.head()?;
    if !head.is_branch() {
        return Err(GitError::OperationFailed(format!(
            "Cannot {}: HEAD is detached. Check out a branch first.",
            verb
        )));
    }
    let name = head
        .shorthand()
        .map_err(|_| GitError::OperationFailed("Cannot determine current branch".to_string()))?
        .to_string();
    let oid = head
        .target()
        .ok_or_else(|| GitError::OperationFailed("Current branch has no commits".to_string()))?;
    Ok((name, oid))
}

/// Tips of every `refs/remotes/<remote>/*` ref.
fn remote_tracking_tips(repo: &git2::Repository, remote_name: &str) -> Vec<git2::Oid> {
    let glob = format!("refs/remotes/{}/*", remote_name);
    repo.references_glob(&glob)
        .map(|refs| {
            refs.filter_map(|r| r.ok())
                .filter_map(|r| r.target())
                .collect()
        })
        .unwrap_or_default()
}

/// Count commits reachable from `tips` but not from any of `hidden`.
fn count_new_commits(
    repo: &git2::Repository,
    tips: &[git2::Oid],
    hidden: &[git2::Oid],
) -> Result<u32, GitError> {
    if tips.is_empty() {
        return Ok(0);
    }
    let mut walk = repo.revwalk()?;
    for tip in tips {
        walk.push(*tip)?;
    }
    for oid in hidden {
        // A hidden oid may not exist locally (e.g. a stale tracking ref);
        // that is harmless for the count, so ignore it.
        let _ = walk.hide(*oid);
    }
    Ok(walk.count() as u32)
}

/// Ask the server whether `branch_name` exists there.
fn remote_has_branch(
    remote: &mut git2::Remote<'_>,
    branch_name: &str,
) -> Result<bool, GitError> {
    let mut callbacks = git2::RemoteCallbacks::new();
    callbacks.credentials(create_credentials_callback());
    let connection = remote
        .connect_auth(git2::Direction::Fetch, Some(callbacks), None)
        .map_err(map_transport_error)?;
    let refname = format!("refs/heads/{}", branch_name);
    let heads = connection.list().map_err(map_transport_error)?;
    Ok(heads.iter().any(|head| head.name() == refname))
}

/// Push the current branch to `remote_name`.
///
/// Reports the number of commits sent (ahead count before the push), sets the
/// upstream on the first push of a branch, and surfaces server-side
/// rejections (non-fast-forward, hooks) as `GitError::PushRejected`.
pub fn push_branch(
    repo: &git2::Repository,
    remote_name: &str,
    progress: ProgressSink,
) -> Result<SyncResult, GitError> {
    // `gh pr checkout` gives the branch of a fork an address, not a remote. The
    // caller only knows remotes, and pushing it to one of those is a mistake.
    let address = remotes_of_head(repo)?.1.filter(|to| is_address(repo, to));
    let remote_name = address.as_deref().unwrap_or(remote_name);
    let mut remote_obj = match &address {
        Some(address) => repo.remote_anonymous(address)?,
        None => repo
            .find_remote(remote_name)
            .map_err(|_| GitError::RemoteNotFound(remote_name.to_string()))?,
    };

    let (branch_name, local_oid) = current_branch(repo, "push")?;
    let mapped = mapped_push_target(&remote_obj, &branch_name);
    let (target, set_upstream) = match &mapped {
        Some(to) => (to.strip_prefix("refs/heads/").unwrap_or(to).to_string(), false),
        None => push_target(repo, remote_name, &branch_name),
    };
    let tracking_name = format!("{}/{}", remote_name, target);

    let remote_oid = repo
        .find_reference(&format!("refs/remotes/{}", tracking_name))
        .ok()
        .and_then(|r| r.target());

    // Work out what we are about to send before touching the network.
    let commits_to_push = match remote_oid {
        Some(remote_oid) => {
            let (ahead, behind) = repo.graph_ahead_behind(local_oid, remote_oid)?;
            if behind > 0 {
                return Err(GitError::PushRejected(format!(
                    "{} has {} commit{} not present on {}",
                    tracking_name,
                    behind,
                    if behind == 1 { "" } else { "s" },
                    branch_name
                )));
            }
            ahead as u32
        }
        // Nothing is known of what is there.
        None if address.is_some() => 0,
        None => count_new_commits(
            repo,
            &[local_oid],
            &remote_tracking_tips(repo, remote_name),
        )?,
    };

    let to = mapped.unwrap_or_else(|| format!("refs/heads/{target}"));
    let refspec = format!("refs/heads/{branch_name}:{to}");
    // The tracking ref may be stale: a branch deleted on the server (typically
    // after its pull request was merged) has to be pushed again.
    let nothing_to_push = if git_available() {
        push_with_git(repo, remote_name, &refspec, &tracking_name, progress)? && !set_upstream
    } else if !set_upstream
        && remote_oid == Some(local_oid)
        && remote_has_branch(&mut remote_obj, &target)?
    {
        true
    } else {
        push_with_libgit2(&mut remote_obj, &refspec, &tracking_name, progress)?;
        false
    };
    if nothing_to_push {
        return Ok(SyncResult {
            success: true,
            message: format!(
                "Nothing to push: {} is up to date with {}",
                branch_name, tracking_name
            ),
            commits_transferred: 0,
            remote: remote_name.to_string(),
            branch: Some(branch_name),
            updated_refs: 0,
            up_to_date: true,
            upstream_set: false,
        });
    }

    // Not `set_upstream`: it wants a remote-tracking ref, which a single-branch
    // clone does not get for a new branch.
    let mut config = repo.config()?;
    let mut track = |key: &str, value: &str| {
        patiently(|| config.set_str(&format!("branch.{branch_name}.{key}"), value)).is_ok()
    };
    let upstream_set = set_upstream
        && track("remote", remote_name)
        && track("merge", &format!("refs/heads/{target}"));

    Ok(SyncResult {
        success: true,
        message: if to.starts_with("refs/heads/") {
            format!("Pushed {branch_name} to {remote_name}")
        } else {
            format!("Pushed {branch_name} to {to} on {remote_name}")
        },
        commits_transferred: commits_to_push,
        remote: remote_name.to_string(),
        branch: Some(branch_name),
        updated_refs: 0,
        up_to_date: false,
        upstream_set,
    })
}

/// Where `remote.<name>.push` sends `branch`, such as `refs/for/main` for a review
/// in Gerrit. None when it does not say, or says the branch of the same name.
fn mapped_push_target(remote: &git2::Remote<'_>, branch: &str) -> Option<String> {
    let refname = format!("refs/heads/{branch}");
    remote
        .refspecs()
        .filter(|spec| spec.direction() == git2::Direction::Push)
        .find_map(|spec| {
            let from = ["HEAD", "@", branch, &refname].into_iter().find(|name| spec.src_matches(name))?;
            let to = spec.transform(from).ok()?.as_str().ok()?.to_string();
            // A refspec without a target means the same name.
            if to == from {
                return None;
            }
            let to = if to.starts_with("refs/") { to } else { format!("refs/heads/{to}") };
            (to != refname).then_some(to)
        })
}

/// Branch of `remote_name` to push `branch` to, and whether to track it.
///
/// Like git, that is the branch of the same name, even when another one is
/// tracked: `topic` started from `origin/main` must not end up on `main`.
/// Tracking then moves along, or pulls would keep coming from the other one.
/// `push.default = upstream` asks for the tracked branch instead.
fn push_target(repo: &git2::Repository, remote_name: &str, branch: &str) -> (String, bool) {
    let refname = format!("refs/heads/{branch}");
    let Ok(remote) = repo.branch_upstream_remote(&refname) else {
        return (branch.to_string(), true);
    };
    if &*remote != remote_name.as_bytes() {
        // Pushing elsewhere (a fork) leaves tracking alone.
        return (branch.to_string(), repo.branch_upstream_name(&refname).is_err());
    }
    let config = repo.config().and_then(|mut config| config.snapshot());
    let get = |key: &str| config.as_ref().ok()?.get_string(key).ok();
    let upstream = get(&format!("branch.{branch}.merge"));
    let upstream = upstream.as_deref().and_then(|name| name.strip_prefix("refs/heads/"));
    let to_upstream = matches!(get("push.default").as_deref(), Some("upstream" | "tracking"));
    match upstream {
        Some(upstream) if to_upstream => (upstream.to_string(), false),
        Some(upstream) => (branch.to_string(), upstream != branch),
        None => (branch.to_string(), true),
    }
}

fn not_up_to_date(tracking_name: &str) -> GitError {
    GitError::PushRejected(format!("{tracking_name} has commits you do not have"))
}

/// Progress of a git command, as sync events.
fn sync_progress(sink: ProgressSink) -> impl FnMut(transport::Progress) {
    move |Progress { phase, current, total, bytes }| {
        sink(match phase {
            "Counting objects" => SyncProgress::Counting { current, total },
            "Compressing objects" => SyncProgress::Compressing { current, total },
            "Resolving deltas" => SyncProgress::Resolving { current, total },
            _ => SyncProgress::Transferring { current, total, bytes },
        });
    }
}

/// Changes to stop every push, pull and fetch started before.
static SYNC_RUN: AtomicU32 = AtomicU32::new(0);

/// Stop the push, pull or fetch in progress; it then fails with "Cancelled".
///
/// ponytail: without git, libgit2 goes on to the end.
#[tauri::command]
pub async fn cancel_sync() -> Result<(), GitError> {
    SYNC_RUN.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

/// Run a git command that talks to a server, until it ends or `cancel_sync`.
fn sync_with_git(
    repo: &git2::Repository,
    args: &[&str],
    progress: ProgressSink,
) -> Result<(bool, String, String), GitError> {
    let run = SYNC_RUN.load(Ordering::SeqCst);
    let cancelled = || SYNC_RUN.load(Ordering::SeqCst) != run;
    let folder = repo.workdir().unwrap_or(repo.path());
    let ask = progress.clone();
    let on_question = move |Question { id, prompt }| ask(SyncProgress::Question { id, prompt });
    let done = transport::run(Some(folder), args, sync_progress(progress), Some(on_question), cancelled)
        .map_err(GitError::OperationFailed)?;
    if !done.0 && cancelled() {
        return Err(GitError::OperationFailed("Cancelled".to_string()));
    }
    Ok(done)
}

/// Push with git. Returns whether the server had everything already.
fn push_with_git(
    repo: &git2::Repository,
    remote_name: &str,
    refspec: &str,
    tracking_name: &str,
    progress: ProgressSink,
) -> Result<bool, GitError> {
    let args = ["push", "--porcelain", "--progress", "--", remote_name, refspec];
    let (pushed, output, said) = sync_with_git(repo, &args, progress)?;
    // One "<flag>\t<from>:<to>\t<summary>" for each address of the remote.
    let refs: Vec<_> = output.lines().filter_map(|line| line.split_once('\t')).collect();
    if pushed {
        return Ok(!refs.is_empty() && refs.iter().all(|(flag, _)| *flag == "="));
    }
    let refused = refs.iter().find(|(flag, _)| *flag == "!").and_then(|(_, rest)| rest.split_once('\t'));
    match refused {
        Some((_, why)) if why.contains("(fetch first)") || why.contains("(non-fast-forward)") => {
            Err(not_up_to_date(tracking_name))
        }
        // A server hook or a protected branch: pulling would not help.
        Some((_, why)) => {
            let said = if said.is_empty() { why } else { &format!("{said}\n{why}") };
            Err(GitError::OperationFailed(format!("{tracking_name} was refused: {said}")))
        }
        // The pre-push hook may write to both.
        None => Err(transport::error(format!("{said}\n{output}").trim())),
    }
}

fn push_with_libgit2(
    remote: &mut git2::Remote<'_>,
    refspec: &str,
    tracking_name: &str,
    progress: ProgressSink,
) -> Result<(), GitError> {
    let rejection: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    let mut callbacks = git2::RemoteCallbacks::new();

    let progress_pack = progress.clone();
    let mut due = at_most_every(PROGRESS_INTERVAL);
    callbacks.pack_progress(move |stage, current, total| {
        if !due() {
            return;
        }
        let (current, total) = (current as u32, total as u32);
        progress_pack(match stage {
            git2::PackBuilderStage::AddingObjects => SyncProgress::Counting { current, total },
            git2::PackBuilderStage::Deltafication => SyncProgress::Compressing { current, total },
        });
    });

    let rejection_sink = rejection.clone();
    callbacks.push_update_reference(move |_refname, status| {
        if let Some(status) = status
            && let Ok(mut slot) = rejection_sink.lock()
        {
            *slot = Some(status.to_string());
        }
        Ok(())
    });

    callbacks.credentials(create_credentials_callback());

    let mut opts = git2::PushOptions::new();
    opts.remote_callbacks(callbacks);

    remote.push(&[refspec], Some(&mut opts)).map_err(|e| {
        let lower = e.message().to_lowercase();
        if e.code() == git2::ErrorCode::NotFastForward || lower.contains("not present locally") {
            not_up_to_date(tracking_name)
        } else {
            map_transport_error(e)
        }
    })?;

    match rejection.lock().ok().and_then(|slot| slot.clone()) {
        None => Ok(()),
        Some(why) if why.contains("non-fast-forward") || why.contains("fetch first") => {
            Err(not_up_to_date(tracking_name))
        }
        // A server hook or a protected branch: pulling would not help.
        Some(why) => Err(GitError::OperationFailed(format!("{tracking_name} was refused: {why}"))),
    }
}

/// Every ref and what it points at, symbolic ones excepted.
fn all_refs(repo: &git2::Repository) -> Result<HashMap<Vec<u8>, git2::Oid>, GitError> {
    let refs = repo.references()?.flatten();
    Ok(refs.filter_map(|r| Some((r.name_bytes().to_vec(), r.target()?))).collect())
}

/// Remote and ref that `branch_name` pulls from, when no ref here follows them:
/// a single-branch clone, a pull request, a fork by its address (`gh pr checkout`)
/// or another local branch. Git fetches these on their own.
fn untracked_source(
    repo: &git2::Repository,
    remote_name: &str,
    branch_name: &str,
) -> Option<(String, String)> {
    let config = repo.config().ok()?.snapshot().ok()?;
    let get = |key: &str| config.get_string(&format!("branch.{branch_name}.{key}")).ok();
    let (remote, merge) = (get("remote")?, get("merge")?);
    let untracked = if remote == remote_name {
        repo.branch_upstream_name(&format!("refs/heads/{branch_name}")).is_err()
    } else {
        // Another remote was asked for, unless this one has no name to ask for.
        remote == "." || is_address(repo, &remote)
    };
    (untracked && git_available()).then_some((remote, merge))
}

fn fetch_with_git(
    repo: &git2::Repository,
    remote_and_refs: &[&str],
    progress: ProgressSink,
) -> Result<(), GitError> {
    let args = [&["fetch", "--progress", "--"], remote_and_refs].concat();
    let (fetched, _, said) = sync_with_git(repo, &args, progress)?;
    if fetched { Ok(()) } else { Err(transport::error(&said)) }
}

fn fetch_with_libgit2(
    repo: &git2::Repository,
    remote_name: &str,
    progress: ProgressSink,
) -> Result<(), GitError> {
    // Its own handle: it is the one that forgets, see below.
    let fetching = git2::Repository::open(repo.path())?;
    let mut remote_obj = fetching.find_remote(remote_name)?;

    let mut callbacks = git2::RemoteCallbacks::new();

    let mut due = at_most_every(PROGRESS_INTERVAL);
    callbacks.transfer_progress(move |stats| {
        if due() {
            progress(SyncProgress::Transferring {
                current: stats.received_objects() as u32,
                total: stats.total_objects() as u32,
                bytes: stats.received_bytes() as u64,
            });
        }
        true
    });

    callbacks.credentials(create_credentials_callback());

    let mut opts = git2::FetchOptions::new();
    opts.remote_callbacks(callbacks);

    // Fetch all branches (empty refspec = default)
    let shallow = repo.commondir().join("shallow");
    let boundary = std::fs::read(&shallow).unwrap_or_default();
    let fetched = remote_obj.fetch(&[] as &[&str], Some(&mut opts), None);
    // From a local folder, libgit2 forgets where the history of a shallow clone
    // stops. Every later walk would then fail on the commits that are not there.
    if !boundary.is_empty() && std::fs::read(&shallow).unwrap_or_default().is_empty() {
        std::fs::write(&shallow, boundary)
            .map_err(|e| GitError::OperationFailed(format!("Cannot write .git/shallow: {e}")))?;
    }
    fetched.map_err(map_transport_error)
}

/// Fetch every branch from `remote_name` without merging.
///
/// Reports how many remote-tracking refs changed and how many commits were
/// new to this repository.
pub fn fetch_remote(
    repo: &git2::Repository,
    remote_name: &str,
    progress: ProgressSink,
) -> Result<SyncResult, GitError> {
    repo.find_remote(remote_name)
        .map_err(|_| GitError::RemoteNotFound(remote_name.to_string()))?;

    let tips_before = remote_tracking_tips(repo, remote_name);
    let refs_before = all_refs(repo)?;

    if git_available() {
        fetch_with_git(repo, &[remote_name], progress)?;
    } else {
        fetch_with_libgit2(repo, remote_name, progress)?;
    }

    let refs = all_refs(repo)?;
    // New tags and pruned branches are changes too, just not updated branches.
    let up_to_date = refs == refs_before;
    let new_tips: Vec<git2::Oid> = refs
        .iter()
        .filter(|(name, tip)| {
            name.starts_with(b"refs/remotes/") && refs_before.get(*name) != Some(tip)
        })
        .map(|(_, tip)| *tip)
        .collect();
    let updated_refs = new_tips.len() as u32;
    let new_commits = count_new_commits(repo, &new_tips, &tips_before)?;

    Ok(SyncResult {
        success: true,
        message: if up_to_date {
            format!("Fetched {}: already up to date", remote_name)
        } else {
            format!("Fetched {}", remote_name)
        },
        commits_transferred: new_commits,
        remote: remote_name.to_string(),
        branch: None,
        updated_refs,
        up_to_date,
        upstream_set: false,
    })
}

/// Remote-tracking ref to pull into `branch_name`: its configured upstream when
/// that lives on `remote_name`, else the branch of the same name.
fn pull_source(repo: &git2::Repository, remote_name: &str, branch_name: &str) -> String {
    let refname = format!("refs/heads/{}", branch_name);
    let on_this_remote = repo
        .branch_upstream_remote(&refname)
        .is_ok_and(|remote| &*remote == remote_name.as_bytes());
    on_this_remote
        .then(|| repo.branch_upstream_name(&refname).ok())
        .flatten()
        .and_then(|name| std::str::from_utf8(&name).ok().map(str::to_string))
        .unwrap_or_else(|| format!("refs/remotes/{}/{}", remote_name, branch_name))
}

/// Name of the branch HEAD points at when it has no commit yet.
fn unborn_branch(repo: &git2::Repository) -> Option<String> {
    match repo.head() {
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => {}
        _ => return None,
    }
    let head = repo.find_reference("HEAD").ok()?;
    let target = head.symbolic_target().ok().flatten()?;
    Some(target.strip_prefix("refs/heads/")?.to_string())
}

fn switched_while_fetching(branch_name: &str) -> GitError {
    GitError::OperationFailed(format!(
        "{branch_name} is no longer checked out: its changes were fetched but not merged"
    ))
}

/// First pull into a repository without commits (a clone of a then empty
/// repository, or `git init` plus a remote): there is nothing to merge, the
/// branch simply starts at the remote one.
fn pull_into_unborn(
    repo: &git2::Repository,
    remote_name: &str,
    branch_name: &str,
    progress: ProgressSink,
) -> Result<SyncResult, GitError> {
    let fetched = fetch_remote(repo, remote_name, progress)?;
    let _lock = lock_index();
    let _ = unhide_racy_edits(repo);
    if unborn_branch(repo).as_deref() != Some(branch_name) {
        return Err(switched_while_fetching(branch_name));
    }
    let tracking_ref = pull_source(repo, remote_name, branch_name);
    let tracking_name = tracking_ref.trim_start_matches("refs/remotes/");
    let tip = repo
        .find_reference(&tracking_ref)
        .map_err(|_| {
            GitError::OperationFailed(format!("No tracking branch found for {}", tracking_name))
        })?
        .peel_to_commit()?;

    crate::git::branch::checkout_tree_safe(repo, tip.as_object())?;
    repo.reference(
        &format!("refs/heads/{}", branch_name),
        tip.id(),
        false,
        "pull: initial pull",
    )?;
    Ok(SyncResult {
        success: true,
        message: format!("Fast-forwarded {} to {}", branch_name, tracking_name),
        commits_transferred: count_new_commits(repo, &[tip.id()], &[])?,
        remote: remote_name.to_string(),
        branch: Some(branch_name.to_string()),
        updated_refs: fetched.updated_refs,
        up_to_date: false,
        upstream_set: false,
    })
}

/// Download the Git LFS files of `source` before the working tree is touched. The
/// checkout would do it, but there nobody can be asked for a password, and git
/// stops at the first file it cannot get, with the old one deleted.
fn fetch_large_files(
    repo: &git2::Repository,
    remote: &str,
    source: &str,
    progress: ProgressSink,
) -> Result<(), GitError> {
    let config = repo.config()?.snapshot()?;
    let filter = |name: &str| config.get_string(&format!("filter.lfs.{name}")).ok();
    let filters: Vec<String> = [filter("process"), filter("smudge")].into_iter().flatten().collect();
    // `git lfs install --skip-smudge` leaves them for later.
    let skipped = std::env::var_os("GIT_LFS_SKIP_SMUDGE").is_some()
        || filters.iter().any(|command| command.contains("--skip"));
    let uses_lfs = || {
        let attributes = repo.revparse_single(&format!("{source}:.gitattributes")).ok();
        repo.commondir().join("lfs").is_dir()
            || attributes
                .and_then(|file| file.into_blob().ok())
                .is_some_and(|file| String::from_utf8_lossy(file.content()).contains("filter=lfs"))
    };
    let up_to_date = repo.refname_to_id(source).ok() == repo.head()?.target();
    if up_to_date || filters.is_empty() || skipped || !git_available() || !uses_lfs() {
        return Ok(());
    }
    let (fetched, _, said) = sync_with_git(repo, &["lfs", "fetch", remote, source], progress)?;
    match transport::error(&said) {
        e @ GitError::AuthenticationFailed(_) if !fetched => Err(e),
        // One that the server lost may not be needed: the checkout tells.
        _ => Ok(()),
    }
}

/// Fetch from `remote_name` and merge the upstream of the current branch into
/// it. Fast-forward merges are preferred; a clean non-fast-forward merge
/// is left staged for the user to review and commit.
pub fn pull_branch(
    repo: &git2::Repository,
    remote_name: &str,
    progress: ProgressSink,
) -> Result<SyncResult, GitError> {
    if let Some(branch_name) = unborn_branch(repo) {
        return pull_into_unborn(repo, remote_name, &branch_name, progress);
    }
    let (branch_name, _) = current_branch(repo, "pull")?;
    ensure_no_operation_in_progress(repo, "pull")?;

    // Step 1: Fetch
    let untracked = untracked_source(repo, remote_name, &branch_name);
    let updated_refs = match &untracked {
        Some((remote, merge)) => {
            fetch_with_git(repo, &[remote, merge], progress)?;
            0
        }
        None => {
            let fetched = fetch_remote(repo, remote_name, progress.clone())?;
            let source = pull_source(repo, remote_name, &branch_name);
            fetch_large_files(repo, remote_name, &source, progress)?;
            fetched.updated_refs
        }
    };

    // Fetching can take minutes, during which the app stays usable: look again
    // at what is checked out, and let nothing else change it from here on.
    let _lock = lock_index();
    let _ = unhide_racy_edits(repo);
    let (current, local_oid) = current_branch(repo, "pull")?;
    if current != branch_name {
        return Err(switched_while_fetching(&branch_name));
    }
    ensure_no_operation_in_progress(repo, "pull")?;

    // Step 2: Find the remote tracking branch
    let tracking_ref = match &untracked {
        Some((_, merge)) => merge.clone(),
        None => pull_source(repo, remote_name, &branch_name),
    };
    let tracking_name =
        tracking_ref.trim_start_matches("refs/remotes/").trim_start_matches("refs/heads/");
    let fetch_commit = if untracked.is_some() {
        repo.find_annotated_commit(repo.revparse_single("FETCH_HEAD")?.id())?
    } else {
        let fetch_head = repo.find_reference(&tracking_ref).map_err(|_| {
            GitError::OperationFailed(format!("No tracking branch found for {tracking_name}"))
        })?;
        repo.reference_to_annotated_commit(&fetch_head)?
    };

    let base = |success: bool, message: String, commits: u32, up_to_date: bool| SyncResult {
        success,
        message,
        commits_transferred: commits,
        remote: remote_name.to_string(),
        branch: Some(branch_name.clone()),
        updated_refs,
        up_to_date,
        upstream_set: false,
    };

    // Step 3: Merge analysis
    let (analysis, _preference) = repo.merge_analysis(&[&fetch_commit])?;

    if analysis.is_up_to_date() {
        return Ok(base(true, "Already up to date".to_string(), 0, true));
    }

    // Commits on the remote branch that are not yet on the local one.
    let (_, incoming) = repo.graph_ahead_behind(local_oid, fetch_commit.id())?;
    let incoming = incoming as u32;

    let config = repo.config()?.snapshot()?;
    let get = |key: &str| config.get_string(key).ok();
    // `branch.<name>.rebase` and `pull.rebase`: yes, no, or a kind of rebase.
    let rebase = get(&format!("branch.{branch_name}.rebase"))
        .or_else(|| get("pull.rebase"))
        .filter(|how| git_available() && git2::Config::parse_bool(how.as_str()).unwrap_or(true));
    // A merge commit for every pull. Nothing to merge when rebasing.
    let always_merges = rebase.is_none()
        && get("pull.ff").or_else(|| get("merge.ff")).is_some_and(|ff| {
            git2::Config::parse_bool(ff.as_str()).is_ok_and(|allowed| !allowed)
        });

    if analysis.is_fast_forward() && !always_merges {
        // Fast-forward: update the working tree and index to the fetched
        // commit FIRST, with a safe checkout (not force) so git2 refuses to
        // clobber any file it cannot reconcile rather than discarding local
        // work. The checkout baseline is the current HEAD tree, so the branch
        // ref must only be advanced once the checkout succeeded; moving the
        // ref first would make the old content look like local edits that a
        // safe checkout leaves in place (index and worktree stay stale).
        let refname = format!("refs/heads/{}", branch_name);
        let target = repo.find_object(fetch_commit.id(), None)?;
        crate::git::branch::checkout_tree_safe(repo, &target)?;
        let mut reference = repo.find_reference(&refname)?;
        patiently(|| reference.set_target(fetch_commit.id(), "pull: fast-forward"))?;
        run_hook(repo, "post-merge", &["0"]);

        return Ok(base(
            true,
            format!("Fast-forwarded {} to {}", branch_name, tracking_name),
            incoming,
            false,
        ));
    }

    if analysis.is_normal() {
        if let Some(how) = rebase {
            let onto = fetch_commit.id().to_string();
            let mut args = vec!["rebase", "--quiet"];
            args.extend(matches!(how.as_str(), "merges" | "m").then_some("--rebase-merges"));
            args.push(&onto);
            if let Err(said) = run_git(repo, &args, &[], &[]) {
                if repo.state() == git2::RepositoryState::Clean {
                    return Err(GitError::OperationFailed(said));
                }
                run_git(repo, &["rebase", "--abort"], &[], &[]).map_err(GitError::OperationFailed)?;
                let message = format!(
                    "{branch_name} could not be rebased onto {tracking_name}, as pull.rebase asks. \
                     Nothing was changed. Run `git rebase {tracking_name}` in a terminal to resolve \
                     the conflicts."
                );
                return Ok(base(false, message, 0, false));
            }
            let message = format!("Rebased {branch_name} onto {tracking_name}");
            return Ok(base(true, message, incoming, false));
        }
        if get("pull.ff").as_deref() == Some("only") {
            return Err(GitError::OperationFailed(format!(
                "{branch_name} and {tracking_name} have diverged, and pull.ff=only allows no merge"
            )));
        }
        if !crate::git::merge::merge_into_working_tree(repo, &fetch_commit, None)? {
            // Edits the merge did not touch stay.
            crate::git::merge::abort_merge_in_repo(repo)?;
            return Ok(base(
                false,
                "Merge conflicts detected. Pull aborted; resolve manually or use a merge tool."
                    .to_string(),
                0,
                false,
            ));
        }

        // No conflicts - but we don't auto-commit
        // User should review and commit the merge
        return Ok(base(
            true,
            "Merged successfully. Please review and commit the merge.".to_string(),
            incoming,
            false,
        ));
    }

    // Unborn or other edge case
    Err(GitError::OperationFailed(
        "Cannot merge: unhandled merge scenario".to_string(),
    ))
}

/// List all configured remotes for the current repository.
#[tauri::command]
pub async fn get_remotes(state: State<'_, RepositoryState>) -> Result<Vec<RemoteInfo>, GitError> {
    let repo_path = get_repo_path(&state).await?;

    tokio::task::spawn_blocking(move || {
        list_remotes(&git2::Repository::open(&repo_path)?)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// Run one of the sync helpers on the open repository with progress
/// bracketing (`Started` / `Finished`).
async fn run_sync(
    operation: &'static str,
    remote: String,
    on_progress: Channel<SyncProgress>,
    state: State<'_, RepositoryState>,
    op: fn(&git2::Repository, &str, ProgressSink) -> Result<SyncResult, GitError>,
) -> Result<SyncResult, GitError> {
    let repo_path = get_repo_path(&state).await?;

    on_progress
        .send(SyncProgress::Started {
            operation: operation.to_string(),
        })
        .ok();

    let sink = channel_sink(on_progress.clone());
    let result = tokio::task::spawn_blocking(move || {
        let repo = git2::Repository::open(&repo_path)?;
        op(&repo, &remote, sink)
    })
    .await
    .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))??;

    on_progress
        .send(SyncProgress::Finished {
            operation: operation.to_string(),
        })
        .ok();

    Ok(result)
}

/// Fetch from a remote without merging.
///
/// Downloads objects and refs from the remote but does not modify
/// the working directory or current branch.
#[tauri::command]
pub async fn fetch_from_remote(
    remote: String,
    on_progress: Channel<SyncProgress>,
    state: State<'_, RepositoryState>,
) -> Result<SyncResult, GitError> {
    run_sync("fetch", remote, on_progress, state, fetch_remote).await
}

/// Push current branch to a remote.
///
/// Sends local commits to the remote repository.
#[tauri::command]
pub async fn push_to_remote(
    remote: String,
    on_progress: Channel<SyncProgress>,
    state: State<'_, RepositoryState>,
) -> Result<SyncResult, GitError> {
    run_sync("push", remote, on_progress, state, push_branch).await
}

/// Pull from a remote (fetch + merge).
///
/// Downloads objects from the remote and merges the tracking branch
/// into the current branch. Fast-forward merges are preferred.
#[tauri::command]
pub async fn pull_from_remote(
    remote: String,
    on_progress: Channel<SyncProgress>,
    state: State<'_, RepositoryState>,
) -> Result<SyncResult, GitError> {
    run_sync("pull", remote, on_progress, state, pull_branch).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    fn noop_sink() -> ProgressSink {
        Arc::new(|_| {})
    }

    fn signature() -> git2::Signature<'static> {
        git2::Signature::now("Test", "test@example.com").unwrap()
    }

    /// Create a commit touching `file` on the current branch of `repo`.
    fn commit_file(repo: &git2::Repository, file: &str, content: &str) -> git2::Oid {
        let workdir = repo.workdir().unwrap();
        fs::write(workdir.join(file), content).unwrap();
        let mut index = repo.index().unwrap();
        index.add_path(Path::new(file)).unwrap();
        index.write().unwrap();
        let tree_id = index.write_tree().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        let sig = signature();
        repo.commit(Some("HEAD"), &sig, &sig, &format!("add {}", file), &tree, &parents)
            .unwrap()
    }

    /// A bare "server" repo plus a working clone with `origin` pointing at it.
    /// The clone starts with one pushed commit on `main`.
    struct Fixture {
        _dir: tempfile::TempDir,
        bare: PathBuf,
        work: git2::Repository,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::TempDir::new().unwrap();
        let bare = dir.path().join("server.git");
        let server = git2::Repository::init_bare(&bare).unwrap();
        // Clones resolve the remote HEAD, so point it at the branch we push.
        server.set_head("refs/heads/main").unwrap();

        let work_path = dir.path().join("work");
        let mut init_opts = git2::RepositoryInitOptions::new();
        init_opts.initial_head("main").unwrap();
        let work = git2::Repository::init_opts(&work_path, &init_opts).unwrap();
        work.remote("origin", bare.to_str().unwrap()).unwrap();
        let mut config = work.config().unwrap();
        config.set_str("user.name", "Test").unwrap();
        config.set_str("user.email", "test@example.com").unwrap();
        commit_file(&work, "a.txt", "a");

        // Seed the remote so later tests start from a synced state.
        let result = push_branch(&work, "origin", noop_sink()).unwrap();
        assert!(result.success);

        Fixture {
            _dir: dir,
            bare,
            work,
        }
    }

    /// A second clone of the fixture's bare repo, used to simulate another
    /// contributor pushing to the server.
    fn other_clone(fx: &Fixture) -> git2::Repository {
        let path = fx._dir.path().join("other");
        git2::Repository::clone(fx.bare.to_str().unwrap(), &path).unwrap()
    }

    #[test]
    fn first_push_sets_upstream_and_counts_commits() {
        let dir = tempfile::TempDir::new().unwrap();
        let bare = dir.path().join("server.git");
        git2::Repository::init_bare(&bare).unwrap();
        let mut init_opts = git2::RepositoryInitOptions::new();
        init_opts.initial_head("feature/payments").unwrap();
        let work = git2::Repository::init_opts(dir.path().join("work"), &init_opts).unwrap();
        work.remote("origin", bare.to_str().unwrap()).unwrap();
        commit_file(&work, "a.txt", "a");
        commit_file(&work, "b.txt", "b");

        let result = push_branch(&work, "origin", noop_sink()).unwrap();

        assert!(result.success);
        assert_eq!(result.remote, "origin");
        assert_eq!(result.branch.as_deref(), Some("feature/payments"));
        assert_eq!(result.commits_transferred, 2);
        assert!(result.upstream_set);
        assert!(!result.up_to_date);

        let branch = work
            .find_branch("feature/payments", git2::BranchType::Local)
            .unwrap();
        assert_eq!(
            branch.upstream().unwrap().name().unwrap(),
            "origin/feature/payments"
        );
    }

    /// The filter here can download nothing, as when the server wants a password.
    #[test]
    fn a_pull_downloads_the_large_files_before_the_checkout() {
        let fx = fixture();
        let git = |repo: &git2::Repository, args: &[&str]| crate::gitflow::test_support::git(repo, args);
        if !crate::git::cli::git_command().args(["lfs", "version"]).output().unwrap().status.success() {
            return; // Git LFS is not installed
        }
        let other = other_clone(&fx);
        // Three slashes on every platform: file:///home/x, file:///C:/x
        let path = fx.bare.display().to_string().replace('\\', "/");
        let server = format!("file:///{}", path.trim_start_matches('/'));
        for repo in [&fx.work, &other] {
            git(repo, &["config", "filter.lfs.clean", "git-lfs clean -- %f"]);
            git(repo, &["config", "filter.lfs.required", "true"]);
            git(repo, &["remote", "set-url", "origin", &server]);
        }
        git(&fx.work, &["config", "filter.lfs.smudge", "git -c lfs.url=file:///nowhere lfs smudge -- %f"]);
        git(&other, &["config", "user.name", "Test"]);
        git(&other, &["config", "user.email", "test@example.com"]);
        let folder = other.workdir().unwrap();
        fs::write(folder.join(".gitattributes"), "*.bin filter=lfs -text\n").unwrap();
        fs::write(folder.join("x.bin"), "large\n").unwrap();
        git(&other, &["add", "-A"]);
        git(&other, &["commit", "-q", "-m", "large"]);
        git(&other, &["lfs", "push", "origin", "main"]);
        git(&other, &["push", "-q", "--no-verify", "origin", "main"]);

        pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert_eq!(fs::read_to_string(fx.work.workdir().unwrap().join("x.bin")).unwrap(), "large\n");
    }

    #[test]
    fn switching_branch_while_a_pull_fetches_does_not_switch_it_back() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "b.txt", "b");
        push_branch(&other, "origin", noop_sink()).unwrap();
        let tip = fx.work.head().unwrap().peel_to_commit().unwrap();
        fx.work.branch("topic", &tip, false).unwrap();
        let path = fx.work.path().to_path_buf();
        let switch: ProgressSink = Arc::new(move |_| {
            let repo = git2::Repository::open(&path).unwrap();
            repo.set_head("refs/heads/topic").unwrap();
        });

        pull_branch(&fx.work, "origin", switch).unwrap_err();

        assert_eq!(fx.work.head().unwrap().shorthand().unwrap(), "topic");
        assert!(!fx.work.workdir().unwrap().join("b.txt").exists());
    }

    #[test]
    fn a_branch_that_no_remote_branch_follows_is_pulled() {
        let fx = fixture();
        let other = other_clone(&fx);
        let server = fx.bare.to_str().unwrap();
        let mut config = fx.work.config().unwrap();
        // A single-branch clone, a pull request, a fork without a name, a local branch.
        config.set_str("remote.origin.fetch", "+refs/heads/none/*:refs/remotes/origin/none/*").unwrap();
        for (n, (remote, merge)) in [
            ("origin", "refs/heads/main"),
            ("origin", "refs/pull/1/head"),
            (server, "refs/heads/main"),
            (".", "refs/heads/local"),
        ]
        .into_iter()
        .enumerate()
        {
            let new = commit_file(&other, &format!("{n}.txt"), "new");
            push_branch(&other, "origin", noop_sink()).unwrap();
            let bare = git2::Repository::open(&fx.bare).unwrap();
            bare.reference("refs/pull/1/head", new, true, "").unwrap();
            if remote == "." {
                fx.work.find_remote("origin").unwrap()
                    .fetch(&["refs/heads/main:refs/heads/local"], None, None).unwrap();
            }
            config.set_str("branch.main.remote", remote).unwrap();
            config.set_str("branch.main.merge", merge).unwrap();

            let result = pull_branch(&fx.work, "origin", noop_sink()).unwrap();

            assert_eq!(fx.work.head().unwrap().target(), Some(new), "{remote} {merge}");
            assert_eq!(result.commits_transferred, 1);
        }
    }

    #[test]
    fn a_branch_of_a_fork_without_a_name_is_pushed_to_the_fork() {
        let fx = fixture();
        let fork_path = fx._dir.path().join("fork.git");
        let fork = git2::Repository::init_bare(&fork_path).unwrap();
        let before = fx.work.head().unwrap().target().unwrap();
        let mut config = fx.work.config().unwrap();
        config.set_str("branch.main.remote", fork_path.to_str().unwrap()).unwrap();
        config.set_str("branch.main.merge", "refs/heads/main").unwrap();
        let new = commit_file(&fx.work, "b.txt", "b");

        push_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert_eq!(fork.refname_to_id("refs/heads/main").unwrap(), new);
        let origin = git2::Repository::open(&fx.bare).unwrap();
        assert_eq!(origin.refname_to_id("refs/heads/main").unwrap(), before);
        let remote = fx.work.config().unwrap().get_string("branch.main.remote").unwrap();
        assert_eq!(remote, fork_path.to_str().unwrap());
    }

    #[test]
    fn a_new_branch_is_tracked_in_a_single_branch_clone() {
        let fx = fixture();
        let path = fx._dir.path().join("single");
        let clone = git2::build::RepoBuilder::new()
            .remote_create(|repo, name, url| {
                repo.remote_with_fetch(name, url, "+refs/heads/main:refs/remotes/origin/main")
            })
            .clone(fx.bare.to_str().unwrap(), &path)
            .unwrap();
        clone.branch("new", &clone.head().unwrap().peel_to_commit().unwrap(), false).unwrap();
        clone.set_head("refs/heads/new").unwrap();

        assert!(push_branch(&clone, "origin", noop_sink()).unwrap().upstream_set);

        let config = clone.config().unwrap();
        assert_eq!(config.get_string("branch.new.remote").unwrap(), "origin");
        assert_eq!(config.get_string("branch.new.merge").unwrap(), "refs/heads/new");
        assert!(push_branch(&clone, "origin", noop_sink()).unwrap().up_to_date);
        assert!(pull_branch(&clone, "origin", noop_sink()).unwrap().up_to_date);
    }

    #[test]
    fn a_pull_rebases_or_refuses_to_merge_when_git_is_set_to() {
        for (key, value) in
            [("pull.rebase", "true"), ("branch.main.rebase", "merges"), ("pull.ff", "only")]
        {
            let fx = fixture();
            let other = other_clone(&fx);
            let theirs = commit_file(&other, "theirs.txt", "t");
            push_branch(&other, "origin", noop_sink()).unwrap();
            let mine = commit_file(&fx.work, "mine.txt", "m");
            fx.work.config().unwrap().set_str(key, value).unwrap();

            let pulled = pull_branch(&fx.work, "origin", noop_sink());

            let head = fx.work.head().unwrap().peel_to_commit().unwrap();
            assert_eq!(fx.work.state(), git2::RepositoryState::Clean, "{key}");
            if key == "pull.ff" {
                pulled.unwrap_err();
                assert_eq!(head.id(), mine);
            } else {
                assert_eq!(pulled.unwrap().commits_transferred, 1);
                assert_eq!(head.parent_id(0).unwrap(), theirs, "{key}");
            }
        }
    }

    #[test]
    fn a_pull_that_cannot_rebase_changes_nothing() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "a.txt", "theirs");
        push_branch(&other, "origin", noop_sink()).unwrap();
        let mine = commit_file(&fx.work, "a.txt", "mine");
        fx.work.config().unwrap().set_str("pull.rebase", "true").unwrap();

        assert!(!pull_branch(&fx.work, "origin", noop_sink()).unwrap().success);

        assert_eq!(fx.work.state(), git2::RepositoryState::Clean);
        assert_eq!(fx.work.head().unwrap().target(), Some(mine));
        assert_eq!(fs::read_to_string(fx.work.workdir().unwrap().join("a.txt")).unwrap(), "mine");
    }

    #[test]
    fn push_with_nothing_to_send_reports_up_to_date() {
        let fx = fixture();

        let result = push_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert!(result.success);
        assert!(result.up_to_date);
        assert_eq!(result.commits_transferred, 0);
        assert!(!result.upstream_set);
        assert_eq!(result.branch.as_deref(), Some("main"));
        assert!(result.message.contains("Nothing to push"));
    }

    #[test]
    fn push_reports_ahead_count() {
        let fx = fixture();
        commit_file(&fx.work, "b.txt", "b");
        commit_file(&fx.work, "c.txt", "c");
        commit_file(&fx.work, "d.txt", "d");

        let result = push_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert_eq!(result.commits_transferred, 3);
        assert!(!result.up_to_date);
        assert!(!result.upstream_set);
    }

    #[test]
    fn push_behind_remote_is_rejected() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "remote.txt", "r");
        push_branch(&other, "origin", noop_sink()).unwrap();

        // Learn about the remote commit without merging it, then diverge.
        fetch_remote(&fx.work, "origin", noop_sink()).unwrap();
        commit_file(&fx.work, "local.txt", "l");

        let err = push_branch(&fx.work, "origin", noop_sink()).unwrap_err();
        match err {
            GitError::PushRejected(msg) => assert!(msg.contains("origin/main"), "{}", msg),
            other => panic!("expected PushRejected, got {:?}", other),
        }
    }

    #[test]
    fn a_branch_started_from_another_remote_branch_is_pushed_under_its_own_name() {
        let fx = fixture();
        let head = fx.work.head().unwrap().peel_to_commit().unwrap();
        let mut topic = fx.work.branch("topic", &head, false).unwrap();
        topic.set_upstream(Some("origin/main")).unwrap();
        fx.work.set_head("refs/heads/topic").unwrap();
        let oid = commit_file(&fx.work, "t.txt", "t");

        let result = push_branch(&fx.work, "origin", noop_sink()).unwrap();
        assert!(result.upstream_set);
        let server = git2::Repository::open(&fx.bare).unwrap();
        assert_eq!(server.refname_to_id("refs/heads/topic").unwrap(), oid);
        assert_eq!(server.refname_to_id("refs/heads/main").unwrap(), head.id());
        let upstream = fx.work.branch_upstream_name("refs/heads/topic").unwrap();
        assert_eq!(&*upstream, b"refs/remotes/origin/topic");

        // Unless configured otherwise.
        let mut topic = fx.work.find_branch("topic", git2::BranchType::Local).unwrap();
        topic.set_upstream(Some("origin/main")).unwrap();
        fx.work.config().unwrap().set_str("push.default", "upstream").unwrap();
        push_branch(&fx.work, "origin", noop_sink()).unwrap();
        assert_eq!(server.refname_to_id("refs/heads/main").unwrap(), oid);
    }

    #[test]
    fn a_push_goes_where_the_remote_is_set_to_take_it() {
        for refspec in ["refs/heads/*:refs/for/*", "HEAD:refs/for/main", "HEAD"] {
            let fx = fixture();
            let server = git2::Repository::open(&fx.bare).unwrap();
            let before = server.refname_to_id("refs/heads/main").unwrap();
            fx.work.config().unwrap().set_str("remote.origin.push", refspec).unwrap();
            let oid = commit_file(&fx.work, "b.txt", "b");

            let pushed = push_branch(&fx.work, "origin", noop_sink()).unwrap();

            if refspec == "HEAD" {
                assert_eq!(server.refname_to_id("refs/heads/main").unwrap(), oid);
                continue;
            }
            assert_eq!(server.refname_to_id("refs/heads/main").unwrap(), before, "{refspec}");
            assert_eq!(server.refname_to_id("refs/for/main").unwrap(), oid, "{refspec}");
            assert_eq!((pushed.commits_transferred, pushed.upstream_set), (1, false));
            assert_eq!(pushed.message, "Pushed main to refs/for/main on origin");
        }
    }

    #[test]
    fn a_pull_makes_a_merge_when_git_is_set_not_to_fast_forward() {
        for (key, value, others, merges) in [
            ("pull.ff", "false", None, true),
            ("merge.ff", "false", None, true),
            ("merge.ff", "false", Some(("pull.ff", "true")), false),
            ("pull.ff", "false", Some(("pull.rebase", "true")), false),
        ] {
            let fx = fixture();
            let mine = fx.work.head().unwrap().target().unwrap();
            let other = other_clone(&fx);
            let theirs = commit_file(&other, "theirs.txt", "t");
            push_branch(&other, "origin", noop_sink()).unwrap();
            let mut config = fx.work.config().unwrap();
            config.set_str(key, value).unwrap();
            if let Some((key, value)) = others {
                config.set_str(key, value).unwrap();
            }

            assert!(pull_branch(&fx.work, "origin", noop_sink()).unwrap().success);

            let head = fx.work.head().unwrap().target().unwrap();
            let state = fx.work.state();
            if merges {
                assert_eq!((head, state), (mine, git2::RepositoryState::Merge), "{key}");
            } else {
                assert_eq!((head, state), (theirs, git2::RepositoryState::Clean), "{others:?}");
            }
            assert!(fx.work.workdir().unwrap().join("theirs.txt").exists());
        }
    }

    #[test]
    fn a_push_the_server_did_not_expect_says_why() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "theirs.txt", "theirs");
        push_branch(&other, "origin", noop_sink()).unwrap();
        commit_file(&fx.work, "ours.txt", "ours");

        // Nothing was fetched since: only the server knows. libgit2 words it
        // differently when their commit happens to be in this repository.
        for have_their_commit in [false, true] {
            if have_their_commit {
                let known = "refs/remotes/origin/main";
                let before = fx.work.refname_to_id(known).unwrap();
                fetch_remote(&fx.work, "origin", noop_sink()).unwrap();
                fx.work.reference(known, before, true, "").unwrap();
            }
            let err = push_branch(&fx.work, "origin", noop_sink()).unwrap_err();
            assert!(
                matches!(err, GitError::PushRejected(ref m) if m == "origin/main has commits you do not have"),
                "{err:?}"
            );
        }

        fs::rename(&fx.bare, fx.bare.with_extension("gone")).unwrap();
        let err = push_branch(&fx.work, "origin", noop_sink()).unwrap_err();
        assert!(matches!(err, GitError::NetworkError(_)), "{err:?}");
    }

    #[cfg(unix)]
    #[test]
    fn the_pre_push_hook_is_run_and_obeyed() {
        use std::os::unix::fs::PermissionsExt;
        let fx = fixture();
        let hook = fx.work.path().join("hooks/pre-push");
        let install = |body: &str| {
            fs::create_dir_all(hook.parent().unwrap()).unwrap();
            fs::write(&hook, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        };
        let oid = commit_file(&fx.work, "b.txt", "b");
        let server = git2::Repository::open(&fx.bare).unwrap();

        install("echo tests failed >&2; exit 1");
        let err = push_branch(&fx.work, "origin", noop_sink()).unwrap_err();
        assert!(err.to_string().contains("tests failed"), "{err}");
        assert_ne!(server.refname_to_id("refs/heads/main").unwrap(), oid);

        install("touch hook-ran");
        push_branch(&fx.work, "origin", noop_sink()).unwrap();
        assert!(fx.work.workdir().unwrap().join("hook-ran").exists());
        assert_eq!(server.refname_to_id("refs/heads/main").unwrap(), oid);
        assert_eq!(fx.work.refname_to_id("refs/remotes/origin/main").unwrap(), oid);
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_push_shows_what_the_server_says() {
        use std::os::unix::fs::PermissionsExt;
        let fx = fixture();
        let hook = fx.bare.join("hooks/pre-receive");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, "#!/bin/sh\necho 'Use a pull request.'; exit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        commit_file(&fx.work, "b.txt", "b");

        let err = push_branch(&fx.work, "origin", noop_sink()).unwrap_err();

        assert!(matches!(&err, GitError::OperationFailed(m) if m.contains("Use a pull request.")), "{err:?}");
    }

    #[test]
    fn progress_is_not_reported_more_often_than_asked() {
        let mut due = at_most_every(Duration::from_secs(3600));
        assert_eq!([due(), due(), due()], [true, false, false]);
        let mut due = at_most_every(Duration::ZERO);
        assert_eq!([due(), due()], [true, true]);
    }

    #[test]
    fn push_to_unknown_remote_fails() {
        let fx = fixture();
        let err = push_branch(&fx.work, "nope", noop_sink()).unwrap_err();
        assert!(matches!(err, GitError::RemoteNotFound(_)));
    }

    #[test]
    fn fetch_up_to_date_reports_nothing_new() {
        let fx = fixture();

        let result = fetch_remote(&fx.work, "origin", noop_sink()).unwrap();

        assert!(result.success);
        assert!(result.up_to_date);
        assert_eq!(result.updated_refs, 0);
        assert_eq!(result.commits_transferred, 0);
        assert_eq!(result.branch, None);
        assert_eq!(result.remote, "origin");
    }

    #[test]
    fn fetch_counts_new_commits_and_updated_refs() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "one.txt", "1");
        commit_file(&other, "two.txt", "2");
        push_branch(&other, "origin", noop_sink()).unwrap();

        let result = fetch_remote(&fx.work, "origin", noop_sink()).unwrap();

        assert!(!result.up_to_date);
        assert_eq!(result.updated_refs, 1);
        assert_eq!(result.commits_transferred, 2);
    }

    #[test]
    fn pull_already_up_to_date() {
        let fx = fixture();

        let result = pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert!(result.success);
        assert!(result.up_to_date);
        assert_eq!(result.commits_transferred, 0);
        assert_eq!(result.branch.as_deref(), Some("main"));
    }

    #[test]
    fn pull_fast_forward_counts_incoming_commits() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "one.txt", "1");
        commit_file(&other, "two.txt", "2");
        let expected_tip = commit_file(&other, "three.txt", "3");
        push_branch(&other, "origin", noop_sink()).unwrap();

        let result = pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert!(result.success);
        assert!(!result.up_to_date);
        assert_eq!(result.commits_transferred, 3);
        assert_eq!(result.updated_refs, 1);
        assert_eq!(fx.work.head().unwrap().target().unwrap(), expected_tip);
    }

    #[test]
    fn pull_fast_forward_updates_worktree_and_index() {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "a.txt", "a2");
        commit_file(&other, "new.txt", "n");
        push_branch(&other, "origin", noop_sink()).unwrap();

        pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        let workdir = fx.work.workdir().unwrap();
        assert_eq!(fs::read_to_string(workdir.join("a.txt")).unwrap(), "a2");
        assert_eq!(fs::read_to_string(workdir.join("new.txt")).unwrap(), "n");
        // Advancing the ref before the checkout would leave the old content
        // in place and show every incoming change as staged; status must be
        // clean after a fast-forward of a clean tree.
        let statuses = fx.work.statuses(None).unwrap();
        let dirty: Vec<String> = statuses
            .iter()
            .map(|s| s.path().unwrap().to_string())
            .collect();
        assert!(dirty.is_empty(), "unexpected status entries: {:?}", dirty);
    }

    fn work_file(fx: &Fixture, file: &str) -> String {
        fs::read_to_string(fx.work.workdir().unwrap().join(file)).unwrap()
    }

    /// `fixture()` whose server gained a commit changing `a.txt`.
    fn fixture_with_remote_commit() -> Fixture {
        let fx = fixture();
        let other = other_clone(&fx);
        commit_file(&other, "a.txt", "remote");
        push_branch(&other, "origin", noop_sink()).unwrap();
        fx
    }

    #[test]
    fn conflicting_pull_keeps_uncommitted_changes() {
        let fx = fixture_with_remote_commit();
        commit_file(&fx.work, "b.txt", "b");
        let tip = commit_file(&fx.work, "a.txt", "local");
        fs::write(fx.work.workdir().unwrap().join("b.txt"), "unsaved work").unwrap();

        let result = pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert!(!result.success);
        assert_eq!(work_file(&fx, "b.txt"), "unsaved work");
        assert_eq!(work_file(&fx, "a.txt"), "local");
        assert_eq!(fx.work.head().unwrap().target(), Some(tip));
        assert_eq!(fx.work.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn a_pull_that_must_merge_asks_for_an_identity_first() {
        let fx = fixture_with_remote_commit();
        commit_file(&fx.work, "b.txt", "b");
        fx.work.config().unwrap().set_str("user.name", "").unwrap();

        let err = pull_branch(&fx.work, "origin", noop_sink()).unwrap_err();

        assert!(matches!(err, GitError::SignatureError(_)), "{err}");
        assert_eq!(fx.work.state(), git2::RepositoryState::Clean);
    }

    #[test]
    fn pull_during_a_merge_does_not_drop_that_merge() {
        let fx = fixture_with_remote_commit();
        let base = fx.work.head().unwrap().peel_to_commit().unwrap();
        fx.work.branch("topic", &base, false).unwrap();
        commit_file(&fx.work, "main.txt", "m");
        fx.work.set_head("refs/heads/topic").unwrap();
        fx.work
            .checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
            .unwrap();
        let topic = commit_file(&fx.work, "topic.txt", "t");
        crate::git::branch::switch_to_local_branch(&fx.work, "main").unwrap();
        let topic = fx.work.find_annotated_commit(topic).unwrap();
        fx.work.merge(&[&topic], None, None).unwrap();

        let err = pull_branch(&fx.work, "origin", noop_sink()).unwrap_err();

        assert!(err.to_string().contains("merge is in progress"), "{err}");
        assert_eq!(fx.work.state(), git2::RepositoryState::Merge);
    }

    #[test]
    fn fast_forward_pull_carries_over_unrelated_local_changes() {
        let fx = fixture();
        commit_file(&fx.work, "b.txt", "b");
        push_branch(&fx.work, "origin", noop_sink()).unwrap();
        let other = other_clone(&fx);
        commit_file(&other, "a.txt", "remote");
        push_branch(&other, "origin", noop_sink()).unwrap();
        fs::write(fx.work.workdir().unwrap().join("b.txt"), "edited").unwrap();

        assert!(pull_branch(&fx.work, "origin", noop_sink()).unwrap().success);
        assert_eq!(work_file(&fx, "a.txt"), "remote");
        assert_eq!(work_file(&fx, "b.txt"), "edited");
    }

    #[test]
    fn fast_forward_pull_refuses_to_overwrite_a_local_change() {
        let fx = fixture_with_remote_commit();
        let tip = fx.work.head().unwrap().target();
        fs::write(fx.work.workdir().unwrap().join("a.txt"), "edited").unwrap();

        let err = pull_branch(&fx.work, "origin", noop_sink()).unwrap_err();

        assert!(matches!(err, GitError::CheckoutWouldOverwrite(p) if p == "a.txt"));
        assert_eq!(work_file(&fx, "a.txt"), "edited");
        assert_eq!(fx.work.head().unwrap().target(), tip);
    }

    #[test]
    fn pull_follows_an_upstream_with_another_name() {
        let fx = fixture_with_remote_commit();
        let head = fx.work.head().unwrap().peel_to_commit().unwrap();
        let mut branch = fx.work.branch("fix", &head, false).unwrap();
        branch.set_upstream(Some("origin/main")).unwrap();
        fx.work.set_head("refs/heads/fix").unwrap();

        let result = pull_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert_eq!(result.commits_transferred, 1);
        assert_eq!(work_file(&fx, "a.txt"), "remote");
    }

    #[test]
    fn push_recreates_a_branch_deleted_on_the_server() {
        let fx = fixture();
        let server = git2::Repository::open(&fx.bare).unwrap();
        server.find_reference("refs/heads/main").unwrap().delete().unwrap();

        let result = push_branch(&fx.work, "origin", noop_sink()).unwrap();

        assert!(!result.up_to_date);
        assert_eq!(
            server.refname_to_id("refs/heads/main").ok(),
            fx.work.head().unwrap().target()
        );
    }

    #[test]
    fn fetching_only_a_new_tag_is_not_up_to_date() {
        let fx = fixture();
        let server = git2::Repository::open(&fx.bare).unwrap();
        let head = server.head().unwrap().peel(git2::ObjectType::Commit).unwrap();
        server.tag_lightweight("v1", &head, false).unwrap();

        let result = fetch_remote(&fx.work, "origin", noop_sink()).unwrap();

        assert!(fx.work.find_reference("refs/tags/v1").is_ok());
        assert!(!result.up_to_date);
        assert_eq!(result.updated_refs, 0);
    }

    #[test]
    fn first_pull_into_a_repository_without_commits() {
        let fx = fixture();
        let path = fx._dir.path().join("fresh");
        let mut opts = git2::RepositoryInitOptions::new();
        opts.initial_head("main").unwrap();
        let fresh = git2::Repository::init_opts(&path, &opts).unwrap();
        fresh.remote("origin", fx.bare.to_str().unwrap()).unwrap();
        fs::write(path.join("a.txt"), "mine").unwrap();

        let err = pull_branch(&fresh, "origin", noop_sink()).unwrap_err();
        assert!(matches!(err, GitError::CheckoutWouldOverwrite(_)), "{err:?}");
        assert_eq!(fs::read_to_string(path.join("a.txt")).unwrap(), "mine");

        fs::remove_file(path.join("a.txt")).unwrap();
        let result = pull_branch(&fresh, "origin", noop_sink()).unwrap();

        assert_eq!(result.commits_transferred, 1);
        assert_eq!(fresh.head().unwrap().target(), fx.work.head().unwrap().target());
        assert_eq!(fs::read_to_string(path.join("a.txt")).unwrap(), "a");
        assert!(fresh.statuses(None).unwrap().is_empty());
    }

    #[test]
    fn a_shallow_clone_of_a_local_folder_survives_a_pull() {
        use crate::gitflow::test_support::git;
        let fx = fixture();
        commit_file(&fx.work, "b.txt", "b");
        push_branch(&fx.work, "origin", noop_sink()).unwrap();
        let bare = fx.bare.to_string_lossy().replace('\\', "/");
        let url = format!("file:///{}", bare.trim_start_matches('/'));
        git(&fx.work, &["clone", "--quiet", "--depth=1", &url, "../shallow"]);
        commit_file(&fx.work, "c.txt", "c");
        push_branch(&fx.work, "origin", noop_sink()).unwrap();

        let shallow = git2::Repository::open(fx._dir.path().join("shallow")).unwrap();
        let result = pull_branch(&shallow, "origin", noop_sink()).unwrap();

        assert_eq!(result.commits_transferred, 1);
        assert_eq!(git(&shallow, &["log", "--format=%s"]), "add c.txt\nadd b.txt");
        git(&shallow, &["fsck"]);
    }

    #[test]
    fn remotes_tell_which_ones_the_current_branch_uses() {
        let fx = fixture();
        fx.work.remote("fork", "https://example.com/fork.git").unwrap();
        let used = || {
            let remotes = list_remotes(&fx.work).unwrap();
            let names = |keep: fn(&&RemoteInfo) -> bool| {
                remotes.iter().filter(keep).map(|r| r.name.clone()).collect::<Vec<_>>().join(" ")
            };
            (names(|r| r.pulls_here), names(|r| r.pushes_here))
        };
        assert_eq!(used(), ("origin".to_string(), "origin".to_string()));

        fx.work.config().unwrap().set_str("branch.main.pushRemote", "fork").unwrap();
        assert_eq!(used(), ("origin".to_string(), "fork".to_string()));
        fx.work.set_head_detached(fx.work.head().unwrap().target().unwrap()).unwrap();
        assert_eq!(used(), (String::new(), String::new()));
    }
}
