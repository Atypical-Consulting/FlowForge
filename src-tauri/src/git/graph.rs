//! The commits of the history table: every branch, remote branch, tag and HEAD,
//! ordered like `git log --graph --date-order`. The lanes are drawn by the UI
//! (see `src/extensions/topology/lib/graphLayout.ts`).

use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::State;

use crate::git::cli::{git_available, run_git};
use crate::git::error::GitError;
use crate::git::history::{commit_summary, commit_text, decode, shown_commit, uses_replace_refs, CommitSummary};
use crate::git::repository::RepositoryState;

/// Most commits returned per call.
const MAX_PAGE: usize = 5000;

/// Which commits the history shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GraphScope {
    /// Reachable from any branch, remote branch, tag or HEAD, and the stashes
    All,
    /// Reachable from HEAD
    Head,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum GraphRefKind {
    Branch,
    Remote,
    Tag,
    Stash,
}

/// A branch, remote branch, tag or stash, and the commit it points at.
#[derive(Debug, Clone, PartialEq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GraphRef {
    /// Short name, e.g. `main`, `origin/main`, `v1.0.0` or `stash@{0}`
    pub name: String,
    pub kind: GraphRefKind,
    /// The remote's own name, for a remote branch
    pub remote: Option<String>,
    /// SHA of the commit
    pub oid: String,
}

/// One page of the history.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CommitGraph {
    /// Changes whenever a ref does. Pages only belong together when it is equal.
    pub version: String,
    /// SHA of the commit HEAD is at; none before the first commit
    pub head: Option<String>,
    /// Branch HEAD is on; none when it is detached
    pub head_branch: Option<String>,
    /// SHA where the line that runs straight down through HEAD starts: HEAD, or
    /// the newest commit that continues it (a remote branch that is ahead)
    pub trunk: Option<String>,
    /// All refs, sent with the first page only
    pub refs: Vec<GraphRef>,
    /// Children before their parents, otherwise newest first
    pub commits: Vec<CommitSummary>,
    /// Number of commits in all the pages together
    pub total: u32,
}

/// Everything the order of the commits depends on.
struct Snapshot {
    version: String,
    head: Option<git2::Oid>,
    head_branch: Option<String>,
    refs: Vec<GraphRef>,
    /// Commits where a shallow clone stops: their parents were never fetched
    shallow: HashSet<git2::Oid>,
    /// Whether some commits have other parents, or another content, than their
    /// own: `git replace` or the older `.git/info/grafts`
    rewritten: bool,
}

impl Snapshot {
    /// The commit `oid` as git shows it.
    fn commit<'r>(
        &self,
        repo: &'r git2::Repository,
        oid: git2::Oid,
    ) -> Result<git2::Commit<'r>, git2::Error> {
        if self.rewritten { shown_commit(repo, oid) } else { repo.find_commit(oid) }
    }
}

/// The refs to show, and those of `git replace` as (name, commit).
type Refs = (Vec<GraphRef>, Vec<(String, Option<git2::Oid>)>);

fn collect_refs(repo: &git2::Repository) -> Result<Refs, GitError> {
    let remotes: Vec<String> = repo
        .remotes()?
        .iter()
        .filter_map(|name| name.ok().map(str::to_string))
        .collect();
    let mut refs = Vec::new();
    let mut replaced = Vec::new();
    for reference in repo.references()? {
        let Ok(reference) = reference else { continue };
        // `origin/HEAD` repeats another ref.
        if reference.kind() == Some(git2::ReferenceType::Symbolic) {
            continue;
        }
        let kind = if reference.is_branch() {
            GraphRefKind::Branch
        } else if reference.is_remote() {
            GraphRefKind::Remote
        } else if reference.is_tag() {
            GraphRefKind::Tag
        } else {
            let name = decode(reference.name_bytes());
            if name.starts_with("refs/replace/") {
                replaced.push((name, reference.target()));
            }
            continue;
        };
        // A tag may name a file or a tree, and a broken ref nothing at all.
        let Ok(commit) = reference.peel_to_commit() else { continue };
        let name = decode(reference.shorthand_bytes());
        // Remote names may contain slashes, and one may be the start of another.
        let remote = (kind == GraphRefKind::Remote)
            .then(|| {
                remotes
                    .iter()
                    .filter(|r| name.strip_prefix(r.as_str()).is_some_and(|n| n.starts_with('/')))
                    .max_by_key(|r| r.len())
                    .cloned()
            })
            .flatten();
        refs.push(GraphRef { name, kind, remote, oid: commit.id().to_string() });
    }
    if !uses_replace_refs(repo) {
        replaced.clear();
    }
    Ok((refs, replaced))
}

