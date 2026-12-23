//! Shared credential handling for git operations.
//!
//! Provides a credential callback that tries multiple authentication methods:
//! SSH agent, git2 credential helper, and a `git credential fill` subprocess fallback.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use crate::git::cli::git_command;

/// Create credential callback for git operations (push, pull, fetch, clone).
///
/// Tries in order:
/// 1. SSH agent, then the default key files (for SSH URLs)
/// 2. git2 built-in credential helper
/// 3. `git credential fill` subprocess (works with osxkeychain, gh, etc.)
/// 4. Default credentials (for local operations)
pub fn create_credentials_callback(
) -> impl FnMut(&str, Option<&str>, git2::CredentialType) -> Result<git2::Cred, git2::Error> {
    let mut tried_ssh_agent = false;
    let mut key_files = None;
    let mut tried_cred_helper = false;
    let mut tried_git_credential = false;

    move |url: &str, username: Option<&str>, allowed_types: git2::CredentialType| {
        // For SSH URLs, the agent first, then the keys ssh itself looks for.
        if allowed_types.contains(git2::CredentialType::SSH_KEY) {
            let user = username.unwrap_or("git");
            if !tried_ssh_agent {
                tried_ssh_agent = true;
                if let Ok(cred) = git2::Cred::ssh_key_from_agent(user) {
                    return Ok(cred);
                }
            }
            let key_files = key_files.get_or_insert_with(|| {
                let home = std::env::home_dir().unwrap_or_default();
                default_ssh_keys(&home.join(".ssh")).into_iter()
            });
            return match key_files.next() {
                Some(key) => git2::Cred::ssh_key(user, None, &key, None),
                None => Err(git2::Error::from_str(
                    "the server accepted none of your SSH keys. A key with a passphrase or \
                     another name has to be loaded with ssh-add",
                )),
            };
        }

        // Try credential helper from git config
        if allowed_types.contains(git2::CredentialType::USER_PASS_PLAINTEXT) && !tried_cred_helper {
            tried_cred_helper = true;
            if let Ok(cfg) = git2::Config::open_default()
                && let Ok(cred) = git2::Cred::credential_helper(&cfg, url, username) {
                    return Ok(cred);
                }
        }

        // Fallback: shell out to `git credential fill`
        // This works with all credential helpers (osxkeychain, gh auth, credential-store, etc.)
        if allowed_types.contains(git2::CredentialType::USER_PASS_PLAINTEXT)
            && !tried_git_credential
        {
            tried_git_credential = true;
            if let Some((user, pass)) = git_credential_fill(url) {
                return git2::Cred::userpass_plaintext(&user, &pass);
            }
        }

        // Try default credentials (for local operations)
        if allowed_types.contains(git2::CredentialType::DEFAULT) {
            return git2::Cred::default();
        }

        Err(git2::Error::from_str("no authentication method available"))
    }
}

/// Default SSH keys that can be read without a passphrase.
fn default_ssh_keys(folder: &Path) -> Vec<PathBuf> {
    ["id_ed25519", "id_ecdsa", "id_rsa"]
        .iter()
        .map(|name| folder.join(name))
        .filter(|key| std::fs::read_to_string(key).is_ok_and(|text| !is_encrypted(&text)))
        .collect()
}

/// Whether a private key asks for a passphrase. libssh2 gives up on the whole
/// connection for such a key instead of going on to the next.
fn is_encrypted(key: &str) -> bool {
    use base64::Engine;
    if !key.contains("BEGIN OPENSSH PRIVATE KEY") {
        return key.contains("ENCRYPTED");
    }
    // The format starts with a magic string, then the name of the cipher.
    let body: String = key.lines().filter(|line| !line.starts_with("-----")).collect();
    base64::engine::general_purpose::STANDARD
        .decode(body.trim())
        .is_ok_and(|bytes| !bytes.starts_with(b"openssh-key-v1\0\0\0\0\x04none"))
}

