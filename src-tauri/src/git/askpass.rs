//! What ssh and git ask while they talk to a server: the passphrase of a key, a
//! user name, a password.
//!
//! Without a terminal both run the program in `SSH_ASKPASS` and read the answer
//! from its output. That program is the app itself, see [`answer_as_helper`]. It
//! hands the question to the running app through a socket in a folder that only
//! the user can open, or a named pipe that only the user can open on Windows, and
//! prints what comes back. The answer is in no file, log, argument or environment
//! variable.

use std::io::{BufRead, BufReader, Read, Write};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};

use crate::git::error::GitError;
use platform::{Line, Listener};

/// A question for the user.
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

const ADDRESS: &str = "FLOWFORGE_ASKPASS";
static NEXT: AtomicU32 = AtomicU32::new(1);

/// Whether this process is the helper that ssh or git started. It has then
/// printed the answer and only has to end, with the returned code.
pub(crate) fn answer_as_helper() -> Option<i32> {
    let address = std::env::var(ADDRESS).ok()?;
    let mut args = std::env::args().skip(1);
    let (prompt, None) = (args.next()?, args.next()) else { return None };
    match std::env::var("SSH_ASKPASS_PROMPT").as_deref() {
        // Only tells to touch a security key.
        Ok("none") => return Some(0),
        Ok("confirm") => return Some(1),
        _ => {}
    }
    Some(match ask(&address, &prompt) {
        Some(answer) if writeln!(std::io::stdout(), "{answer}").is_ok() => 0,
        _ => 1,
    })
}

/// Ask the app that listens at `address`.
fn ask(address: &str, prompt: &str) -> Option<String> {
    let mut line = platform::connect(address).ok()?;
    line.write_all(format!("{prompt}\0").as_bytes()).ok()?;
    let mut answer = String::new();
    line.read_to_string(&mut answer).ok()?;
    // Nothing at all is not the same as an empty answer.
    answer.strip_prefix('=').map(str::to_string)
}

/// Where the helpers of one git command bring their questions.
pub(crate) struct Questions {
    listener: Listener,
    asked: Option<(u32, Line, Receiver<Option<String>>)>,
}

impl Questions {
    fn listen() -> std::io::Result<Self> {
        let name = format!("flowforge-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst));
        Ok(Self { listener: Listener::new(&name)?, asked: None })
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
            .env(ADDRESS, questions.listener.address());
        Some(questions)
    }

    /// Take the next question and pass on the answer to the last one. To be
    /// called now and then while the command runs.
    pub(crate) fn poll(&mut self, show: &impl Fn(Question)) {
        if let Some((_, line, answer)) = &mut self.asked {
            match answer.try_recv() {
                Err(TryRecvError::Empty) => return,
                Ok(Some(answer)) => {
                    let _ = line.write_all(format!("={answer}").as_bytes());
                }
                Ok(None) | Err(TryRecvError::Disconnected) => {}
            }
            self.asked = None; // hangs up
        }
        let Some(mut line) = self.listener.accept() else { return };
        let mut prompt = Vec::new();
        let read = BufReader::new((&mut line).take(4096)).read_until(0, &mut prompt);
        let Ok(prompt) = String::from_utf8(prompt) else { return };
        // Accepting an unknown server is not a passphrase to type.
        if read.is_err() || !prompt.ends_with('\0') || prompt.contains("continue connecting") {
            return;
        }
        let id = NEXT.fetch_add(1, Ordering::SeqCst);
        let (send, receive) = channel();
        pending().push((id, send));
        self.asked = Some((id, line, receive));
        show(Question { id, prompt: prompt.trim_end_matches('\0').trim().to_string() });
    }
}

impl Drop for Questions {
    fn drop(&mut self) {
        if let Some((id, ..)) = &self.asked {
            pending().retain(|(other, _)| other != id);
        }
    }
}

#[cfg(unix)]
mod platform {
    use std::io::Result;
    use std::os::unix::fs::DirBuilderExt;
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::time::Duration;

    pub(super) type Line = UnixStream;

    pub(super) fn connect(address: &str) -> Result<Line> {
        UnixStream::connect(address)
    }

    pub(super) struct Listener {
        folder: PathBuf,
        socket: UnixListener,
    }

    impl Listener {
        pub(super) fn new(name: &str) -> Result<Self> {
            let folder = std::env::temp_dir().join(name);
            // Fails when somebody else made it.
            std::fs::DirBuilder::new().mode(0o700).create(&folder)?;
            let socket = UnixListener::bind(folder.join("ask"))
                .and_then(|socket| socket.set_nonblocking(true).map(|()| socket))
                .inspect_err(|_| {
                    let _ = std::fs::remove_dir_all(&folder);
                })?;
            Ok(Self { folder, socket })
        }

        pub(super) fn address(&self) -> String {
            self.folder.join("ask").display().to_string()
        }

        /// Who asks now, if anybody.
        pub(super) fn accept(&mut self) -> Option<Line> {
            let (line, _) = self.socket.accept().ok()?;
            line.set_nonblocking(false).ok()?;
            line.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
            Some(line)
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.folder);
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::ffi::c_void;
    use std::fs::{File, OpenOptions};
    use std::io::{Error, Read, Result, Write};
    use std::os::windows::fs::OpenOptionsExt;
    use std::time::Duration;
    use tauri::async_runtime::block_on;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
    use tokio::time::timeout;

    /// Access for who owns the pipe, i.e. the user, and nobody else.
    const ONLY_THE_USER: &str = "D:P(A;;GA;;;OW)\0";
    const PATIENCE: Duration = Duration::from_secs(2);

    #[repr(C)]
    struct SecurityAttributes {
        length: u32,
        descriptor: *mut c_void,
        inherit: i32,
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            text: *const u16,
            revision: u32,
            descriptor: *mut *mut c_void,
            size: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
    }

