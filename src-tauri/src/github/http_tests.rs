//! The commands against a server on localhost that answers what GitHub can.

use std::cell::RefCell;
use std::io::{BufRead, BufReader, Read, Write};
use std::sync::{Arc, Mutex};

use super::client::TEST_SERVER;
use super::error::GitHubError;
use super::token::TEST_KEYCHAIN;

/// Serve the raw answer that `answer` gives to each "GET /path". Returns the
/// address and what was asked, headers included.
fn serve(answer: impl Fn(&str) -> String + Send + 'static) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = asked.clone();
    // Ends with the process.
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let (mut head, mut length) = (String::new(), 0);
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some(value) = line.to_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                head.push_str(&line);
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let first = head.split(" HTTP/").next().unwrap().to_string();
            log.lock().unwrap().push(head + &String::from_utf8(body).unwrap());
            let _ = stream.write_all(answer(&first).as_bytes());
        }
    });
    (address, asked)
}

fn reply(status: u16, headers: &str, body: &str) -> String {
    format!("HTTP/1.1 {status} X\r\nConnection: close\r\nContent-Length: {}\r\n{headers}\r\n{body}", body.len())
}

/// Run `task` as if signed in, with GitHub at `address`.
async fn signed_in<T>(address: String, task: impl Future<Output = T>) -> T {
    let keychain = RefCell::new(Ok(Some("token".to_string())));
    TEST_SERVER.scope(address, TEST_KEYCHAIN.scope(keychain, task)).await
}

const PR: &str = r#"{"number":1,"title":"t","state":"open","user":null,"head":{"ref":"x","sha":"s","repo":null,"user":null},"base":{"ref":"main","sha":"b"},"labels":[{"id":1,"name":"l","color":"fff","description":null}],"created_at":"c","updated_at":"u","merged_at":null,"body":null,"html_url":"h","mergeable":null,"mergeable_state":"unknown","draft":true}"#;

