//! The sealed frame an MCP App's page is shown in (Phase 4 §6.2.12).
//!
//! The page is untrusted code. It is served from a scheme of its own (`mcpapp:`), once, under a
//! random address, with a Content-Security-Policy that sandboxes it (an opaque origin: no way to
//! Nexum's page or storage) and lets it reach only the servers its own server declared. Nexum's
//! `frame-src` allows only this scheme, so the frame can't be led to a web address either, which
//! would carry data out in the URL. Tauri refuses its commands from there: the page has neither
//! the key nor a usable origin.
//! The page and its call are kept sealed beside the chat's attachments.
//! The policy follows Orca's (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

/// The scheme pages are served from.
pub const SCHEME: &str = "mcpapp";
/// The largest page kept.
const MAX_PAGE: usize = 3 * 1024 * 1024;
/// The most a call's input and result may take beside it.
const MAX_CALL: usize = 3 * 1024 * 1024;
/// The most servers a page may declare per kind.
const MAX_DOMAINS: usize = 32;
/// Pages made ready but not loaded yet; the oldest go first.
const MAX_WAITING: usize = 16;

/// What every frame inside Nexum's own window runs first, on every document: WebRTC is the one
/// way out that a Content-Security-Policy does not cover. Sites in the Browser panel, whose top
/// page is not Nexum's, keep it.
pub const NO_WEBRTC: &str = r#"(() => {
  const above = window.location.ancestorOrigins;
  const top = (above && above[above.length - 1]) || '';
  if (!/^(tauri|https?):\/\/(tauri\.)?localhost(:\d+)?$/.test(top)) return;
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    try {
      Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false });
    } catch {}
  }
})()"#;

/// The servers a page may reach, by what for.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Domains {
    connect: Vec<String>,
    resource: Vec<String>,
}

/// A page with the call it belongs to, as kept on disk.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SavedApp {
    pub server: String,
    pub definition: Value,
    pub input: Value,
    pub result: Value,
    pub html: String,
    pub domains: Domains,
    pub border: bool,
}

/// A page ready to be shown.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
pub struct McpAppView {
    /// Works once.
    pub url: String,
    pub server: String,
    /// The tool as MCP defines it.
    pub definition: Value,
    pub input: Value,
    pub result: Value,
    /// The page asks for a border around it.
    pub border: bool,
}

/// The page in a `resources/read` answer, and its `_meta.ui`. None when it isn't one, or too big.
pub fn page_of(answer: &Value, uri: &str) -> Option<(String, Value)> {
    let page = answer["contents"].as_array()?.iter().find(|c| {
        let mime: String = c["mimeType"]
            .as_str()
            .unwrap_or_default()
            .split_whitespace()
            .collect();
        (c["uri"].is_null() || c["uri"] == uri)
            && mime.eq_ignore_ascii_case("text/html;profile=mcp-app")
    })?;
    let html = match (page["text"].as_str(), page["blob"].as_str()) {
        (Some(t), _) => t.to_string(),
        (None, Some(b)) if b.len() <= MAX_PAGE / 3 * 4 => {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD.decode(b).ok()?;
            String::from_utf8(bytes).ok()?
        }
        _ => return None,
    };
    (html.len() <= MAX_PAGE && !html.trim().is_empty()).then(|| (html, page["_meta"]["ui"].clone()))
}

/// The servers a page's `_meta.ui.csp` names, without the ones no page may reach.
pub fn domains(csp: &Value) -> Domains {
    let of = |key: &str| {
        let names = csp[key].as_array().into_iter().flatten();
        names
            .filter_map(Value::as_str)
            .filter(|d| allowed(d))
            .take(MAX_DOMAINS)
            .map(String::from)
            .collect()
    };
    Domains {
        connect: of("connectDomains"),
        resource: of("resourceDomains"),
    }
}

/// Whether `domain` is a plain web origin (`https://*.example.com:8443`) and not this computer,
/// where a page would reach services its server can't. Anything else could widen the policy.
fn allowed(domain: &str) -> bool {
    let Some((scheme, rest)) = domain.split_once("://") else {
        return false;
    };
    let (host, port) = rest.split_once(':').unwrap_or((rest, "443"));
    let (name, any) = match host.strip_prefix("*.") {
        Some(name) => (name, true),
        None => (host, false),
    };
    let label = |l: &str| !l.is_empty() && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    matches!(scheme, "http" | "https" | "ws" | "wss")
        && domain.len() <= 256
        && port.parse::<u16>().is_ok()
        && name.split('.').all(label)
        // `*.com` is not a server's own name.
        && (!any || name.contains('.'))
        && !this_computer(name)
}

