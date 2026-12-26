//! Cookie files: `cookies.txt` (Netscape's format, which most exporters write) and JSON lists,
//! as browser extensions and Playwright write them.

use super::{Cookie, sound};
use crate::browser::profiles::SameSite;
use crate::commands::ApiError;
use serde_json::Value;
use std::path::Path;

/// The largest file read.
const MAX: u64 = 20 * 1024 * 1024;

/// The cookies in the file at `path` that are still good at `now`.
pub fn read(path: &Path, now: i64) -> Result<Vec<Cookie>, ApiError> {
    let bad = |why: String| ApiError::new("browser.import_file", why);
    let size = std::fs::metadata(path)
        .map_err(|e| bad(e.to_string()))?
        .len();
    if size > MAX {
        return Err(bad(format!("{size} bytes")));
    }
    let bytes = std::fs::read(path).map_err(|e| bad(e.to_string()))?;
    let text = String::from_utf8(bytes).map_err(|_| bad("not text".into()))?;
    let mut cookies = parse(text.trim_start_matches('\u{feff}'));
    cookies.retain(|c| sound(c, now));
    if cookies.is_empty() {
        return Err(bad("no cookies in it".into()));
    }
    Ok(cookies)
}

/// The cookies `text` lists, in either format.
fn parse(text: &str) -> Vec<Cookie> {
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Array(list)) => list.iter().filter_map(entry).collect(),
        Ok(all) => {
            let list = all["cookies"].as_array();
            list.into_iter().flatten().filter_map(entry).collect()
        }
        Err(_) => text.lines().filter_map(line).collect(),
    }
}

/// `domain`, with a leading dot only when its subdomains get the cookie too.
fn dotted(domain: &str, subdomains: bool) -> String {
    let host = domain.trim().trim_start_matches('.').to_ascii_lowercase();
    if subdomains { format!(".{host}") } else { host }
}

/// A cookie of a JSON list.
fn entry(v: &Value) -> Option<Cookie> {
    let domain = v["domain"].as_str()?;
    let end = match v["expirationDate"].as_f64() {
        Some(end) => Some(end),
        // -1 is a cookie that ends with the browser.
        None => v["expires"].as_f64().filter(|e| *e >= 0.0),
    };
    // Some exporters drop the dot, but say so.
    let all = domain.trim().starts_with('.') || v["hostOnly"] == Value::Bool(false);
    Some(Cookie {
        domain: dotted(domain, all),
        path: v["path"].as_str().unwrap_or("/").to_string(),
        name: v["name"].as_str()?.to_string(),
        value: v["value"].as_str()?.to_string(),
        expires: end.filter(|_| v["session"] != true).map(|e| e as i64),
        secure: v["secure"] == true,
        http_only: v["httpOnly"] == true,
        same_site: match v["sameSite"]
            .as_str()
            .map(str::to_ascii_lowercase)
            .as_deref()
        {
            Some("no_restriction") => Some(SameSite::None),
            Some(word) => SameSite::from_word(word),
            None => None,
        },
    })
}

/// A line of `cookies.txt`: domain, whether subdomains get it, path, secure, end, name, value.
fn line(line: &str) -> Option<Cookie> {
    let line = line.trim_end_matches('\r');
    let (line, http_only) = match line.strip_prefix("#HttpOnly_") {
        Some(rest) => (rest, true),
        None => (line, false),
    };
    if line.starts_with('#') {
        return None;
    }
    let parts: Vec<&str> = line.splitn(7, '\t').collect();
    let [domain, subdomains, path, secure, end, name, value] = parts[..] else {
        return None;
    };
    let yes = |word: &str| word.eq_ignore_ascii_case("true");
    Some(Cookie {
        domain: dotted(domain, yes(subdomains)),
        path: path.to_string(),
        name: name.to_string(),
        value: value.to_string(),
        // 0 is a cookie that ends with the browser.
        expires: end.parse::<f64>().ok().map(|e| e as i64).filter(|e| *e > 0),
        secure: yes(secure),
        http_only,
        same_site: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads `text` as a picked file.
    fn cookies(text: &str) -> Result<Vec<Cookie>, ApiError> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.txt");
        std::fs::write(&path, text).unwrap();
        read(&path, 1000)
    }

    #[test]
    fn a_cookies_txt_is_read_with_its_flags() {
        let text = "# Netscape HTTP Cookie File\r\n\
            #HttpOnly_.github.com\tTRUE\t/\tTRUE\t2000\tsid\ta=b\tc\r\n\
            x.dev\tFALSE\t/app\tFALSE\t0\ttab\t1\r\n\
            old.com\tFALSE\t/\tFALSE\t999\tgone\t1\r\n\
            broken line\r\n";
        // The value holds a tab, which no cookie may.
        let all = cookies(text).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].domain.as_str(), all[0].expires), ("x.dev", None));
        let all = cookies(&text.replace("\tc\r", "\r")).unwrap();
        let sid = &all[0];
        assert_eq!(
            (sid.domain.as_str(), sid.value.as_str()),
            (".github.com", "a=b")
        );
        assert!(sid.http_only && sid.secure && sid.expires == Some(2000));
    }

    #[test]
    fn a_json_list_is_read_as_extensions_and_playwright_write_it() {
        let list = r#"[
            {"domain":"a.com","hostOnly":false,"name":"s","value":"1","expirationDate":2000.5,"sameSite":"no_restriction","secure":true,"httpOnly":true},
            {"domain":".a.com","name":"t","value":"2","expires":-1,"sameSite":"Lax"},
            {"domain":"evil.com/x","name":"t","value":"2"},
            {"name":"no domain"}, 7
        ]"#;
        for text in [list.to_string(), format!("\u{feff}{{\"cookies\":{list}}}")] {
            let all = cookies(&text).unwrap();
            assert_eq!(all.len(), 2);
            assert_eq!(
                (all[0].domain.as_str(), all[0].expires),
                (".a.com", Some(2000))
            );
            assert_eq!(all[0].same_site, Some(SameSite::None));
            assert_eq!((all[1].path.as_str(), all[1].expires), ("/", None));
            assert_eq!(all[1].same_site, Some(SameSite::Lax));
        }
    }

    #[test]
    fn a_file_without_cookies_is_refused() {
        for text in [
            "",
            "hello",
            "{}",
            "[]",
            "[{\"domain\":\"a.com\",\"name\":\"a;b\",\"value\":\"\"}]",
        ] {
            assert_eq!(
                cookies(text).unwrap_err().code,
                "browser.import_file",
                "{text}"
            );
        }
    }
}