    pub(super) fn connect(address: &str) -> Result<File> {
        const SECURITY_IDENTIFICATION: u32 = 0x0001_0000;
        const ERROR_PIPE_BUSY: i32 = 231;
        loop {
            // Whoever listens may not act in the name of the user.
            let mut options = OpenOptions::new();
            options.read(true).write(true).security_qos_flags(SECURITY_IDENTIFICATION);
            match options.open(address) {
                // Another helper waits for its answer.
                Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) => {
                    std::thread::sleep(Duration::from_millis(50));
                }
                opened => return opened,
            }
        }
    }

    pub(super) struct Line(NamedPipeServer);

    impl Read for Line {
        fn read(&mut self, buffer: &mut [u8]) -> Result<usize> {
            block_on(async { timeout(PATIENCE, self.0.read(buffer)).await })?
        }
    }

    impl Write for Line {
        fn write(&mut self, bytes: &[u8]) -> Result<usize> {
            block_on(async { timeout(PATIENCE, self.0.write(bytes)).await })?
        }
        fn flush(&mut self) -> Result<()> {
            Ok(())
        }
    }

    pub(super) struct Listener {
        address: String,
        /// There is always one, or the next helper would find nobody.
        next: NamedPipeServer,
    }

    impl Listener {
        pub(super) fn new(name: &str) -> Result<Self> {
            let address = format!(r"\\.\pipe\{name}");
            // Fails when somebody else made it.
            let next = block_on(async { create(&address, true) })?;
            Ok(Self { address, next })
        }

        pub(super) fn address(&self) -> String {
            self.address.clone()
        }

        /// Who asks now, if anybody.
        pub(super) fn accept(&mut self) -> Option<Line> {
            block_on(async {
                let connected = timeout(Duration::ZERO, self.next.connect()).await.ok()?;
                let next = create(&self.address, false).ok()?;
                let line = std::mem::replace(&mut self.next, next);
                connected.ok().map(|()| Line(line))
            })
        }
    }

    fn create(address: &str, first: bool) -> Result<NamedPipeServer> {
        let text: Vec<u16> = ONLY_THE_USER.encode_utf16().collect();
        let mut descriptor = std::ptr::null_mut();
        // SAFETY: `text` ends with a zero, and the descriptor outlives its use.
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                text.as_ptr(),
                1,
                &mut descriptor,
                std::ptr::null_mut(),
            ) == 0
            {
                return Err(Error::last_os_error());
            }
            let mut attributes = SecurityAttributes {
                length: size_of::<SecurityAttributes>() as u32,
                descriptor,
                inherit: 0,
            };
            let pipe = ServerOptions::new()
                .first_pipe_instance(first)
                .reject_remote_clients(true)
                .create_with_security_attributes_raw(address, (&raw mut attributes).cast());
            LocalFree(descriptor);
            pipe
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the helper gets when the user gives `answer` to `prompt`, and what
    /// was on screen.
    fn asked(prompt: &'static str, answer: Option<&str>) -> (Option<String>, Vec<String>) {
        let mut questions = Questions::listen().unwrap();
        let address = questions.listener.address();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let folder = std::path::Path::new(&address).parent().unwrap();
            assert_eq!(folder.metadata().unwrap().permissions().mode() & 0o777, 0o700);
        }
        let to = address.clone();
        let helper = std::thread::spawn(move || ask(&to, prompt));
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
        // Windows closes the pipe a moment later, when its last wait has ended.
        let closed = || platform::connect(&address).is_err();
        assert!((0..100).any(|_| closed() || {
            std::thread::sleep(std::time::Duration::from_millis(20));
            false
        }));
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
        let address = questions.listener.address();
        let helper = std::thread::spawn(move || ask(&address, "Password: "));
        let id = std::cell::Cell::new(None);
        while id.get().is_none() {
            questions.poll(&|question| id.set(Some(question.id)));
            std::thread::yield_now();
        }
        drop(questions);
        assert_eq!(helper.join().unwrap(), None);
        assert!(pending().iter().all(|(other, _)| Some(*other) != id.get()));
    }

    /// As with the submodules of a repository, fetched side by side.
    #[test]
    fn questions_wait_for_their_turn() {
        let mut questions = Questions::listen().unwrap();
        let address = questions.listener.address();
        let helpers: Vec<_> = (0..4)
            .map(|n| {
                let address = address.clone();
                std::thread::spawn(move || (n.to_string(), ask(&address, &n.to_string())))
            })
            .collect();
        while helpers.iter().any(|helper| !helper.is_finished()) {
            questions.poll(&|question| {
                let answer = answer_question(question.id, Some(question.prompt));
                tauri::async_runtime::block_on(answer).unwrap();
            });
            std::thread::yield_now();
        }
        for helper in helpers {
            let (asked, answer) = helper.join().unwrap();
            assert_eq!(answer, Some(asked));
        }
    }

    /// Everybody may read from a pipe that is made without saying who may.
    #[cfg(windows)]
    #[test]
    fn only_the_user_can_open_the_pipe() {
        let questions = Questions::listen().unwrap();
        let script = format!(
            "$p = New-Object IO.Pipes.NamedPipeClientStream('.', '{}', 'InOut'); $p.Connect(5000); \
             $p.GetAccessControl().GetSecurityDescriptorSddlForm('Access')",
            questions.listener.address().trim_start_matches(r"\\.\pipe\"),
        );
        let output = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .output()
            .unwrap();
        let access = String::from_utf8_lossy(&output.stdout);
        assert_eq!(access.trim(), "D:P(A;;FA;;;OW)", "{}", String::from_utf8_lossy(&output.stderr));
    }
}
