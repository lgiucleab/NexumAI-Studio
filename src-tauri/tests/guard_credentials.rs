//! Guard for rule 2 ("never read, copy, move or send credentials"): fails the
//! build if any source file mentions a known CLI credential file or keychain
//! API. A mention is not proof of reading, but no Nexum code has a reason to
//! name these, so any hit deserves a human look.

use std::fs;
use std::path::{Path, PathBuf};

/// Strings that only appear in code touching CLI credentials.
const FORBIDDEN: &[&str] = &[
    ".credentials.json",
    "auth.json",
    "oauth_creds.json",
    "Claude Code-credentials",
    "keychain",
    "keyring",
];

/// (file, word) pairs that are allowed: only Nexum's own database-key file, and the one that
/// reads Chrome's cookie key for an import the user asked for (rule 2, exception b), may use
/// the OS secret store. CLI credential file names stay forbidden there. The one file that reads a
/// CLI's sign-in to ask its own provider for the usage (rule 2, exception a) may name them all.
const ALLOWED: &[(&str, &str)] = &[
    ("storage/key.rs", "keyring"),
    ("storage/key.rs", "keychain"),
    ("browser/import/key.rs", "keyring"),
    ("browser/import/key.rs", "keychain"),
    (LIVE_USAGE, ".credentials.json"),
    (LIVE_USAGE, "auth.json"),
    (LIVE_USAGE, "oauth_creds.json"),
    (LIVE_USAGE, "Claude Code-credentials"),
    (LIVE_USAGE, "keychain"),
    (LIVE_USAGE, "keyring"),
];

/// Where exception (a) lives.
const LIVE_USAGE: &str = "src/usage/provider_usage/token.rs";

/// Recursively collects source files under `dir`.
fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            sources(&p, out);
        } else if matches!(
            p.extension().and_then(|x| x.to_str()),
            Some("rs" | "ts" | "tsx" | "js" | "mjs")
        ) {
            out.push(p);
        }
    }
}

/// Every forbidden mention in the source files under `roots`.
fn hits(roots: &[PathBuf]) -> (usize, Vec<String>) {
    let mut files = Vec::new();
    for r in roots {
        sources(r, &mut files);
    }
    let mut hits = Vec::new();
    for f in &files {
        let path = f.to_string_lossy().replace('\\', "/");
        let text = fs::read_to_string(f).unwrap_or_default().to_lowercase();
        for word in FORBIDDEN {
            let allowed = ALLOWED
                .iter()
                .any(|(file, w)| w == word && path.ends_with(file));
            if !allowed && text.contains(&word.to_lowercase()) {
                hits.push(format!("{} mentions {word:?}", f.display()));
            }
        }
    }
    (files.len(), hits)
}

#[test]
fn no_credential_paths_in_source() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let (count, hits) = hits(&[
        root.join("src"),
        root.join("helper").join("src"),
        root.join("..").join("src"),
        root.join("..").join("scripts"),
    ]);
    assert!(count > 0, "no source files found");
    assert!(
        hits.is_empty(),
        "credential references found:\n{}",
        hits.join("\n")
    );
}

#[test]
fn guard_allows_chromes_key_only_where_it_is_read() {
    let d = tempfile::tempdir().unwrap();
    let import = d.path().join("browser").join("import");
    fs::create_dir_all(&import).unwrap();
    fs::write(import.join("key.rs"), "keyring; the Keychain").unwrap();
    let (_, none) = hits(&[d.path().to_path_buf()]);
    assert!(none.is_empty(), "{none:?}");
    fs::write(import.join("chrome.rs"), "use keyring;").unwrap();
    fs::write(d.path().join("browser").join("mod.rs"), "keychain").unwrap();
    fs::write(import.join("key.rs"), "\"Claude Code-credentials\"").unwrap();
    let (_, hits) = hits(&[d.path().to_path_buf()]);
    assert_eq!(hits.len(), 3, "{hits:?}");
}

#[test]
fn guard_allows_sign_ins_only_where_usage_is_asked() {
    let d = tempfile::tempdir().unwrap();
    let live = d.path().join("src").join("usage").join("provider_usage");
    fs::create_dir_all(&live).unwrap();
    fs::write(live.join("token.rs"), "\"auth.json\"; keyring").unwrap();
    let (_, none) = hits(&[d.path().to_path_buf()]);
    assert!(none.is_empty(), "{none:?}");
    // Not its neighbours, nor a file of the same name elsewhere.
    fs::write(live.join("answers.rs"), "\"auth.json\"").unwrap();
    fs::write(d.path().join("src").join("token.rs"), "\"auth.json\"").unwrap();
    let (_, hits) = hits(&[d.path().to_path_buf()]);
    assert_eq!(hits.len(), 2, "{hits:?}");
}

#[test]
fn guard_allows_keyring_only_in_key_rs() {
    let d = tempfile::tempdir().unwrap();
    fs::create_dir_all(d.path().join("storage")).unwrap();
    fs::write(d.path().join("storage").join("key.rs"), "use keyring;").unwrap();
    fs::write(d.path().join("other.rs"), "use keyring;").unwrap();
    fs::write(d.path().join("storage").join("bad.rs"), "\"auth.json\"").unwrap();
    let (_, hits) = hits(&[d.path().to_path_buf()]);
    assert_eq!(hits.len(), 2, "{hits:?}");
    assert!(hits.iter().all(|h| !h.contains("key.rs")));
}
