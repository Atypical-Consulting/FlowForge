//! What ssh and git ask while they talk to a server: the passphrase of a key, a
//! user name, a password.
//!
//! Without a terminal both run the program in `SSH_ASKPASS` and read the answer
//! from its output. That program is the app itself, see [`answer_as_helper`]. It
//! hands the question to the running app through a socket in a folder that only
//! the user can open, and prints what comes back. The answer is in no file, log,
//! argument or environment variable.
//!
//! ponytail: Unix only, the standard library has no such socket on Windows. There
//! a key with a passphrase still needs ssh-add.

use std::sync::Mutex;
use std::sync::mpsc::Sender;

use crate::git::error::GitError;

/// A question for the user.
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) struct Question {
    pub id: u32,
    pub prompt: String,
}

/// Questions on screen, and where their answer goes.
static PENDING: Mutex<Vec<(u32, Sender<Option<String>>)>> = Mutex::new(Vec::new());

fn pending() -> std::sync::MutexGuard<'static, Vec<(u32, Sender<Option<String>>)>> {
    PENDING.lock().unwrap_or_else(|e| e.into_inner())
}

/// Answer a question of a push, pull, fetch or clone. Without an answer, ssh and
/// git go on as if they had not been able to ask.
#[tauri::command]
pub async fn answer_question(id: u32, answer: Option<String>) -> Result<(), GitError> {
    let mut pending = pending();
    if let Some(at) = pending.iter().position(|(other, _)| *other == id) {
        let _ = pending.swap_remove(at).1.send(answer);
    }
    Ok(())
}

#[cfg(unix)]
pub(crate) use unix::{Questions, answer_as_helper};

#[cfg(unix)]
mod unix {
    use super::*;
    use std::io::{Read, Write};
    use std::net::Shutdown;
    use std::os::unix::fs::DirBuilderExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::mpsc::{Receiver, TryRecvError, channel};
    use std::time::Duration;

    const SOCKET: &str = "FLOWFORGE_ASKPASS";
    static NEXT: AtomicU32 = AtomicU32::new(1);

    /// Whether this process is the helper that ssh or git started. It has then
    /// printed the answer and only has to end, with the returned code.
    pub(crate) fn answer_as_helper() -> Option<i32> {
        let socket = std::env::var_os(SOCKET)?;
        let mut args = std::env::args().skip(1);
        let (prompt, None) = (args.next()?, args.next()) else { return None };
        match std::env::var("SSH_ASKPASS_PROMPT").as_deref() {
            // Only tells to touch a security key.
            Ok("none") => return Some(0),
            Ok("confirm") => return Some(1),
            _ => {}
        }
        let answer = ask(Path::new(&socket), &prompt);
        Some(match answer {
            Some(answer) if writeln!(std::io::stdout(), "{answer}").is_ok() => 0,
            _ => 1,
        })
    }

    /// Ask the app that listens at `socket`.
    pub(super) fn ask(socket: &Path, prompt: &str) -> Option<String> {
        let mut stream = UnixStream::connect(socket).ok()?;
        stream.write_all(prompt.as_bytes()).ok()?;
        stream.shutdown(Shutdown::Write).ok()?;
        let mut answer = String::new();
        stream.read_to_string(&mut answer).ok()?;
        // Nothing at all is not the same as an empty answer.
        answer.strip_prefix('=').map(str::to_string)
    }

    /// Where the helpers of one git command bring their questions.
    pub(crate) struct Questions {
        folder: PathBuf,
        listener: UnixListener,
        asked: Option<(u32, UnixStream, Receiver<Option<String>>)>,
    }

