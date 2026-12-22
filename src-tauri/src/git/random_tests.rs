//! Random operations, made by the app in one repository and by git in a copy.
//! Both must be in the same state after each of them.

use std::fs;

use git2::Repository;

use crate::git::branch::switch_to_local_branch;
use crate::git::commit::create_commit_in_repo;
use crate::git::merge::{abort_merge_in_repo, merge_branch_in_repo};
use crate::git::repository::unhide_racy_edits;
use crate::git::staging::{stage_all_in_repo, stage_paths, unstage_all_in_repo, unstage_paths};
use crate::git::stash::{restore_stash, save_stash};
use crate::gitflow::test_support::{git, init_repo};

const FILES: [&str; 5] = ["a", "b", "d/x", "d/y [1]", "é"];
const BRANCHES: [&str; 3] = ["main", "one", "two"];

/// xorshift: deterministic, and no dependency for it.
struct Random(u64);

impl Random {
    fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % limit as u64) as usize
    }
}

/// Everything the user can see, except for commit ids: the times differ.
fn state(repo: &Repository) -> String {
    let mut state = [
        ["status", "--porcelain", "--untracked-files=all"].as_slice(),
        &["ls-files", "--stage"],
        &["symbolic-ref", "HEAD"],
        &["for-each-ref", "--format=%(refname) %(tree) %(subject)"],
        &["rev-list", "--count", "HEAD"],
        &["stash", "list", "--format=%gs %T"],
    ]
    .map(|args| git(repo, args))
    .join("\n--\n");
    for file in FILES {
        let content = fs::read_to_string(repo.workdir().unwrap().join(file)).unwrap_or_default();
        state.push_str(&format!("\n-- {file}\n{content}"));
    }
    state
}

fn edit(repo: &Repository, file: &str, line: usize, text: Option<usize>) {
    let path = repo.workdir().unwrap().join(file);
    let Some(text) = text else {
        let _ = fs::remove_file(path);
        return;
    };
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let old = fs::read_to_string(&path).unwrap_or_else(|_| "same\n".repeat(12));
    let mut lines: Vec<String> = old.lines().map(str::to_string).collect();
    let line = line % lines.len();
    lines[line] = format!("text {text}");
    fs::write(path, lines.join("\n") + "\n").unwrap();
}

fn compare(seed: u64, steps: usize) {
    let mut random = Random(seed);
    let (app_dir, _app) = init_repo();
    let (git_dir, by_git) = init_repo();
    let date = [("GIT_AUTHOR_DATE", "@1700000000 +0000"), ("GIT_COMMITTER_DATE", "@1700000000 +0000")]
        .map(|(name, value)| (name, value.to_string()));
    let cli = |args: &[&str]| crate::git::cli::run_git(&by_git, args, &date, &[]).map(drop);
    let mut log = Vec::new();

    for step in 0..steps {
        // Opened for each command, as the app does.
        let mut app = Repository::open(app_dir.path()).unwrap();
        let _ = unhide_racy_edits(&app);
        let file = FILES[random.below(FILES.len())];
        let branch = BRANCHES[random.below(BRANCHES.len())];
        let (line, text) = (random.below(12), random.below(100));
        let message = format!("commit {step}");
        let (what, by_app, by_git) = match random.below(20) {
            0..=6 => {
                let text = (random.below(6) > 0).then_some(text);
                edit(&app, file, line, text);
                edit(&by_git, file, line, text);
                (format!("edit {file} {line} {text:?}"), Ok(()), Ok(()))
            }
            7..=8 => (format!("stage {file}"), {
                stage_paths(&app, &[file])
            }, cli(&["add", "--all", "--", &format!(":(literal){file}")])),
            9 => (format!("unstage {file}"), unstage_paths(&app, &[file]),
                cli(&["reset", "--quiet", "--", &format!(":(literal){file}")])),
            10 => ("stage all".into(), stage_all_in_repo(&app), cli(&["add", "--all"])),
            11 => ("unstage all".into(), unstage_all_in_repo(&app), cli(&["read-tree", "--reset", "HEAD"])),
            12..=14 => (message.clone(), create_commit_in_repo(&app, &message, false).map(drop),
                cli(&["commit", "--quiet", "-m", &message])),
            15 => {
                if app.find_branch(branch, git2::BranchType::Local).is_err() {
                    git(&app, &["branch", branch]);
                    git(&by_git, &["branch", branch]);
                }
                (format!("switch {branch}"), switch_to_local_branch(&app, branch), cli(&["checkout", "--quiet", branch]))
            }
            16 => (format!("merge {branch}"), merge_branch_in_repo(&app, branch).map(drop), cli(&["merge", "--quiet", "--no-edit", branch])),
            17 => ("abort".into(), abort_merge_in_repo(&app), cli(&["merge", "--abort"])),
            18 => ("stash".into(), save_stash(&mut app, Some("s"), true).map(drop), cli(&["stash", "push", "--quiet", "-u", "-m", "s"])),
            _ => {
                let Ok(top) = app.refname_to_id("refs/stash") else { continue };
                let popped = restore_stash(&mut app, &top.to_string(), true);
                // Where the app refuses, git may apply half of the stash.
                let refused = popped.as_ref().is_err_and(|e| e.to_string().contains("also changed"));
                let theirs = if refused { Ok(()) } else { cli(&["stash", "pop", "--quiet"]) };
                ("pop".into(), popped, theirs)
            }
        };
        log.push(format!("{what}: {by_app:?} / {by_git:?}"));
        let (ours, theirs) = (state(&app), state(&Repository::open(git_dir.path()).unwrap()));
        assert_eq!(ours, theirs, "seed {seed}, after:\n{}", log.join("\n"));
    }
    git(&Repository::open(app_dir.path()).unwrap(), &["fsck", "--strict"]);
}

#[test]
fn random_operations_leave_the_same_repository_as_git() {
    // RANDOM_SEEDS=1000 to look further.
    let seeds = std::env::var("RANDOM_SEEDS").ok().and_then(|n| n.parse().ok()).unwrap_or(1);
    let next = std::sync::atomic::AtomicU64::new(1);
    std::thread::scope(|scope| {
        for _ in 0..seeds.min(8) {
            scope.spawn(|| {
                loop {
                    let seed = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    if seed > seeds {
                        break;
                    }
                    compare(seed, 60);
                }
            });
        }
    });
}