/// Every status is an error in words, or what the repository has.
#[tokio::test]
async fn every_answer_to_a_list_is_understood() {
    let list = format!("[{PR}]");
    let moved = "Location: /repositories/1/pulls\r\n";
    let limit = "retry-after: 61\r\n";
    let cases = [
        (reply(200, "", &list), Ok(1)),
        (reply(200, "", "[]"), Ok(0)),
        (reply(301, moved, "{}"), Ok(1)),
        (reply(304, "", ""), Err("API error: GitHub answered 304 Not Modified")),
        (reply(401, "", "{}"), Err("Not authenticated")),
        (reply(403, limit, "{}"), Err("Rate limit exceeded: GitHub API rate limit exceeded, try again in 2 min")),
        (reply(404, "", r#"{"message":"Not Found"}"#), Err("Not found: Not Found")),
        (reply(422, "", r#"{"message":"Validation Failed","errors":null}"#), Err("Validation failed: Validation Failed")),
        (reply(451, "", r#"{"message":"Repository access blocked"}"#), Err("API error: Repository access blocked")),
        (reply(503, "", "<html>"), Err("API error: GitHub answered 503 Service Unavailable")),
        (reply(200, "", "<html>"), Err("API error: the answer of GitHub could not be understood (expected value at line 1 column 1)")),
    ];
    for (answer, expected) in cases {
        let list = list.clone();
        let (address, asked) = serve(move |path| {
            if path.contains("/repositories/") { reply(200, "", &list) } else { answer.clone() }
        });
        let call = super::pulls::github_list_pull_requests("o".into(), "r".into(), "open".into(), 1, 30);
        let got = signed_in(address, call).await.map(|list| list.items.len()).map_err(|e| e.to_string());
        assert_eq!(got, expected.map_err(str::to_string));
        let asked = asked.lock().unwrap();
        assert!(asked.iter().all(|head| head.contains("authorization: Bearer token")), "{asked:?}");
    }
}

#[tokio::test]
async fn an_answer_that_breaks_off_is_a_network_failure() {
    let cut = "HTTP/1.1 200 X\r\nConnection: close\r\nContent-Length: 5000\r\n\r\n[{";
    let (address, _) = serve(move |_| cut.to_string());
    signed_in(address, async {
        let list = super::pulls::github_list_pull_requests("o".into(), "r".into(), "open".into(), 1, 30).await;
        assert!(matches!(list, Err(GitHubError::NetworkError(_))), "{list:?}");
        // The window then asks again, instead of giving up on the sign-in.
        let poll = super::auth::github_poll_auth("cut".into(), 5).await;
        assert!(matches!(poll, Err(GitHubError::NetworkError(_))), "{poll:?}");
    })
    .await;
}

#[tokio::test]
async fn comments_are_read_to_the_last_page() {
    let (address, asked) = serve(|path| {
        if !path.contains("/comments") {
            return reply(200, "", PR);
        }
        let last = path.ends_with("&page=2");
        let next = "link: <https://api.github.com/repositories/1/issues/1/comments?per_page=100&page=2>; rel=\"next\"\r\n";
        let comment = r#"[{"id":1,"user":null,"body":null,"created_at":"c","updated_at":"u","html_url":"h"}]"#;
        reply(200, if last { "" } else { next }, comment)
    });
    let detail = signed_in(address, super::pulls::github_get_pull_request("o".into(), "r".into(), 1)).await.unwrap();
    assert_eq!((detail.comments.len(), detail.author_login.as_str(), asked.lock().unwrap().len()), (2, "ghost", 3));
}

#[tokio::test]
async fn a_merge_says_why_it_was_refused() {
    let (refused, conflict) = (r#"{"message":"Changes must be made through a merge queue"}"#, r#"{"message":"Head branch was modified"}"#);
    for (answer, expected) in [
        (reply(200, "", r#"{"sha":null,"merged":true,"message":"m"}"#), Ok(true)),
        (reply(405, "", refused), Err("Merge not allowed: Changes must be made through a merge queue")),
        (reply(409, "", conflict), Err("Head has changed: Head branch was modified")),
    ] {
        let (address, asked) = serve(move |_| answer.clone());
        let merge = super::pulls::github_merge_pull_request("o".into(), "r".into(), 1, "squash".into(), None, None, Some("s".into()));
        let got = signed_in(address, merge).await.map(|done| done.merged).map_err(|e| e.to_string());
        assert_eq!(got, expected.map_err(str::to_string));
        assert!(asked.lock().unwrap()[0].ends_with(r#"{"sha":"s","merge_method":"squash"}"#));
    }
}

#[tokio::test]
async fn the_token_is_kept_unless_github_refuses_it() {
    use super::token::{get_token, github_get_auth_status};
    for (status, body, valid, kept) in [
        (200, r#"{"login":"me","avatar_url":"a"}"#, Some(true), true),
        (401, "{}", Some(false), false),
        (500, "", None, true),
    ] {
        let (address, _) = serve(move |_| reply(status, "", body));
        let (auth, token) = signed_in(address, async { (github_get_auth_status().await, get_token().await) }).await;
        assert_eq!((auth.ok().map(|auth| auth.authenticated), token.is_ok()), (valid, kept), "{status}");
    }
}

/// GitHub gives the token once: what fails after that is tried again with it.
/// One test, as the token is kept in one place.
#[tokio::test]
async fn a_sign_in_survives_what_fails_after_the_user_agreed() {
    let (token, user) = ("POST /login/oauth/access_token", "GET /user");
    let calls = std::sync::atomic::AtomicUsize::new(0);
    let (address, asked) = serve(move |path| match calls.fetch_add(1, std::sync::atomic::Ordering::Relaxed) {
        0 => reply(200, "", r#"{"access_token":"t","scope":"repo"}"#),
        1 | 2 => String::new(), // hangs up
        _ if path == "GET /user" => reply(200, "", r#"{"login":"me","avatar_url":"a"}"#),
        _ => reply(200, "", r#"{"error":"bad_verification_code"}"#),
    });
    let poll = || super::auth::github_poll_auth("device".into(), 5);
    let locked = RefCell::new(Err("locked".to_string()));
    TEST_SERVER
        .scope(address, async {
            for _ in 0..2 {
                let err = poll().await.unwrap_err();
                assert!(matches!(err, GitHubError::NetworkError(_)), "{err}");
            }
            let err = TEST_KEYCHAIN.scope(locked, poll()).await.unwrap_err();
            assert_eq!(err.to_string(), "Keychain error: locked");
            TEST_KEYCHAIN
                .scope(RefCell::new(Ok(None)), async {
                    assert_eq!(poll().await.unwrap().scopes, ["repo"]);
                    assert_eq!(super::token::get_token().await.unwrap(), "t");
                })
                .await;
        })
        .await;
    let asked = asked.lock().unwrap();
    let asked: Vec<_> = asked.iter().map(|head| head.split(" HTTP/").next().unwrap()).collect();
    assert_eq!(asked, [token, user, user, user, user]);
}

#[tokio::test]
async fn a_sign_in_that_could_not_be_kept_is_not_started() {
    let none = RefCell::new(Err("no keyring".to_string()));
    let started = TEST_KEYCHAIN.scope(none, super::auth::github_start_device_flow(vec![])).await;
    assert_eq!(started.err().unwrap().to_string(), "Keychain error: no keyring");
}
