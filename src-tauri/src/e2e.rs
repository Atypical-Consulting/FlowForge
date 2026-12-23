//! Headless bridge to the real Tauri commands, for end-to-end tests.
//!
//! Reads one `{"id", "cmd", "args"}` JSON object per line on stdin and answers
//! `@@{"id", "ok" | "err"}` on stdout. Backend events are written as
//! `@@{"event", "payload"}`, the messages of a channel as the event "channel". The `@@` prefix separates protocol lines from the
//! application's own logging.

use std::io::{BufRead, Write};
use std::sync::Mutex;

use serde_json::{Value, json};
use tauri::Listener;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{INVOKE_KEY, get_ipc_response, mock_builder, mock_context, noop_assets};
use tauri::webview::InvokeRequest;

use crate::git::{RepositoryState, WatcherState};

fn send(message: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "@@{message}");
    let _ = out.flush();
}

pub fn serve_stdio() {
    if let Some(code) = crate::git::askpass::answer_as_helper() {
        std::process::exit(code);
    }
    let app = mock_builder()
        .manage(RepositoryState::new())
        .manage(Mutex::new(WatcherState::new()))
        .invoke_handler(crate::command_builder().invoke_handler())
        // Progress and questions of a push, pull, fetch or clone
        .channel_interceptor(|_, callback, index, body| {
            let message: Value = body.clone().deserialize().unwrap_or_default();
            send(json!({
                "event": "channel",
                "payload": { "id": callback.0, "index": index, "message": message },
            }));
            true
        })
        .build(mock_context(noop_assets()))
        .expect("failed to build the headless app");
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("failed to build the headless window");

    crate::git::download::ask_in(app.handle().clone());
    for name in ["repository-changed", "server-question"] {
        app.listen_any(name, move |event| {
            let payload: Value = serde_json::from_str(event.payload()).unwrap_or_default();
            send(json!({ "event": name, "payload": payload }));
        });
    }

    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let window = window.clone();
        // One thread per call: the app fires commands concurrently, and the
        // races that causes are part of what the suite must be able to hit.
        std::thread::spawn(move || {
            let url = if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            };
            let response = get_ipc_response(
                &window,
                InvokeRequest {
                    cmd: message["cmd"].as_str().unwrap_or_default().to_string(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: url.parse().expect("static url"),
                    body: InvokeBody::Json(message["args"].clone()),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_string(),
                },
            );
            send(match response {
                Ok(body) => json!({
                    "id": message["id"],
                    "ok": body.deserialize::<Value>().unwrap_or(Value::Null),
                }),
                Err(error) => json!({ "id": message["id"], "err": error }),
            });
        });
    }
}