    impl Questions {
        pub(super) fn listen() -> std::io::Result<Self> {
            let name = format!("flowforge-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst));
            let folder = std::env::temp_dir().join(name);
            // Fails when somebody else made it.
            std::fs::DirBuilder::new().mode(0o700).create(&folder)?;
            let listener = UnixListener::bind(folder.join("ask"))
                .and_then(|listener| listener.set_nonblocking(true).map(|()| listener))
                .inspect_err(|_| {
                    let _ = std::fs::remove_dir_all(&folder);
                })?;
            Ok(Self { folder, listener, asked: None })
        }

        pub(super) fn socket(&self) -> PathBuf {
            self.folder.join("ask")
        }

        /// Have `command` ask here, unless the user has a program for that.
        pub(crate) fn of(command: &mut std::process::Command) -> Option<Self> {
            // The executable of the unit tests is no helper.
            if cfg!(test) || std::env::var_os("SSH_ASKPASS").is_some() {
                return None;
            }
            let helper = std::env::current_exe().ok()?;
            let questions = Self::listen().ok()?;
            command
                .env("SSH_ASKPASS", helper)
                .env("SSH_ASKPASS_REQUIRE", "force")
                .env(SOCKET, questions.socket());
            Some(questions)
        }

        /// Take the next question and pass on the answer to the last one. To be
        /// called now and then while the command runs.
        pub(crate) fn poll(&mut self, show: &impl Fn(Question)) {
            if let Some((_, stream, answer)) = &mut self.asked {
                match answer.try_recv() {
                    Err(TryRecvError::Empty) => return,
                    Ok(Some(answer)) => {
                        let _ = stream.write_all(format!("={answer}").as_bytes());
                    }
                    Ok(None) | Err(TryRecvError::Disconnected) => {}
                }
                self.asked = None; // hangs up
            }
            let Ok((mut stream, _)) = self.listener.accept() else { return };
            let _ = stream.set_nonblocking(false);
            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
            let mut prompt = String::new();
            if (&mut stream).take(4096).read_to_string(&mut prompt).is_err()
                // Accepting an unknown server is not a passphrase to type.
                || prompt.contains("continue connecting")
            {
                return;
            }
            let id = NEXT.fetch_add(1, Ordering::SeqCst);
            let (send, receive) = channel();
            pending().push((id, send));
            self.asked = Some((id, stream, receive));
            show(Question { id, prompt: prompt.trim().to_string() });
        }
    }

    impl Drop for Questions {
        fn drop(&mut self) {
            if let Some((id, ..)) = &self.asked {
                pending().retain(|(other, _)| other != id);
            }
            let _ = std::fs::remove_dir_all(&self.folder);
        }
    }
}

#[cfg(not(unix))]
#[allow(dead_code)]
pub(crate) struct Questions;

#[cfg(not(unix))]
impl Questions {
    pub(crate) fn of(_command: &mut std::process::Command) -> Option<Self> {
        None
    }
    pub(crate) fn poll(&mut self, _show: &impl Fn(Question)) {}
}

#[cfg(not(unix))]
pub(crate) fn answer_as_helper() -> Option<i32> {
    None
}

#[cfg(all(test, unix))]
mod tests {
    use super::unix::ask;
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// What the helper gets when the user gives `answer` to `prompt`, and what
    /// was on screen.
    fn asked(prompt: &'static str, answer: Option<&str>) -> (Option<String>, Vec<String>) {
        let mut questions = Questions::listen().unwrap();
        let socket = questions.socket();
        let folder = socket.parent().unwrap().to_path_buf();
        assert_eq!(folder.metadata().unwrap().permissions().mode() & 0o777, 0o700);
        let helper = std::thread::spawn(move || ask(&socket, prompt));
        let shown = std::cell::RefCell::new(Vec::new());
        while !helper.is_finished() {
            questions.poll(&|question| {
                shown.borrow_mut().push(question.prompt);
                let answer = answer.map(str::to_string);
                tauri::async_runtime::block_on(answer_question(question.id, answer)).unwrap();
            });
            std::thread::yield_now();
        }
        drop(questions);
        assert!(!folder.exists());
        (helper.join().unwrap(), shown.into_inner())
    }

    #[test]
    fn an_answer_goes_back_to_who_asked() {
        let prompt = "Enter passphrase for key '/k': ";
        let shown = vec![prompt.trim().to_string()];
        assert_eq!(asked(prompt, Some("p \u{e9}'\"")), (Some("p \u{e9}'\"".to_string()), shown.clone()));
        assert_eq!(asked(prompt, Some("")), (Some(String::new()), shown.clone()));
        assert_eq!(asked(prompt, None), (None, shown));
        let unknown = "Are you sure you want to continue connecting (yes/no/[fingerprint])? ";
        assert_eq!(asked(unknown, Some("yes")), (None, vec![]));
    }

    #[test]
    fn a_command_that_ends_takes_its_question_away() {
        let mut questions = Questions::listen().unwrap();
        let socket = questions.socket();
        let helper = std::thread::spawn(move || ask(&socket, "Password: "));
        let id = std::cell::Cell::new(None);
        while id.get().is_none() {
            questions.poll(&|question| id.set(Some(question.id)));
            std::thread::yield_now();
        }
        drop(questions);
        assert_eq!(helper.join().unwrap(), None);
        assert!(pending().iter().all(|(other, _)| Some(*other) != id.get()));
    }
}