/// Whether `host` is this computer, read as a browser does (`2130706433` is 127.0.0.1).
fn this_computer(host: &str) -> bool {
    let Ok(url) = tauri::Url::parse(&format!("http://{host}/")) else {
        return true;
    };
    let host = url.host_str().unwrap_or_default();
    match host.parse::<std::net::Ipv4Addr>() {
        Ok(ip) => ip.is_loopback() || ip.is_unspecified(),
        Err(_) => host == "localhost" || host.ends_with(".localhost"),
    }
}

/// The page's Content-Security-Policy.
fn policy(d: &Domains) -> String {
    let or_none = |l: &[String]| match l {
        [] => "'none'".to_string(),
        l => l.join(" "),
    };
    let r = d.resource.join(" ");
    let rules = [
        "default-src 'none'".to_string(),
        format!("script-src 'unsafe-inline' {r}"),
        format!("style-src 'unsafe-inline' {r}"),
        format!("img-src data: blob: {r}"),
        format!("font-src data: {r}"),
        format!("media-src data: blob: {r}"),
        format!("connect-src {}", or_none(&d.connect)),
        "frame-src 'none'".into(),
        "object-src 'none'".into(),
        "base-uri 'none'".into(),
        "form-action 'none'".into(),
    ];
    rules.map(|r| r.trim_end().to_string()).join("; ")
}

/// The document served: the policy once more in case a web view drops the header, then the page.
/// Ours comes first: anything before it would move the policy out of the head, where it is ignored.
fn document(html: &str, policy: &str, dark: bool) -> String {
    let body = html
        .trim_start_matches('\u{feff}')
        .trim_start_matches(['\t', '\n', '\x0c', '\r', ' ']);
    let doctype = body
        .get(..9)
        .is_some_and(|d| d.eq_ignore_ascii_case("<!doctype"));
    let rest = match body.find('>') {
        Some(end) if doctype => &body[end + 1..],
        _ => html,
    };
    let scheme = if dark { "dark" } else { "light" };
    // Without a colour scheme the frame is white and default text black, whatever Nexum's theme;
    // the page is told of a new theme, and this follows it.
    // A sandboxed document throws when its cookies are read, which some libraries do at start.
    format!(
        "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"{policy}\">\
         <meta name=\"color-scheme\" content=\"{scheme}\">\
         <script>addEventListener('message',e=>{{\
         const m=e.source===parent&&e.data,t=m&&m.params&&m.params.theme;\
         if(m&&m.method==='ui/notifications/host-context-changed'&&(t==='light'||t==='dark'))\
         document.documentElement.style.colorScheme=t}});try{{void document.cookie}}catch{{Object.defineProperty(document,'cookie',\
         {{get:()=>'',set(){{}}}})}}document.currentScript.remove()</script>{rest}"
    )
}

/// Keeps `app` sealed in chat `session`'s folder under `attachments`; the name to open it by.
pub fn save(attachments: &Path, session: Uuid, app: &SavedApp) -> io::Result<String> {
    let bytes = serde_json::to_vec(app)?;
    if bytes.len() > MAX_PAGE + MAX_CALL {
        return Err(io::Error::other("the app is too large"));
    }
    let name = format!("{session}/{}", Uuid::now_v7());
    let path = path_of(attachments, &name).expect("just made");
    std::fs::create_dir_all(path.parent().expect("has a folder"))?;
    crate::sealed::write(&path, &bytes)?;
    Ok(name)
}

/// The file `save` named; none for anything but two ids, so a name never leads elsewhere.
fn path_of(attachments: &Path, name: &str) -> Option<PathBuf> {
    let (session, app) = name.split_once('/')?;
    let (session, app) = (Uuid::parse_str(session).ok()?, Uuid::parse_str(app).ok()?);
    let folder = attachments.join(session.to_string()).join("mcp-apps");
    Some(folder.join(format!("{app}.json")))
}

/// Pages waiting for their frame: address, policy, document.
static WAITING: Mutex<VecDeque<(String, String, String)>> = Mutex::new(VecDeque::new());

/// Makes a kept page ready to be shown, for a dark or light Nexum; none when it isn't on this
/// device.
pub fn open(attachments: &Path, name: &str, dark: bool) -> Option<McpAppView> {
    let bytes = crate::sealed::read(&path_of(attachments, name)?).ok()?;
    let app: SavedApp = serde_json::from_slice(&bytes).ok()?;
    let key = Uuid::now_v7().to_string();
    let policy = policy(&app.domains);
    let document = document(&app.html, &policy, dark);
    let mut waiting = WAITING.lock().unwrap();
    waiting.push_back((key.clone(), policy, document));
    if waiting.len() > MAX_WAITING {
        waiting.pop_front();
    }
    // Windows has no schemes of its own: Tauri serves them under this name.
    let base = match cfg!(windows) {
        true => format!("http://{SCHEME}.localhost"),
        false => format!("{SCHEME}://localhost"),
    };
    Some(McpAppView {
        url: format!("{base}/{key}"),
        server: app.server,
        definition: app.definition,
        input: app.input,
        result: app.result,
        border: app.border,
    })
}