/// The stashes, the latest first.
fn collect_stashes(repo: &git2::Repository) -> Result<Vec<GraphRef>, GitError> {
    // libgit2 makes an empty log for a ref that has none.
    if repo.refname_to_id("refs/stash").is_err() {
        return Ok(Vec::new());
    }
    let log = repo.reflog("refs/stash")?;
    let stashes = log.iter().enumerate().map(|(index, entry)| GraphRef {
        name: format!("stash@{{{index}}}"),
        kind: GraphRefKind::Stash,
        remote: None,
        oid: entry.id_new().to_string(),
    });
    Ok(stashes.collect())
}

fn snapshot(repo: &git2::Repository, scope: GraphScope) -> Result<Snapshot, GitError> {
    let (head, head_branch) = match repo.head() {
        Ok(head) => (
            Some(head.peel_to_commit()?.id()),
            head.is_branch().then(|| decode(head.shorthand_bytes())),
        ),
        Err(e) if e.code() == git2::ErrorCode::UnbornBranch => (None, None),
        Err(e) => return Err(e.into()),
    };
    let (mut refs, replaced) = collect_refs(repo)?;
    if scope == GraphScope::All {
        refs.extend(collect_stashes(repo)?);
    }
    let grafts = std::fs::read(repo.commondir().join("info/grafts")).unwrap_or_default();
    let shallow = match std::fs::read_to_string(repo.commondir().join("shallow")) {
        Ok(text) => text.lines().filter_map(|l| git2::Oid::from_str(l.trim()).ok()).collect(),
        Err(_) => HashSet::new(),
    };

    let mut hasher = DefaultHasher::new();
    (repo.path(), scope, head, &head_branch, &refs, &replaced, &grafts).hash(&mut hasher);
    let mut boundary: Vec<_> = shallow.iter().collect();
    boundary.sort();
    boundary.hash(&mut hasher);

    Ok(Snapshot {
        version: format!("{:016x}", hasher.finish()),
        head,
        head_branch,
        refs,
        shallow,
        rewritten: !replaced.is_empty() || !grafts.is_empty(),
    })
}

struct Order {
    version: String,
    commits: Vec<git2::Oid>,
    trunk: Option<git2::Oid>,
    /// Those of `commits` that are a stash: only their first parent, the commit
    /// they were made on, is one. The others hold the index and new files.
    stashes: HashSet<git2::Oid>,
}

