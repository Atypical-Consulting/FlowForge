//! Fetching, pushing and cloning with the user's own `git`.
//!
//! libgit2 has a transport of its own, which knows nothing of `~/.ssh/config`,
//! proxies, extra headers, private certificate authorities or credentials that
//! expired, and shows nothing of what the server says.

use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::git::askpass::{Question, Questions};
use crate::git::cli::{end, git_command};
use crate::git::error::GitError;
use crate::git::remote::{PROGRESS_INTERVAL, at_most_every};

/// Seconds without a single byte from the server before giving up. A server that
/// is only busy says so every few seconds.
const PATIENCE: u32 = 120;

pub(crate) const UNKNOWN_HOST_KEY: &str = "the server's SSH key is unknown. Connect once with ssh in a \
    terminal to check and accept it";
const CHANGED_HOST_KEY: &str = "the server's SSH key is not the one it had before. Someone may be \
    posing as the server: ask who runs it before removing the old key from ~/.ssh/known_hosts";
const NO_SSH_KEY: &str = "the server accepted none of your SSH keys. A key with a passphrase has \
    to be loaded with ssh-add";
const NO_CREDENTIALS: &str = "the server asks for a user name and password, and Git has none \
    saved for it. Sign in once with git in a terminal, or set up a credential helper";

/// A "Receiving objects:  45% (450/1000), 1.20 MiB" that git printed.
#[derive(Debug, PartialEq)]
pub(crate) struct Progress<'a> {
    pub phase: &'a str,
    pub current: u32,
    pub total: u32,
    pub bytes: u64,
}

fn parse_progress(line: &str) -> Option<Progress<'_>> {
    let (phase, rest) = line.split_once(':')?;
    let (percent, rest) = rest.split_once("% (")?;
    percent.trim().parse::<u8>().ok()?;
    let (counts, rest) = rest.split_once(')')?;
    let (current, total) = counts.split_once('/')?;
    let mut size = rest.trim_start_matches(", ").split_whitespace();
    let amount: f64 = size.next().and_then(|n| n.parse().ok()).unwrap_or(0.0);
    let unit = match size.next() {
        Some("KiB") => 1024.0,
        Some("MiB") => 1024.0 * 1024.0,
        Some("GiB") => 1024.0 * 1024.0 * 1024.0,
        _ => 1.0,
    };
    Some(Progress {
        phase,
        current: current.parse().ok()?,
        total: total.parse().ok()?,
        bytes: (amount * unit) as u64,
    })
}

/// What git prints when all goes well, which only hides what went wrong.
fn is_chatter(line: &str) -> bool {
    const CHATTER: [&str; 6] = [
        "Enumerating objects:",
        "Counting objects:",
        "Delta compression using",
        "Cloning into ",
        "hint:",
        "error: failed to push some refs to ",
    ];
    line.is_empty()
        || CHATTER.iter().any(|start| line.starts_with(start))
        || line.starts_with("Total ") && line.contains("(delta ")
}

/// Settings that make a dead connection end, unless the user made a choice.
pub(crate) fn give_up_on_silence(command: &mut std::process::Command, config: &git2::Config) {
    if config.get_string("http.lowSpeedTime").is_err() {
        command.args(["-c", "http.lowSpeedLimit=1", "-c"]);
        command.arg(format!("http.lowSpeedTime={PATIENCE}"));
    }
    let chosen = |name| std::env::var_os(name).is_some();
    if config.get_string("core.sshCommand").is_err() && !chosen("GIT_SSH_COMMAND") && !chosen("GIT_SSH") {
        command.arg("-c").arg(format!(
            "core.sshCommand=ssh -o ConnectTimeout=30 -o ServerAliveInterval={} -o ServerAliveCountMax=4",
            PATIENCE / 4
        ));
    }
}

