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
    without_terminal("git")
}

/// `program`, which is git or what it runs, set up to run without a terminal.
pub(crate) fn without_terminal(program: &str) -> Command {
    let mut command = Command::new(program);
    // Nobody could answer a prompt: the operation would hang.
    command.env("GIT_TERMINAL_PROMPT", "0");
    // Messages are read here. Not LC_ALL: hooks and filters may need UTF-8.
    command.env("LANGUAGE", "en");
    // Whatever the machine is configured with.
    #[cfg(test)]
    command.env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1");
    #[cfg(target_os = "linux")]
    without_app_image(&mut command);
    #[cfg(target_os = "macos")]
    command.envs(shell_environment().iter().map(|(name, value)| (name, value)));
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
        const SIGTERM: i32 = 15;
        const SIGKILL: i32 = 9;
        // Asked nicely, git removes its lock files, which would block the next one.
        killpg(child.id() as i32, SIGTERM);
        for _ in 0..100 {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        killpg(child.id() as i32, SIGKILL);
    }
    #[cfg(windows)]
    let _ = without_terminal("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).output();
    let _ = child.kill();
}

/// An AppImage starts with the paths of its own libraries, Python and GTK in the
/// environment. They break the programs of the system: git runs hooks with them.
#[cfg(target_os = "linux")]
pub(crate) fn without_app_image(command: &mut Command) {
    let Some(folder) = std::env::var_os("APPDIR").filter(|folder| !folder.is_empty()) else { return };
    for (name, value) in std::env::vars_os() {
        let Some(value) = without_folder(&value, &folder) else { continue };
        if value.is_empty() {
            command.env_remove(name);
        } else {
            command.env(name, value);
        }
    }
}

/// `value`, a list of paths, without those in `folder`. None if there are none.
#[cfg(target_os = "linux")]
fn without_folder(value: &std::ffi::OsStr, folder: &std::ffi::OsStr) -> Option<std::ffi::OsString> {
    let all: Vec<_> = std::env::split_paths(value).collect();
    let kept: Vec<_> =
        all.iter().filter(|p| !p.starts_with(folder) && !p.as_os_str().is_empty()).collect();
    all.iter().any(|p| p.starts_with(folder)).then(|| std::env::join_paths(kept).unwrap_or_default())
}

/// An app started from the Finder does not get what the shell sets: the PATH,
/// where hooks expect to find node, gpg or git-lfs, the proxy of the network
/// and the agent that holds the SSH keys. Ask the login shell for it, once.
#[cfg(target_os = "macos")]
fn shell_environment() -> &'static [(String, String)] {
    static ENVIRONMENT: std::sync::OnceLock<Vec<(String, String)>> = std::sync::OnceLock::new();
    ENVIRONMENT.get_or_init(|| {
        let path = std::env::var("PATH").unwrap_or_default();
        if path.split(':').any(|dir| dir.starts_with("/opt/") || dir == "/usr/local/bin") {
            return Vec::new(); // started from a shell
        }
        let (send, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
            let output = Command::new(shell)
                .args(["-ilc", "printf '\\0'; /usr/bin/env -0"])
                .stdin(Stdio::null())
                .output();
            let _ = send.send(output);
        });
        // A profile that waits for something must not block the app.
        let from_shell = receive.recv_timeout(std::time::Duration::from_secs(5));
        let output = from_shell.ok().and_then(Result::ok).map(|output| output.stdout);
        let mut environment = parse_environment(&output.unwrap_or_default());
        if !environment.iter().any(|(name, value)| name == "PATH" && value.contains("/bin")) {
            environment.push(("PATH".to_string(), format!("{path}:/opt/homebrew/bin:/usr/local/bin")));
        }
        environment
    })
}