/// The commits of `scope` in display order.
///
/// Children always come before their parents, whatever their dates, so the walk
/// has to see the whole history before it can yield the first commit. The last
/// order is kept: the next page, or a refresh that finds no ref moved, is free.
fn ordered_commits(
    repo: &git2::Repository,
    scope: GraphScope,
    snapshot: &Snapshot,
) -> Result<Arc<Order>, GitError> {
    static LAST: Mutex<Option<Arc<Order>>> = Mutex::new(None);

    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(order) = last.as_ref()
        && order.version == snapshot.version
    {
        return Ok(order.clone());
    }

    let mut tips: Vec<_> = snapshot.head.into_iter().collect();
    let mut stashes_on: HashMap<git2::Oid, Vec<git2::Oid>> = HashMap::new();
    if scope == GraphScope::All {
        for reference in &snapshot.refs {
            let oid = git2::Oid::from_str(&reference.oid)?;
            if reference.kind != GraphRefKind::Stash {
                tips.push(oid);
            } else if let Ok(base) = repo.find_commit(oid).and_then(|stash| stash.parent_id(0)) {
                // Maybe on no branch any more
                tips.push(base);
                stashes_on.entry(base).or_default().push(oid);
            }
        }
    }
    let mut commits = if snapshot.rewritten && !tips.is_empty() && git_available() {
        // libgit2 follows the parents that the commits were made with.
        let tips: String = tips.iter().map(|tip| format!("{tip}\n")).collect();
        let printed = run_git(repo, &["rev-list", "--date-order", "--stdin"], &[], tips.as_bytes())
            .map_err(GitError::OperationFailed)?;
        let printed = String::from_utf8_lossy(&printed);
        printed.lines().map(git2::Oid::from_str).collect::<Result<Vec<_>, _>>()?
    } else {
        let mut revwalk = repo.revwalk()?;
        revwalk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)?;
        for tip in tips {
            revwalk.push(tip)?;
        }
        revwalk.collect::<Result<Vec<_>, _>>()?
    };

    // Upwards from HEAD, from first parent to child.
    let mut trunk = snapshot.head;
    let above_head = commits.iter().position(|oid| Some(*oid) == trunk).unwrap_or(0);
    for oid in commits[..above_head].iter().rev() {
        if snapshot.commit(repo, *oid)?.parent_id(0).ok() == trunk {
            trunk = Some(*oid);
        }
    }

    // Each stash right above the commit it was made on.
    let mut stashes = HashSet::new();
    if !stashes_on.is_empty() {
        // Unless a branch or a tag leads to it, or it was stored twice
        let mut known: HashSet<_> = commits.iter().copied().collect();
        let mut all = Vec::with_capacity(commits.len() + snapshot.refs.len());
        for oid in commits {
            for stash in stashes_on.remove(&oid).unwrap_or_default() {
                if known.insert(stash) {
                    stashes.insert(stash);
                    all.push(stash);
                }
            }
            all.push(oid);
        }
        commits = all;
    }

    let order = Arc::new(Order { version: snapshot.version.clone(), commits, trunk, stashes });
    *last = Some(order.clone());
    Ok(order)
}

/// `commit_summary`, without the parents that a shallow clone does not have, nor
/// those of a stash that are no commits of the history.
fn graph_commit(
    repo: &git2::Repository,
    snapshot: &Snapshot,
    order: &Order,
    oid: git2::Oid,
) -> Result<CommitSummary, GitError> {
    let mut summary = commit_summary(&snapshot.commit(repo, oid)?);
    summary.oid = oid.to_string();
    summary.short_oid = format!("{oid:.7}");
    if snapshot.shallow.contains(&oid) {
        summary.parent_oids.clear();
    }
    if order.stashes.contains(&oid) {
        summary.parent_oids.truncate(1);
    }
    Ok(summary)
}

fn commit_graph(
    repo: &git2::Repository,
    limit: usize,
    offset: usize,
    scope: GraphScope,
) -> Result<CommitGraph, GitError> {
    let snapshot = snapshot(repo, scope)?;
    let order = ordered_commits(repo, scope, &snapshot)?;
    let commits = order
        .commits
        .iter()
        .skip(offset)
        .take(limit.min(MAX_PAGE))
        .map(|oid| graph_commit(repo, &snapshot, &order, *oid))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(CommitGraph {
        version: snapshot.version,
        head: snapshot.head.map(|oid| oid.to_string()),
        head_branch: snapshot.head_branch,
        trunk: order.trunk.map(|oid| oid.to_string()),
        refs: if offset == 0 { snapshot.refs } else { Vec::new() },
        commits,
        total: order.commits.len() as u32,
    })
}