/// Run a git command that may talk to a server, in `folder`. Returns whether it
/// succeeded, what it wrote to its output, and what it said besides its progress.
/// `on_question` puts a question of git or ssh on screen, for `answer_question`;
/// without it, nothing is asked and what needs an answer fails.
pub(crate) fn run(
    folder: Option<&Path>,
    args: &[&str],
    mut on_progress: impl FnMut(Progress) + Send + 'static,
    on_question: Option<impl Fn(Question)>,
    cancelled: impl Fn() -> bool,
) -> Result<(bool, String, String), String> {
    let config = match folder {
        Some(folder) => git2::Repository::open(folder).and_then(|repo| repo.config()),
        None => git2::Config::open_default(),
    };
    let mut command = git_command();
    give_up_on_silence(&mut command, &config.or_else(|_| git2::Config::new()).map_err(|e| e.to_string())?);
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    let mut questions = on_question.and_then(|show| Some((Questions::of(&mut command)?, show)));
    let mut child = command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("the git command could not be started ({e})"))?;

    let output = Arc::new(Mutex::new(Vec::new()));
    let (stdout, sink) = (child.stdout.take(), output.clone());
    let output_reader = std::thread::spawn(move || {
        for line in stdout.into_iter().flat_map(|out| BufReader::new(out).split(b'\n')).flatten() {
            if let Ok(mut output) = sink.lock() {
                output.push(String::from_utf8_lossy(&line).into_owned());
            }
        }
    });
    let said = Arc::new(Mutex::new(Vec::new()));
    let (stderr, sink) = (child.stderr.take(), said.clone());
    let reader = std::thread::spawn(move || {
        let mut due = at_most_every(PROGRESS_INTERVAL);
        let mut line = Vec::new();
        for byte in stderr.into_iter().flat_map(|err| BufReader::new(err).bytes()).flatten() {
            // Each update of the progress is written over the previous one.
            if byte != b'\r' && byte != b'\n' {
                line.push(byte);
                continue;
            }
            let text = String::from_utf8_lossy(&line).replace("\u{1b}[K", "");
            let text = text.trim_end();
            // What comes from the server, its progress included.
            let text = text.strip_prefix("remote:").map(|t| t.strip_prefix(' ').unwrap_or(t)).unwrap_or(text);
            if let Some(progress) = parse_progress(text) {
                if due() || progress.current == progress.total {
                    on_progress(progress);
                }
            } else if !is_chatter(text)
                && let Ok(mut said) = sink.lock()
            {
                said.push(text.to_string());
            }
            line.clear();
        }
    });

    let status = loop {
        if cancelled() {
            end(&mut child);
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if let Some((questions, show)) = &mut questions {
            questions.poll(show);
        }
        std::thread::sleep(Duration::from_millis(30));
    };
    drop(questions);
    // Something left running in the background may keep the pipes open.
    let ended = Instant::now();
    while !(reader.is_finished() && output_reader.is_finished()) && ended.elapsed() < Duration::from_secs(1) {
        std::thread::sleep(Duration::from_millis(5));
    }
    let text = |lines: &Mutex<Vec<String>>| {
        lines.lock().map(|lines| lines[lines.len().saturating_sub(20)..].join("\n")).unwrap_or_default()
    };
    Ok((status.success(), text(&output), text(&said)))
}