/// Answers a frame's request: its page the first time, nothing after that.
pub fn serve(path: &str) -> tauri::http::Response<Vec<u8>> {
    let key = path.trim_start_matches('/');
    let mut waiting = WAITING.lock().unwrap();
    let found = waiting.iter().position(|(k, ..)| k == key);
    let reply = tauri::http::Response::builder().header("Cache-Control", "no-store");
    match found.and_then(|i| waiting.remove(i)) {
        Some((_, policy, document)) => reply
            .header("Content-Type", "text/html; charset=utf-8")
            .header(
                "Content-Security-Policy",
                format!("sandbox allow-scripts allow-forms; {policy}"),
            )
            .body(document.into_bytes()),
        None => reply.status(404).body(Vec::new()),
    }
    .expect("the headers are valid")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_plain_web_servers_elsewhere_can_be_reached() {
        for good in [
            "https://api.example.com",
            "https://*.example.com",
            "wss://example.com:8443",
        ] {
            assert!(allowed(good), "{good}");
        }
        for bad in [
            "*",
            "https:",
            "https://*",
            "https://*.com",
            "https://a.com/path",
            "https://a.com; script-src *",
            "https://a.com 'unsafe-eval'",
            "tauri://localhost",
            "ipc://localhost",
            "http://ipc.localhost",
            "http://localhost:3000",
            "http://127.0.0.1",
            "http://2130706433",
            "http://0x7f.1",
            "http://0.0.0.0",
            "https://a.com:99999",
        ] {
            assert!(!allowed(bad), "{bad}");
        }
    }

    #[test]
    fn a_page_that_declares_nothing_reaches_nothing() {
        let p = policy(&domains(&json!({"connectDomains": ["http://localhost:1"]})));
        assert!(p.contains("connect-src 'none'"), "{p}");
        assert!(!p.contains("http"), "{p}");
        let d = domains(
            &json!({"connectDomains": ["https://a.test"], "resourceDomains": ["https://b.test"]}),
        );
        let p = policy(&d);
        assert!(p.contains("connect-src https://a.test;"), "{p}");
        assert!(
            p.contains("script-src 'unsafe-inline' https://b.test;"),
            "{p}"
        );
    }

    #[test]
    fn the_policy_comes_before_anything_of_the_page() {
        for html in [
            "<!DOCTYPE html><html>x",
            "\u{feff}\n <!doctype html>x",
            "x<!doctype html>",
            "é",
        ] {
            let d = document(html, "P", true);
            assert!(d.starts_with("<!doctype html><meta http-equiv"), "{d}");
        }
        assert_eq!(
            document("<!DOCTYPE html>x", "P", true)
                .matches("octype")
                .count(),
            1
        );
    }

    #[test]
    fn only_an_app_page_is_taken_from_the_answer() {
        let of = |mime: &str| json!({"contents": [{"uri": "ui://a", "mimeType": mime, "text": "<p>", "_meta": {"ui": {"prefersBorder": true}}}]});
        let (html, meta) = page_of(&of("text/html; profile=mcp-app"), "ui://a").unwrap();
        assert_eq!(
            (html.as_str(), &meta["prefersBorder"]),
            ("<p>", &json!(true))
        );
        assert!(page_of(&of("text/html"), "ui://a").is_none());
        assert!(page_of(&of("text/html;profile=mcp-app"), "ui://b").is_none());
    }

    #[test]
    fn a_kept_page_is_sealed_served_once_and_found_only_by_its_ids() {
        let dir = tempfile::tempdir().unwrap();
        let app = SavedApp {
            server: "charts".into(),
            definition: Value::Null,
            input: json!({"a": 1}),
            result: Value::Null,
            html: "<p>secret page".into(),
            domains: Domains::default(),
            border: true,
        };
        let name = save(dir.path(), Uuid::now_v7(), &app).unwrap();
        let raw = std::fs::read(path_of(dir.path(), &name).unwrap()).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("secret page"));
        let view = open(dir.path(), &name, true).unwrap();
        assert_eq!((view.server.as_str(), view.border), ("charts", true));
        let path = tauri::Url::parse(&view.url).unwrap().path().to_string();
        let first = serve(&path);
        assert_eq!(first.status(), 200);
        let policy = first.headers()["Content-Security-Policy"].to_str().unwrap();
        assert!(policy.starts_with("sandbox allow-scripts allow-forms; default-src 'none'"));
        assert!(!policy.contains("allow-same-origin"));
        assert_eq!(serve(&path).status(), 404);
        for bad in ["../../x", "a/b", "", &format!("{name}/..")] {
            assert!(open(dir.path(), bad, true).is_none(), "{bad}");
        }
    }
}