/// Up to `limit` commits of `scope`, in the order of the graph, whose message
/// contains `query` (case-insensitive) or whose SHA starts with it, and that
/// were written by `author` (`Name <email>`, or only the email).
fn find_commits(
    repo: &git2::Repository,
    query: &str,
    author: Option<&str>,
    scope: GraphScope,
    limit: usize,
) -> Result<Vec<CommitSummary>, GitError> {
    let snapshot = snapshot(repo, scope)?;
    let order = ordered_commits(repo, scope, &snapshot)?;
    let query = query.trim().to_lowercase();
    let is_sha = query.len() >= 4 && query.bytes().all(|b| b.is_ascii_hexdigit());

    let mut found = Vec::new();
    for oid in &order.commits {
        if found.len() >= limit {
            break;
        }
        let commit = snapshot.commit(repo, *oid)?;
        if let Some(author) = author {
            let signature = commit.author();
            let email = commit_text(&commit, signature.email_bytes());
            if author != email
                && author != format!("{} <{}>", commit_text(&commit, signature.name_bytes()), email)
            {
                continue;
            }
        }
        if (is_sha && oid.to_string().starts_with(&query))
            || commit_text(&commit, commit.message_bytes()).to_lowercase().contains(&query)
        {
            found.push(graph_commit(repo, &snapshot, &order, *oid)?);
        }
    }
    Ok(found)
}

async fn with_repo<T: Send + 'static>(
    path: Option<PathBuf>,
    task: impl FnOnce(&git2::Repository) -> Result<T, GitError> + Send + 'static,
) -> Result<T, GitError> {
    let path = path.ok_or_else(|| GitError::NotFound("No repository open".to_string()))?;
    tokio::task::spawn_blocking(move || task(&git2::Repository::open(&path)?))
        .await
        .map_err(|e| GitError::Internal(format!("Task join error: {}", e)))?
}

/// A page of the history, in the order of `git log --graph --date-order`.
#[tauri::command]
pub async fn get_commit_graph(
    limit: u32,
    offset: u32,
    scope: GraphScope,
    state: State<'_, RepositoryState>,
) -> Result<CommitGraph, GitError> {
    with_repo(state.get_path().await, move |repo| {
        commit_graph(repo, limit as usize, offset as usize, scope)
    })
    .await
}