/// The error for what git said about a server.
pub(crate) fn error(said: &str) -> GitError {
    let has = |parts: &[&str]| parts.iter().any(|part| said.contains(part));
    let said = said.to_string();
    if has(&["HOST IDENTIFICATION HAS CHANGED"]) {
        GitError::OperationFailed(CHANGED_HOST_KEY.to_string())
    } else if has(&["Host key verification failed"]) {
        GitError::OperationFailed(UNKNOWN_HOST_KEY.to_string())
    } else if has(&["Permission denied (", "Too many authentication failures"]) {
        GitError::AuthenticationFailed(NO_SSH_KEY.to_string())
    } else if has(&["could not read Username", "could not read Password"]) {
        GitError::AuthenticationFailed(NO_CREDENTIALS.to_string())
    } else if has(&["Authentication failed for", "returned error: 401"]) {
        GitError::AuthenticationFailed("the server refused the user name and password".to_string())
    } else if has(&["Operation too slow"]) {
        GitError::NetworkError("the server stopped answering".to_string())
    } else if has(&["returned error:", "' not found", "SSL certificate"]) {
        // It answered: neither the network nor the credentials are to blame.
        GitError::OperationFailed(said)
    } else if has(&[
        "unable to access '",
        "Could not read from remote repository",
        "early EOF",
        "unexpected disconnect",
        "the remote end hung up",
        "RPC failed",
    ]) {
        GitError::NetworkError(said)
    } else {
        GitError::OperationFailed(said)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitflow::test_support::init_repo;
    use std::io::Write;

    fn fetch(repo: &git2::Repository) -> GitError {
        let sink: crate::git::remote::ProgressSink = Arc::new(|_| {});
        crate::git::remote::fetch_remote(repo, "origin", sink).unwrap_err()
    }

    #[test]
    fn a_fetch_uses_the_proxy_and_headers_of_the_user_and_repeats_the_server() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let (_dir, repo) = init_repo();
        repo.remote("origin", "http://git.invalid/x.git").unwrap();
        let mut config = repo.config().unwrap();
        config.set_str("http.proxy", &format!("http://{}", server.local_addr().unwrap())).unwrap();
        config.set_str("http.extraHeader", "X-Lab: yes").unwrap();
        let request = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let lines = BufReader::new(stream.try_clone().unwrap()).lines().map_while(Result::ok);
            let request: Vec<String> = lines.take_while(|line| !line.is_empty()).collect();
            let answer = "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\
                          Content-Length: 17\r\nConnection: close\r\n\r\nProject is locked";
            stream.write_all(answer.as_bytes()).unwrap();
            request
        });

        let err = fetch(&repo);

        let request = request.join().unwrap();
        assert!(request[0].starts_with("GET http://git.invalid/x.git/info/refs"), "{request:?}");
        assert!(request.contains(&"X-Lab: yes".to_string()), "{request:?}");
        assert!(matches!(&err, GitError::OperationFailed(m) if m.contains("Project is locked")), "{err:?}");
    }

    #[test]
    fn a_fetch_uses_the_ssh_of_the_user_and_explains_its_errors() {
        let (_dir, repo) = init_repo();
        repo.remote("origin", "work:team/x.git").unwrap();
        for (said, explained) in [
            ("Host key verification failed.", UNKNOWN_HOST_KEY),
            ("@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @", CHANGED_HOST_KEY),
            ("me@work: Permission denied (publickey).", NO_SSH_KEY),
        ] {
            let ssh = format!("echo '{said}' >&2; false");
            repo.config().unwrap().set_str("core.sshCommand", &ssh).unwrap();
            assert!(fetch(&repo).to_string().contains(explained), "{said}");
        }
    }

    /// A checkout in a partial clone downloads files, with the index locked.
    #[test]
    fn no_command_waits_for_ever_for_a_silent_server() {
        use crate::gitflow::test_support::git;
        let (_dir, repo) = init_repo();
        assert_eq!(git(&repo, &["config", "http.lowSpeedTime"]), PATIENCE.to_string());
        assert!(git(&repo, &["config", "core.sshCommand"]).contains("ServerAliveInterval"));
        // Unless the user made a choice.
        repo.config().unwrap().set_str("http.lowSpeedTime", "7").unwrap();
        assert_eq!(git(&repo, &["config", "http.lowSpeedTime"]), "7");
    }

    #[test]
    fn progress_of_git_is_understood() {
        let parsed = parse_progress("Receiving objects:  45% (450/1000), 1.50 KiB | 3.00 MiB/s").unwrap();
        assert_eq!(parsed, Progress { phase: "Receiving objects", current: 450, total: 1000, bytes: 1536 });
        assert_eq!(parse_progress("Resolving deltas: 100% (3/3), done.").unwrap().bytes, 0);
        assert_eq!(parse_progress("Coverage: 45% (too low)"), None);
        assert!(!is_chatter("Total coverage is too low"));
    }
}
