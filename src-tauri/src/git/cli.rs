//! What libgit2 does not do: run hooks, sign commits, apply external filters.
//! The user's own `git` is called for those.

use std::io::Write;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};

use crate::git::error::GitError;
use crate::git::transport::give_up_on_silence;

/// Hooks `git commit` runs.
const COMMIT_HOOKS: [&str; 4] = ["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit"];

/// `git`, set up to run without a terminal.
pub(crate) fn git_command() -> Command {
    let mut command = Command::new("git");
    // Nobody could answer a prompt: the operation would hang.
    command.env("GIT_TERMINAL_PROMPT", "0");
    // Messages are read here. Not LC_ALL: hooks and filters may need UTF-8.
    command.env("LANGUAGE", "en");
    // Whatever the machine is configured with.
    #[cfg(test)]
    command.env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1");
    #[cfg(target_os = "macos")]
    command.env("PATH", search_path());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // ssh asks for passphrases on the terminal the app was started from,
        // where nobody looks. Without one it fails, and says why.
        // SAFETY: setsid is allowed between fork and exec.
        unsafe {
            command.pre_exec(|| {
                setsid();
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[cfg(unix)]
unsafe extern "C" {
    fn setsid() -> i32;
    fn killpg(group: i32, signal: i32) -> i32;
}

/// End a `git_command` and the programs it started: ssh, hooks, filters.
pub(crate) fn end(child: &mut Child) {
    #[cfg(unix)]
    // SAFETY: a plain system call. The child leads its own group, see above, and
    // its number is not given to another process before `wait`.
    unsafe {
        const SIGKILL: i32 = 9;
        killpg(child.id() as i32, SIGKILL);
    }
    #[cfg(windows)]
    let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).output();
    let _ = child.kill();
}

/// An app started from the Finder does not get the shell's PATH, where hooks
/// expect to find node, gpg or git-lfs. Ask the login shell for it, once.
#[cfg(target_os = "macos")]
fn search_path() -> &'static str {
    static PATH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        let path = std::env::var("PATH").unwrap_or_default();
        if path.split(':').any(|dir| dir.starts_with("/opt/") || dir == "/usr/local/bin") {
            return path; // started from a shell
        }
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
            let output = Command::new(shell)
                .args(["-ilc", "printf '\\n%s' \"$PATH\""])
                .stdin(Stdio::null())
                .output();
            let _ = send.send(output);
        });
        // A profile that waits for something must not block the app.
        let from_shell = receive.recv_timeout(std::time::Duration::from_secs(5));
        let from_shell = from_shell.ok().and_then(Result::ok).and_then(|output| {
            let text = String::from_utf8(output.stdout).ok()?;
            text.lines().last().filter(|line| line.contains("/bin")).map(str::to_string)
        });
        from_shell.unwrap_or_else(|| format!("{path}:/opt/homebrew/bin:/usr/local/bin"))
    })
}

/// Whether there is a git to call. It writes working trees the way the user's
/// other tools expect: filters, sparse checkouts, submodules, merge drivers.
/// libgit2, which knows none of these, only stands in when git is missing.
pub(crate) fn git_available() -> bool {
    static AVAILABLE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        // Without the developer tools, /usr/bin/git only offers to install them.
        #[cfg(target_os = "macos")]
        if search_path().split(':').find(|dir| std::path::Path::new(dir).join("git").exists()) == Some("/usr/bin")
            && !Command::new("xcode-select").arg("-p").output().is_ok_and(|o| o.status.success())
        {
            return false;
        }
        git_command().arg("--version").output().is_ok_and(|o| o.status.success())
    })
}

/// Run git in the working tree of `repo`. The error is what git printed.
pub(crate) fn run_git(
    repo: &git2::Repository,
    args: &[&str],
    envs: &[(&str, String)],
    input: &[u8],
) -> Result<Vec<u8>, String> {
    let mut command = git_command();
    // In a partial clone, any command may have to download files.
    if let Ok(config) = repo.config() {
        give_up_on_silence(&mut command, &config);
    }
    let mut child = command
        .args(args)
        .envs(envs.iter().map(|(name, value)| (name, value)))
        .current_dir(repo.workdir().unwrap_or(repo.path()))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("the git command could not be started ({e})"))?;
    let written = child.stdin.take().map_or(Ok(()), |mut stdin| stdin.write_all(input));
    let output = child.wait_with_output().map_err(|e| e.to_string())?;
    // `repo` keeps the index in memory; git may have written another.
    if let Ok(mut index) = repo.index() {
        let _ = index.read(true);
    }
    if output.status.success() {
        return written.map(|()| output.stdout).map_err(|e| e.to_string());
    }
    let printed = [output.stderr, output.stdout].concat();
    let printed = String::from_utf8_lossy(&printed);
    // Linters run by a hook can print pages; the end says what is wrong.
    let lines: Vec<&str> = printed.trim().lines().collect();
    Err(lines[lines.len().saturating_sub(20)..].join("\n"))
}