/// Search the history by message or SHA, by author, or both.
#[tauri::command]
pub async fn search_commits(
    query: String,
    author: Option<String>,
    scope: GraphScope,
    limit: u32,
    state: State<'_, RepositoryState>,
) -> Result<Vec<CommitSummary>, GitError> {
    with_repo(state.get_path().await, move |repo| {
        find_commits(repo, &query, author.as_deref(), scope, limit as usize)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::{commit_file, init_repo};
    use std::path::Path;
    use std::process::Command;

    const T0: i64 = 1_700_000_000;

    /// Create an (empty-tree) commit with a fixed author/committer time, so
    /// tests control timestamp ties precisely.
    fn commit_at(
        repo: &git2::Repository,
        msg: &str,
        parents: &[git2::Oid],
        time: i64,
    ) -> git2::Oid {
        let tree_id = repo.treebuilder(None).unwrap().write().unwrap();
        let tree = repo.find_tree(tree_id).unwrap();
        let sig =
            git2::Signature::new("Test", "test@test.com", &git2::Time::new(time, 0)).unwrap();
        let parents: Vec<git2::Commit> =
            parents.iter().map(|p| repo.find_commit(*p).unwrap()).collect();
        repo.commit(None, &sig, &sig, msg, &tree, &parents.iter().collect::<Vec<_>>()).unwrap()
    }

    fn empty_repo() -> (tempfile::TempDir, git2::Repository) {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = git2::Repository::init(dir.path()).unwrap();
        repo.set_head("refs/heads/main").unwrap();
        (dir, repo)
    }

    /// Every commit but the tip shares one timestamp (as produced by a script, a
    /// squash or an import). Returns the only order the topology allows:
    ///
    /// ```text
    /// c0 - c1 - c2 ---------- m - c3 - c4 (HEAD, main)
    ///             \          /
    ///              f1 - f2 --   (feature)
    /// ```
    fn same_timestamp_repo() -> (tempfile::TempDir, git2::Repository, Vec<&'static str>) {
        let (dir, repo) = empty_repo();
        let c0 = commit_at(&repo, "c0 initial", &[], T0);
        let c1 = commit_at(&repo, "c1", &[c0], T0);
        let c2 = commit_at(&repo, "c2", &[c1], T0);
        let f1 = commit_at(&repo, "f1", &[c2], T0);
        let f2 = commit_at(&repo, "f2", &[f1], T0);
        let m = commit_at(&repo, "m merge feature", &[c2, f2], T0);
        let c3 = commit_at(&repo, "c3", &[m], T0);
        let c4 = commit_at(&repo, "c4 newest", &[c3], T0 + 100);
        repo.reference("refs/heads/feature", f2, true, "").unwrap();
        repo.reference("refs/heads/main", c4, true, "").unwrap();
        let expected =
            vec!["c4 newest", "c3", "m merge feature", "f2", "f1", "c2", "c1", "c0 initial"];
        (dir, repo, expected)
    }

    fn subjects(commits: &[CommitSummary]) -> Vec<&str> {
        commits.iter().map(|c| c.message_subject.as_str()).collect()
    }

    fn all(repo: &git2::Repository) -> CommitGraph {
        commit_graph(repo, MAX_PAGE, 0, GraphScope::All).unwrap()
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git").current_dir(dir).args(args).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    }

    #[test]
    fn history_is_topological_newest_first_despite_equal_timestamps() {
        let (_dir, repo, expected) = same_timestamp_repo();
        assert_eq!(subjects(&all(&repo).commits), expected);
    }

    #[test]
    fn pages_concatenate_into_the_full_ordered_history() {
        let (_dir, repo, expected) = same_timestamp_repo();
        let pages: Vec<CommitGraph> = (0..3)
            .map(|i| commit_graph(&repo, 3, i * 3, GraphScope::All).unwrap())
            .collect();

        let commits: Vec<_> = pages.iter().flat_map(|p| p.commits.clone()).collect();
        assert_eq!(subjects(&commits), expected);
        assert!(pages.iter().all(|p| p.total == 8 && p.version == pages[0].version));
        assert_eq!(pages[0].refs.len(), 2);
        assert!(pages[1].refs.is_empty());
    }

    #[test]
    fn the_trunk_runs_through_head_up_to_the_newest_commit_that_continues_it() {
        let (_dir, repo, _) = same_timestamp_repo();
        let graph = all(&repo);
        let oid = |subject: &str| {
            graph.commits.iter().find(|c| c.message_subject == subject).unwrap().oid.clone()
        };
        assert_eq!(graph.trunk, graph.head);
        // Behind main by m, c3 and c4; `f1` also starts from c2.
        repo.set_head_detached(git2::Oid::from_str(&oid("m merge feature")).unwrap()).unwrap();
        assert_eq!(all(&repo).trunk, Some(oid("c4 newest")));
        // A second parent does not continue the line.
        repo.set_head_detached(git2::Oid::from_str(&oid("f2")).unwrap()).unwrap();
        assert_eq!(all(&repo).trunk, Some(oid("f2")));
    }

    #[test]
    fn an_empty_repository_has_no_history() {
        let (_dir, repo) = empty_repo();
        let graph = all(&repo);
        assert!(graph.commits.is_empty() && graph.head.is_none());
        assert!(find_commits(&repo, "c", None, GraphScope::All, 10).unwrap().is_empty());
    }

    /// The same commits, parents and order as git itself, on a random history of
    /// branches, merges, octopuses and separate roots.
    #[test]
    fn the_history_is_the_one_git_shows() {
        let (dir, repo) = empty_repo();
        // xorshift: the same history on every run
        let mut seed = 0x9E37_79B9_7F4A_7C15_u64;
        let mut below = |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        let mut tips: Vec<git2::Oid> = vec![commit_at(&repo, "root", &[], T0)];
        for i in 1..400 {
            let mut parents = Vec::new();
            if below(60) > 0 {
                for _ in 0..[1, 1, 1, 1, 2, 2, 3][below(7)] {
                    let tip = tips[below(tips.len())];
                    if !parents.contains(&tip) {
                        parents.push(tip);
                    }
                }
            }
            let replaces = tips.iter().position(|t| Some(t) == parents.first());
            let oid = commit_at(&repo, &format!("c{i}"), &parents, T0 + i);
            match replaces {
                Some(tip) if below(4) > 0 => tips[tip] = oid,
                _ => tips.push(oid),
            }
        }
        for (i, tip) in tips.iter().enumerate() {
            let kind = ["heads", "remotes/origin", "tags"][i % 3];
            repo.reference(&format!("refs/{kind}/r{i}"), *tip, true, "").unwrap();
        }
        repo.set_head_detached(tips[0]).unwrap();

        for (scope, revs) in [(GraphScope::All, "--all"), (GraphScope::Head, "HEAD")] {
            let ours: String = commit_graph(&repo, MAX_PAGE, 0, scope)
                .unwrap()
                .commits
                .iter()
                .map(|c| format!("{} {}\n", c.oid, c.parent_oids.join(" ")))
                .collect();
            let theirs = git(dir.path(), &["log", "--date-order", "--format=%H %P", revs]);
            assert_eq!(ours, theirs, "{revs}");
        }
    }

    #[test]
    fn refs_of_every_kind_are_listed_and_followed() {
        let (dir, repo) = init_repo();
        let base = repo.head().unwrap().target().unwrap();
        let tagged = commit_at(&repo, "only tagged", &[base], T0);
        let fetched = commit_at(&repo, "only fetched", &[base], T0 + 1);
        repo.remote("origin", "https://example.test/r.git").unwrap();
        repo.remote("team/origin", "https://example.test/t.git").unwrap();
        repo.reference("refs/remotes/origin/main", base, true, "").unwrap();
        repo.reference("refs/remotes/team/origin/x/y", fetched, true, "").unwrap();
        repo.reference_symbolic("refs/remotes/origin/HEAD", "refs/remotes/origin/main", true, "")
            .unwrap();
        let sig = repo.signature().unwrap();
        repo.tag("v1", &repo.find_object(tagged, None).unwrap(), &sig, "one", false).unwrap();
        // A tag on a tree has no place in the history.
        let tree = repo.find_commit(base).unwrap().tree().unwrap();
        repo.tag_lightweight("tree", tree.as_object(), false).unwrap();

        let graph = all(&repo);

        let refs: Vec<_> = graph
            .refs
            .iter()
            .map(|r| (r.name.as_str(), r.kind, r.remote.as_deref(), r.oid.clone()))
            .collect();
        assert_eq!(
            refs,
            [
                ("main", GraphRefKind::Branch, None, base.to_string()),
                ("origin/main", GraphRefKind::Remote, Some("origin"), base.to_string()),
                ("team/origin/x/y", GraphRefKind::Remote, Some("team/origin"), fetched.to_string()),
                ("v1", GraphRefKind::Tag, None, tagged.to_string()),
            ]
        );
        assert_eq!(graph.head_branch.as_deref(), Some("main"));
        assert_eq!(graph.total, 3);
        assert_eq!(commit_graph(&repo, 9, 0, GraphScope::Head).unwrap().total, 1);

        // Moving a ref or HEAD makes another version, a working-tree change not.
        std::fs::write(dir.path().join("new.txt"), "x").unwrap();
        assert_eq!(all(&repo).version, graph.version);
        repo.set_head_detached(base).unwrap();
        let detached = all(&repo);
        assert_ne!(detached.version, graph.version);
        assert_eq!((detached.head, detached.head_branch), (Some(base.to_string()), None));
    }

    #[test]
    fn a_stash_is_right_above_its_base_and_its_other_parents_are_not_shown() {
        let (dir, repo) = init_repo();
        let run = |args: &[&str]| git(dir.path(), args);
        let write = |name: &str, text: &str| std::fs::write(dir.path().join(name), text).unwrap();
        let base = commit_file(&repo, "a.txt", "1\n", "base");
        let before = all(&repo);
        assert!(!repo.path().join("logs/refs/stash").exists());

        write("a.txt", "staged\n");
        run(&["add", "a.txt"]);
        write("new.txt", "untracked\n");
        run(&["stash", "push", "-q", "-u", "-m", "older"]);
        let newest = commit_file(&repo, "a.txt", "2\n", "newest");
        write("a.txt", "3\n");
        run(&["stash", "push", "-q", "-m", "latest"]);

        let graph = all(&repo);
        let shown = subjects(&graph.commits);
        assert_eq!(shown[..4], ["On main: latest", "newest", "On main: older", "base"]);
        assert_eq!(graph.total, before.total + 3);
        assert_eq!(graph.commits[0].parent_oids, [newest.to_string()]);
        assert_eq!(graph.commits[2].parent_oids, [base.to_string()]);
        assert_eq!(graph.trunk, Some(newest.to_string()));
        let stashes: Vec<_> =
            graph.refs.iter().filter(|r| r.kind == GraphRefKind::Stash).cloned().collect();
        assert_eq!(stashes[0].name, "stash@{0}");
        assert_eq!(stashes[1].oid, graph.commits[2].oid);

        // Pages and the search go by the same list, the current branch has none.
        let page = commit_graph(&repo, 2, 1, GraphScope::All).unwrap();
        assert_eq!(subjects(&page.commits), ["newest", "On main: older"]);
        let found = find_commits(&repo, "older", None, GraphScope::All, 9).unwrap();
        assert_eq!((found.len(), found[0].parent_oids.len()), (1, 1));
        let head = commit_graph(&repo, 9, 0, GraphScope::Head).unwrap();
        assert_eq!(head.total, before.total + 1);
        assert!(head.refs.iter().all(|r| r.kind != GraphRefKind::Stash));

        // On a commit that no branch has any more, and with a branch on a stash.
        run(&["reset", "-q", "--hard", &base.to_string()]);
        assert_eq!(subjects(&all(&repo).commits)[..2], ["On main: latest", "newest"]);
        run(&["branch", "kept", "stash@{0}"]);
        let commits = all(&repo).commits;
        let latest: Vec<_> =
            commits.iter().filter(|c| c.message_subject == "On main: latest").collect();
        assert_eq!((latest.len(), latest[0].parent_oids.len()), (1, 2));
        run(&["branch", "-D", "kept"]);

        run(&["stash", "drop", "-q", "stash@{1}"]);
        assert!(!subjects(&all(&repo).commits).contains(&"On main: older"));
    }

    #[test]
    fn a_shallow_clone_ends_where_it_was_cut() {
        let (dir, _repo, _) = same_timestamp_repo();
        let clone = tempfile::TempDir::new().unwrap();
        let url = format!("file://{}", dir.path().display());
        git(clone.path(), &["clone", "-q", "--depth", "3", "--no-single-branch", &url, "."]);
        let repo = git2::Repository::open(clone.path()).unwrap();

        let ours: String = all(&repo)
            .commits
            .iter()
            .map(|c| format!("{} {}\n", c.oid, c.parent_oids.join(" ")))
            .collect();

        assert_eq!(ours, git(clone.path(), &["log", "--date-order", "--format=%H %P", "--all"]));
    }

    #[test]
    fn search_follows_the_order_of_the_graph_the_scope_and_the_limit() {
        let (_dir, repo, expected) = same_timestamp_repo();
        let find = |query: &str, author, scope, limit| {
            let found = find_commits(&repo, query, author, scope, limit).unwrap();
            subjects(&found).into_iter().map(str::to_string).collect::<Vec<_>>()
        };
        let with_c: Vec<&str> = expected.iter().copied().filter(|s| s.contains('c')).collect();

        assert_eq!(find("C", None, GraphScope::All, 100), with_c);
        assert_eq!(find("c", None, GraphScope::All, 2), &with_c[..2]);
        assert_eq!(find("", Some("test@test.com"), GraphScope::All, 100), expected);
        assert_eq!(find("c1", Some("Test <test@test.com>"), GraphScope::All, 100), ["c1"]);
        assert!(find("", Some("Test <other@test.com>"), GraphScope::All, 100).is_empty());

        let f2 = repo.find_reference("refs/heads/feature").unwrap().target().unwrap().to_string();
        assert_eq!(find(&f2[..8], None, GraphScope::All, 9), ["f2"]);

        let c1 = &all(&repo).commits[6].oid;
        repo.set_head_detached(git2::Oid::from_str(c1).unwrap()).unwrap();
        assert_eq!(find("f", None, GraphScope::Head, 9), Vec::<String>::new());
    }

    #[test]
    fn replaced_and_grafted_commits_are_shown_as_git_shows_them() {
        let (_dir, repo) = init_repo();
        let run = |args: &[&str]| crate::gitflow::test_support::git(&repo, args);
        let commits: Vec<String> = (0..5)
            .map(|i| commit_file(&repo, "a.txt", &format!("{i}\n"), &format!("c{i}")).to_string())
            .collect();
        let shown = || -> String {
            let lines = all(&repo).commits.into_iter();
            lines.map(|c| format!("{} {} {}\n", c.oid, c.parent_oids.join(" "), c.message_subject)).collect()
        };
        let log = || run(&["log", "--date-order", "--format=%H %P %s"]) + "\n";
        assert_eq!(shown(), log());

        run(&["replace", "--graft", &commits[3], &commits[0]]);
        assert_eq!(shown(), log());
        assert!(!shown().contains(" c2\n"));
        let details = crate::git::history::commit_details(&repo, &commits[3]).unwrap();
        assert_eq!((details.oid, details.parent_oids), (commits[3].clone(), vec![commits[0].clone()]));

        let tree = format!("{}^{{tree}}", commits[1]);
        let other = run(&["commit-tree", &tree, "-p", &commits[0], "-m", "reworded"]);
        run(&["replace", "-d", &commits[3]]);
        run(&["replace", &commits[1], &other]);
        assert_eq!(shown(), log());
        assert!(shown().contains("reworded"));
        run(&["config", "core.useReplaceRefs", "false"]);
        assert_eq!(shown(), log());
        let details = crate::git::history::commit_details(&repo, &commits[1]).unwrap();
        assert_eq!(details.message.trim_end(), "c1");
        run(&["replace", "-d", &commits[1]]);

        std::fs::create_dir_all(repo.path().join("info")).unwrap();
        let grafts = format!("{} {}\n", commits[4], commits[1]);
        std::fs::write(repo.path().join("info/grafts"), grafts).unwrap();
        let repo = git2::Repository::open(repo.path()).unwrap();
        assert_eq!(all(&repo).total, 4);
    }

    #[test]
    fn latin1_commit_is_readable_and_searchable() {
        let (_dir, repo) = init_repo();
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        let mut raw = format!("tree {}\nparent {}\n", head.tree_id(), head.id()).into_bytes();
        raw.extend_from_slice(b"author Ren\xe9 <r@x> 1700000000 +0100\n");
        raw.extend_from_slice(b"committer Ren\xe9 <r@x> 1700000000 +0100\n");
        raw.extend_from_slice(b"encoding ISO-8859-1\n\nfix: caf\xe9\n");
        let oid = repo.odb().unwrap().write(git2::ObjectType::Commit, &raw).unwrap();
        repo.reference("refs/heads/main", oid, true, "").unwrap();

        let found = find_commits(&repo, "CAF\u{c9}", None, GraphScope::All, 5).unwrap();
        assert_eq!(subjects(&found), ["fix: caf\u{e9}"]);
        assert_eq!(found[0].author_name, "Ren\u{e9}");
    }
}