/// Shell out to `git credential fill` to obtain credentials.
///
/// This invokes git's own credential subsystem which respects all configured
/// credential helpers (osxkeychain, gh auth git-credential, credential-store, etc.).
/// This is more reliable than git2's built-in credential_helper, especially
/// inside sandboxed apps (like Tauri) where the environment may differ from a terminal.
fn git_credential_fill(url: &str) -> Option<(String, String)> {
    // Parse protocol and host from the URL
    // Expected format: https://github.com/... or git@github.com:...
    let (protocol, authority) = parse_url_parts(url)?;
    // `https://org@dev.azure.com/...`: the user is not part of the host.
    let (user, host) = split_user(authority);

    let mut input = format!("protocol={}\nhost={}\n", protocol, host);
    if let Some(user) = user {
        input.push_str(&format!("username={}\n", user));
    }
    input.push('\n');

    let mut child = git_command()
        .args(["credential", "fill"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    // Write the credential request to stdin
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input.as_bytes()).ok()?;
    }

    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }

    let stdout = String::from_utf8(output.stdout).ok()?;
    parse_credential_output(&stdout)
}

/// Parse protocol and host from a URL string.
fn parse_url_parts(url: &str) -> Option<(&str, &str)> {
    // Handle https://host/... or http://host/...
    if let Some(rest) = url.strip_prefix("https://") {
        let host = rest.split('/').next()?;
        Some(("https", host))
    } else if let Some(rest) = url.strip_prefix("http://") {
        let host = rest.split('/').next()?;
        Some(("http", host))
    } else {
        None
    }
}

/// Split `user[:password]@host` into user and host.
fn split_user(authority: &str) -> (Option<&str>, &str) {
    match authority.rsplit_once('@') {
        Some((userinfo, host)) => (userinfo.split(':').next().filter(|u| !u.is_empty()), host),
        None => (None, authority),
    }
}

/// Parse username and password from `git credential fill` output.
fn parse_credential_output(output: &str) -> Option<(String, String)> {
    let mut username = None;
    let mut password = None;

    for line in output.lines() {
        if let Some(val) = line.strip_prefix("username=") {
            username = Some(val.to_string());
        } else if let Some(val) = line.strip_prefix("password=") {
            password = Some(val.to_string());
        }
    }

    match (username, password) {
        (Some(u), Some(p)) => Some((u, p)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_keys_without_a_passphrase_are_tried() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let openssh = |cipher: &str| {
            let mut bytes = b"openssh-key-v1\0\0\0\0".to_vec();
            bytes.push(cipher.len() as u8);
            bytes.extend(cipher.as_bytes());
            let body = base64::engine::general_purpose::STANDARD.encode(bytes);
            format!("-----BEGIN OPENSSH PRIVATE KEY-----\n{body}\n-----END OPENSSH PRIVATE KEY-----\n")
        };
        for (name, content) in [
            ("id_rsa", "-----BEGIN RSA PRIVATE KEY-----\nabc\n".to_string()),
            ("id_ed25519", openssh("none")),
            ("id_ecdsa", openssh("aes256-ctr")),
        ] {
            std::fs::write(dir.path().join(name), content).unwrap();
        }
        assert_eq!(
            default_ssh_keys(dir.path()),
            [dir.path().join("id_ed25519"), dir.path().join("id_rsa")]
        );
        assert!(is_encrypted("-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n"));
    }

    #[test]
    fn test_parse_url_parts_https() {
        assert_eq!(
            parse_url_parts("https://github.com/user/repo.git"),
            Some(("https", "github.com"))
        );
    }

    #[test]
    fn test_parse_url_parts_http() {
        assert_eq!(
            parse_url_parts("http://gitlab.com/user/repo"),
            Some(("http", "gitlab.com"))
        );
    }

    #[test]
    fn test_parse_url_parts_ssh_returns_none() {
        assert_eq!(parse_url_parts("git@github.com:user/repo.git"), None);
    }

    #[test]
    fn test_parse_credential_output() {
        let output = "protocol=https\nhost=github.com\nusername=user\npassword=token123\n";
        assert_eq!(
            parse_credential_output(output),
            Some(("user".to_string(), "token123".to_string()))
        );
    }

    #[test]
    fn test_parse_credential_output_missing_password() {
        let output = "protocol=https\nhost=github.com\nusername=user\n";
        assert_eq!(parse_credential_output(output), None);
    }

    #[test]
    fn test_split_user() {
        assert_eq!(split_user("github.com"), (None, "github.com"));
        assert_eq!(split_user("org@dev.azure.com"), (Some("org"), "dev.azure.com"));
        assert_eq!(split_user("me:pw@host:8080"), (Some("me"), "host:8080"));
    }
}