/// Have the files that `commit` changed at hand. A partial clone downloads those
/// of past commits when they are needed, which libgit2 cannot do.
pub(crate) fn download_missing_files(
    repo: &git2::Repository,
    commit: git2::Oid,
) -> Result<(), GitError> {
    let mut partial = repo.config()?.snapshot()?.entries(Some("remote\\..*\\.promisor"))?.next().is_some();
    partial |= repo.config()?.get_string("extensions.partialclone").is_ok();
    if partial && git_available() {
        let commit = commit.to_string();
        let show = ["show", "--first-parent", "-m", "--format=", "--numstat", "--no-ext-diff"];
        run_git(repo, &[&show, &["--no-textconv", &commit][..]].concat(), &[], &[])
            .map_err(|e| {
                GitError::OperationFailed(format!("The files of this commit are missing: {e}"))
            })?;
    }
    Ok(())
}

/// Whether git would run the hook `name` in this repository.
pub(crate) fn has_hook(repo: &git2::Repository, name: &str) -> bool {
    let configured = repo.config().and_then(|c| c.get_path("core.hooksPath"));
    let hooks: PathBuf = match configured {
        Ok(path) => repo.workdir().unwrap_or(repo.path()).join(path),
        Err(_) => repo.commondir().join("hooks"),
    };
    let Ok(metadata) = hooks.join(name).metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.is_file() && metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    metadata.is_file()
}

/// Run a hook that git runs once something is done. Its failure changes nothing.
pub(crate) fn run_hook(repo: &git2::Repository, name: &str, args: &[&str]) {
    if has_hook(repo, name) {
        let _ = run_git(repo, &[&["hook", "run", name, "--"], args].concat(), &[], &[]);
    }
}

/// Whether commits of this repository are to be signed.
pub(crate) fn signs_commits(repo: &git2::Repository) -> bool {
    repo.config().and_then(|c| c.get_bool("commit.gpgsign")).unwrap_or(false)
}

/// Whether a commit made by libgit2 would skip something the user set up.
pub(crate) fn commit_needs_git(repo: &git2::Repository) -> bool {
    // Work that `git merge --autostash` put aside comes back with the commit.
    signs_commits(repo)
        || repo.path().join("MERGE_AUTOSTASH").exists()
        || COMMIT_HOOKS.iter().any(|hook| has_hook(repo, hook))
}

/// Commit the index with `git commit`, on behalf of `author` if given. Also
/// concludes a merge, cherry-pick or revert in progress.
pub(crate) fn commit_with_git(
    repo: &git2::Repository,
    message: &str,
    author: Option<&git2::Signature<'_>>,
    options: &[&str],
) -> Result<git2::Oid, GitError> {
    let mut envs = Vec::new();
    if let Some(author) = author {
        let when = author.when();
        let offset = when.offset_minutes();
        envs = vec![
            ("GIT_AUTHOR_NAME", String::from_utf8_lossy(author.name_bytes()).into_owned()),
            ("GIT_AUTHOR_EMAIL", String::from_utf8_lossy(author.email_bytes()).into_owned()),
            (
                "GIT_AUTHOR_DATE",
                format!("@{} {}{:02}{:02}", when.seconds(), when.sign(), offset.abs() / 60, offset.abs() % 60),
            ),
        ];
    }
    let args = [&["commit", "--quiet", "--file=-"], options].concat();
    run_git(repo, &args, &envs, message.as_bytes()).map_err(|printed| {
        GitError::OperationFailed(if printed.is_empty() {
            "The commit was refused by a hook, which gave no reason".to_string()
        } else {
            format!("Git refused the commit: {printed}")
        })
    })?;
    Ok(repo.head()?.peel_to_commit()?.id())
}