/// The variables that matter to git, after whatever the profile printed.
#[cfg(target_os = "macos")]
fn parse_environment(output: &[u8]) -> Vec<(String, String)> {
    let output = String::from_utf8_lossy(output);
    let variables = output.split('\0').skip(1).filter_map(|line| line.split_once('='));
    variables
        .filter(|(name, _)| {
            let proxy = ["http_proxy", "https_proxy", "all_proxy", "no_proxy"];
            matches!(*name, "PATH" | "SSH_AUTH_SOCK") || proxy.contains(&&*name.to_lowercase())
        })
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

/// For what is asked to a server without git, through the same proxy.
pub(crate) fn http_client() -> reqwest::Client {
    let builder = reqwest::Client::builder();
    #[cfg(target_os = "macos")]
    let builder = with_proxies(builder, shell_environment());
    builder.build().unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn with_proxies(
    mut builder: reqwest::ClientBuilder,
    environment: &[(String, String)],
) -> reqwest::ClientBuilder {
    use reqwest::{NoProxy, Proxy};
    let get = |name: &str| {
        let found = environment.iter().find(|(n, _)| n.eq_ignore_ascii_case(name));
        found.map(|(_, value)| value.as_str()).filter(|v| !v.is_empty())
    };
    let exceptions = get("no_proxy").and_then(NoProxy::from_string);
    let https = get("https_proxy").map(Proxy::https);
    let http = get("http_proxy").map(Proxy::http);
    let all = get("all_proxy").map(Proxy::all);
    // The first that applies is used.
    for proxy in [https, http, all].into_iter().flatten().flatten() {
        builder = builder.proxy(proxy.no_proxy(exceptions.clone()));
    }
    builder
}

#[cfg(target_os = "macos")]
fn search_path() -> String {
    let from_shell = shell_environment().iter().find(|(name, _)| name == "PATH");
    from_shell.map_or_else(|| std::env::var("PATH").unwrap_or_default(), |(_, path)| path.clone())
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

/// Whether this clone left files with its server, to get them when needed.
pub(crate) fn is_partial_clone(repo: &git2::Repository) -> Result<bool, git2::Error> {
    let config = repo.config()?.snapshot()?;
    Ok(config.entries(Some("remote\\..*\\.promisor"))?.next().is_some()
        || config.get_string("extensions.partialclone").is_ok())
}

/// Have the files that `commit` changed at hand. A partial clone downloads those
/// of past commits when they are needed, which libgit2 cannot do.
pub(crate) fn download_missing_files(
    repo: &git2::Repository,
    commit: git2::Oid,
) -> Result<(), GitError> {
    if is_partial_clone(repo)? && git_available() {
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

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn what_an_app_image_adds_to_the_environment_is_taken_out() {
        let cleaned = |value: &str| {
            without_folder(value.as_ref(), "/tmp/.mount_x".as_ref()).map(|v| v.into_string().unwrap())
        };
        assert_eq!(cleaned("/tmp/.mount_x/usr/bin/:/usr/bin:/bin").as_deref(), Some("/usr/bin:/bin"));
        assert_eq!(cleaned("/tmp/.mount_x/usr/").as_deref(), Some(""));
        assert_eq!(cleaned("/tmp/.mount_x//usr/lib/:").as_deref(), Some(""));
        assert_eq!(cleaned("/usr/bin::/tmp/.mount_xy"), None);
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn what_is_asked_without_git_goes_through_the_proxy_of_the_shell() {
        use std::io::{BufRead, BufReader};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}", server.local_addr().unwrap());
        let asked = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut line = String::new();
            BufReader::new(&stream).read_line(&mut line).unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
            line
        });
        let environment = [
            ("http_proxy".to_string(), address),
            ("NO_PROXY".to_string(), "other.invalid".to_string()),
        ];

        let client = with_proxies(reqwest::Client::builder(), &environment).build().unwrap();
        client.get("http://api.invalid/user").send().await.unwrap();

        assert_eq!(asked.join().unwrap(), "GET http://api.invalid/user HTTP/1.1\r\n");
        assert!(client.get("http://other.invalid/").send().await.is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_git_that_is_ended_leaves_no_lock() {
        use crate::gitflow::test_support::{commit_file, init_repo, write_file};
        use std::os::unix::fs::PermissionsExt;
        let (dir, repo) = init_repo();
        commit_file(&repo, "a", "1", "a");
        write_file(&repo, "a", "2");
        let hook = repo.path().join("hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\ntouch started\nsleep 60\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut child =
            git_command().args(["commit", "-qam", "b"]).current_dir(dir.path()).spawn().unwrap();
        while !dir.path().join("started").exists() {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let lock = repo.path().join("index.lock");
        assert!(lock.exists());

        end(&mut child);

        assert!(!lock.exists());
    }

    #[tokio::test]
    async fn what_is_asked_without_git_goes_through_a_socks_proxy() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("socks5h://{}", server.local_addr().unwrap());
        let proxy = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let mut greeting = [0; 3];
            stream.read_exact(&mut greeting).unwrap();
            assert_eq!(greeting, [5, 1, 0]); // version 5, no password
            stream.write_all(&[5, 0]).unwrap();
            let mut head = [0; 5];
            stream.read_exact(&mut head).unwrap();
            let mut name = vec![0; head[4] as usize + 2];
            stream.read_exact(&mut name).unwrap();
            stream.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).unwrap();
            let _ = stream.read(&mut [0; 1000]).unwrap();
            stream.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 5\r\n\r\nhello").unwrap();
            String::from_utf8(name[..name.len() - 2].to_vec()).unwrap()
        });
        let environment = [("ALL_PROXY".to_string(), address)];
        let client = with_proxies(reqwest::Client::builder(), &environment).build().unwrap();
        let answer = client.get("http://api.example.test/").send().await.unwrap();
        assert_eq!(answer.text().await.unwrap(), "hello");
        // The proxy finds the server: its name may mean nothing here.
        assert_eq!(proxy.join().unwrap(), "api.example.test");
    }

    #[test]
    fn the_proxy_and_the_ssh_agent_of_the_shell_are_used() {
        let printed = b"Welcome!\nA=b\0PATH=/usr/bin:/opt/x/bin\0EDITOR=vi\0https_proxy=http://p:1\0\
            SSH_AUTH_SOCK=/tmp/agent\0MULTI=a\nPATH=no\0";
        let expected = [
            ("PATH", "/usr/bin:/opt/x/bin"),
            ("https_proxy", "http://p:1"),
            ("SSH_AUTH_SOCK", "/tmp/agent"),
        ];
        assert_eq!(parse_environment(printed), expected.map(|(n, v)| (n.to_string(), v.to_string())));
    }
}
