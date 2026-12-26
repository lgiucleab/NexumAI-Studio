//! Guard: the app's Content-Security-Policy closes plugins and `<base>`, which
//! `default-src` doesn't cover: markdown from a model or a repository must not
//! be able to embed an object or move relative URLs elsewhere.

/// The CSP in tauri.conf.json.
fn csp() -> String {
    let conf: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json")).unwrap(),
    )
    .unwrap();
    conf["app"]["security"]["csp"].as_str().unwrap().to_owned()
}

#[test]
fn csp_blocks_objects_and_base() {
    let csp = csp();
    for directive in ["object-src 'none'", "base-uri 'none'"] {
        assert!(csp.contains(directive), "CSP lacks {directive}: {csp}");
    }
}

/// A frame shows untrusted pages (MCP Apps): led to a web address, one could carry data out in
/// its URL; led to Nexum's own page, it would run Nexum in a frame.
#[test]
fn csp_frames_show_only_the_sealed_scheme() {
    let csp = csp();
    let frames: Vec<&str> = csp
        .split(';')
        .map(str::trim)
        .filter(|d| d.starts_with("frame-src"))
        .collect();
    assert_eq!(frames, ["frame-src mcpapp: http://mcpapp.localhost"]);
}

#[test]
fn csp_scripts_allow_webassembly_but_never_eval_or_inline() {
    let csp = csp();
    let scripts = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.starts_with("script-src "))
        .expect("CSP has a script-src");
    assert!(scripts.contains("'wasm-unsafe-eval'"), "{scripts}");
    for refused in ["'unsafe-eval'", "'unsafe-inline'"] {
        assert!(
            !scripts.contains(refused),
            "script-src allows {refused}: {scripts}"
        );
    }
}
