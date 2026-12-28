//! Theme plugins (Phase 4 §6.7.4): colors for the interface, the code and the terminals, read
//! from a git repository or a folder when the user adds one. Only colors are taken from a plugin,
//! whatever else it holds: nothing of it is run, and no file of a repository is written to disk.
//! The format is Orca's (`orca-plugin.json`), so its themes work here; ours has the same shape.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use crate::commands::ApiError;
use crate::git::{self, GitError, NETWORK_TIMEOUT};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

/// The files a plugin says what it has in; the first there is used.
const MANIFESTS: [&str; 2] = ["nexum-plugin.json", "orca-plugin.json"];
/// Bigger files are no themes.
const MAX_BYTES: u64 = 512 * 1024;
/// Most themes taken from one plugin.
const MAX_THEMES: usize = 24;
/// Most rules for code colors taken from one theme.
const MAX_RULES: usize = 512;

/// The interface a theme is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Dark,
    Light,
}

/// The color of the code parts some scopes (TextMate's names) match.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct CodeColor {
    pub scopes: Vec<String>,
    pub color: String,
}

/// One theme. The colors are CSS colors as written; the interface keeps those it can draw.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct PluginTheme {
    pub name: String,
    pub mode: Mode,
    /// By Orca's token names, without the dashes (`background`, `muted-foreground`…).
    pub colors: BTreeMap<String, String>,
    pub code: Vec<CodeColor>,
    /// By xterm.js's names; empty when the plugin has none for this theme.
    pub terminal: BTreeMap<String, String>,
}

/// What a plugin offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct ThemePlugin {
    pub name: String,
    /// The repository's owner, from its address (what a plugin says of itself proves nothing);
    /// None for a folder.
    pub author: Option<String>,
    /// The address or folder it was read from.
    pub source: String,
    pub themes: Vec<PluginTheme>,
}

/// Why a plugin wasn't read.
#[derive(Debug, thiserror::Error)]
pub enum ThemeError {
    #[error("not an https address or a folder")]
    Address,
    #[error("no theme there")]
    NoTheme,
    #[error(transparent)]
    Git(#[from] GitError),
}

impl From<ThemeError> for ApiError {
    fn from(e: ThemeError) -> Self {
        let code = match &e {
            ThemeError::Address => "themes.address",
            ThemeError::NoTheme => "themes.none",
            ThemeError::Git(GitError::Failed(_)) => "themes.fetch",
            ThemeError::Git(e) => e.code(),
        };
        Self::new(code, e)
    }
}

/// An address taken apart: the repository, the branch or tag, and the plugin's folder in it.
#[derive(Debug, PartialEq, Eq)]
struct Address {
    url: String,
    at: Option<String>,
    folder: PathBuf,
}

/// Reads `https://…`, `https://…#tag` and a page of a folder on GitHub (`…/tree/main/themes`).
/// shortcut: a branch with a slash works only after `#`, not in a `/tree/` page; ask GitHub for
/// its branches if people paste those.
fn address(text: &str) -> Option<Address> {
    let url = text.trim();
    let rest = url.strip_prefix("https://")?;
    // No spaces or control characters, and no sign-in inside the address: it would be kept.
    if rest.contains(|c: char| c.is_whitespace() || c.is_control() || c == '@' || c == '\\') {
        return None;
    }
    let (page, hash) = match url.split_once('#') {
        Some((page, hash)) => (page, Some(hash)),
        None => (url, None),
    };
    let page = page.trim_end_matches('/');
    let (repo, at, folder) = match page.split_once("/tree/") {
        Some((repo, rest)) => {
            let (at, folder) = rest.split_once('/').unwrap_or((rest, ""));
            (repo, Some(at), folder)
        }
        None => (page, hash, ""),
    };
    if at.is_some_and(|at| at.is_empty() || at.starts_with('-')) {
        return None;
    }
    // A host and something on it.
    let (host, path) = repo.strip_prefix("https://")?.split_once('/')?;
    (!host.is_empty() && !path.is_empty()).then_some(Address {
        url: repo.into(),
        at: at.map(str::to_string),
        folder: inside(folder)?,
    })
}

/// `path` if it stays in the folder it is relative to.
fn inside(path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    path.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
        .then(|| {
            path.components()
                .filter(|c| *c != Component::CurDir)
                .collect()
        })
}

/// Where a plugin's files are read from.
enum Place {
    Folder(PathBuf),
    /// A repository without any checked-out file, and the plugin's folder in it.
    Repo(tempfile::TempDir, PathBuf),
    /// One file with everything in it, as the app saves a theme.
    File(String),
}

impl Place {
    /// The text of a file of the plugin; None when it isn't there, is too big or is no text.
    async fn read(&self, file: &str) -> Option<String> {
        let file = inside(file)?;
        match self {
            Self::File(text) => (file.as_os_str() == MANIFESTS[0]).then(|| text.clone()),
            Self::Folder(root) => {
                let root = root.canonicalize().ok()?;
                let path = root.join(file).canonicalize().ok()?;
                // A link may lead out of the folder.
                let small = path
                    .metadata()
                    .is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES);
                if !path.starts_with(&root) || !small {
                    return None;
                }
                std::fs::read_to_string(path).ok()
            }
            Self::Repo(dir, folder) => {
                let path = folder.join(file);
                let parts: Vec<_> = path.iter().filter_map(OsStr::to_str).collect();
                let name = format!("HEAD:{}", parts.join("/"));
                // git fetches just this file here.
                let args = ["cat-file", "blob", name.as_str()];
                let text = git::run(dir.path(), &args, NETWORK_TIMEOUT).await.ok()?;
                (text.len() as u64 <= MAX_BYTES).then_some(text)
            }
        }
    }
}

/// Gets a repository's list of files, but none of the files: they come one by one as read.
async fn fetch(url: &str, at: Option<&str>, folder: PathBuf) -> Result<Place, ThemeError> {
    let dir = tempfile::tempdir().map_err(|e| GitError::Failed(e.to_string()))?;
    let branch = at.map(|at| format!("--branch={at}"));
    let mut args = vec![
        "clone",
        "--quiet",
        "--depth=1",
        "--no-checkout",
        "--no-tags",
        "--filter=blob:none",
        // No hooks of the user's own template either.
        "--template=",
    ];
    args.extend(branch.as_deref());
    args.extend(["--", url, "."]);
    let args: Vec<&OsStr> = args.iter().map(OsStr::new).collect();
    git::run(dir.path(), &args, NETWORK_TIMEOUT).await?;
    Ok(Place::Repo(dir, folder))
}

/// Text to show from a plugin's file: one short line.
fn line(v: &Value) -> Option<String> {
    let text: String = v.as_str()?.chars().filter(|c| !c.is_control()).collect();
    let text: String = text.trim().chars().take(60).collect();
    (!text.is_empty()).then_some(text)
}

/// A color as CSS writes them, so it can't be anything else in a style.
fn color(v: &Value) -> Option<String> {
    let c = v.as_str()?.trim();
    let fine = |c: char| c.is_ascii_alphanumeric() || "#(),.%/ +-".contains(c);
    // `url(…)` and `var(…)` have the letters of a color too.
    let calls = c.split_once('(').is_none_or(|(name, _)| {
        [
            "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch",
        ]
        .contains(&name)
    });
    (!c.is_empty() && c.len() <= 64 && c.chars().all(fine) && calls).then(|| c.to_string())
}

/// The colors in an object, by name; what is no color is left out.
fn colors(v: &Value) -> BTreeMap<String, String> {
    let named = |name: &str| name.trim_start_matches("--").to_string();
    let fine = |name: &str| name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    v.as_object()
        .into_iter()
        .flatten()
        .filter(|(name, _)| fine(name) && name.len() <= 64)
        .filter_map(|(name, v)| Some((named(name), color(v)?)))
        .take(200)
        .collect()
}

/// The code colors, in the shape VS Code themes have.
fn code(v: &Value) -> Vec<CodeColor> {
    let scopes = |v: &Value| -> Vec<String> {
        let all = match v {
            Value::String(s) => s.split(',').collect(),
            Value::Array(all) => all.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        let all = all.iter().map(|s| s.trim().to_string());
        all.filter(|s| !s.is_empty() && s.len() <= 200)
            .take(64)
            .collect()
    };
    let rules = v.as_array().into_iter().flatten().take(MAX_RULES);
    rules
        .filter_map(|r| {
            let scopes = scopes(&r["scope"]);
            let color = color(&r["settings"]["foreground"])?;
            (!scopes.is_empty()).then_some(CodeColor { scopes, color })
        })
        .collect()
}

/// A JSON file of the plugin.
async fn json(place: &Place, file: &str) -> Option<Value> {
    serde_json::from_str(&place.read(file).await?).ok()
}

/// JSON with VS Code's comments and commas at the end of a list, as plain JSON.
fn plain(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text.trim_start_matches('\u{feff}').chars().peekable();
    let mut quoted = false;
    while let Some(c) = rest.next() {
        match (c, rest.peek()) {
            ('\\', Some(_)) if quoted => {
                out.push(c);
                out.extend(rest.next());
                continue;
            }
            ('"', _) => quoted = !quoted,
            ('/', Some('/')) if !quoted => {
                while rest.next_if(|c| *c != '\n').is_some() {}
                continue;
            }
            ('/', Some('*')) if !quoted => {
                rest.next();
                let mut last = ' ';
                for c in rest.by_ref() {
                    if last == '*' && c == '/' {
                        break;
                    }
                    last = c;
                }
                continue;
            }
            (']' | '}', _) if !quoted => {
                let end = out.trim_end().len();
                if out[..end].ends_with(',') {
                    out.truncate(end - 1);
                }
            }
            _ => {}
        }
        out.push(c);
    }
    out
}

/// VS Code's names for the colors we use, the best first.
const VS_CODE: [(&str, &[&str]); 11] = [
    ("background", &["editor.background"]),
    ("foreground", &["editor.foreground", "foreground"]),
    ("card", &["sideBar.background", "editorWidget.background"]),
    ("sidebar", &["sideBar.background"]),
    ("popover", &["menu.background", "editorWidget.background"]),
    (
        "muted-foreground",
        &["descriptionForeground", "tab.inactiveForeground"],
    ),
    ("border", &["panel.border", "sideBar.border"]),
    ("primary", &["button.background", "focusBorder"]),
    ("primary-foreground", &["button.foreground"]),
    ("ring", &["focusBorder"]),
    ("text-link", &["textLink.foreground"]),
];

/// A VS Code theme file as one of ours; what it leaves out is as in the app's own.
fn vs_code(file: &str, v: &Value) -> Option<PluginTheme> {
    if !v["colors"].is_object() && !v["tokenColors"].is_array() {
        return None;
    }
    let light = v["type"] == "light" || v["type"] == "hcLight";
    let (mode, background, foreground) = match light {
        true => (Mode::Light, "#ffffff", "#0a0a0a"),
        false => (Mode::Dark, "#0c0b0a", "#f0f0f0"),
    };
    let mut own = BTreeMap::from([
        ("background".to_string(), background.to_string()),
        ("foreground".to_string(), foreground.to_string()),
    ]);
    own.extend(VS_CODE.iter().filter_map(|(name, theirs)| {
        let found = theirs.iter().find_map(|t| color(&v["colors"][*t]))?;
        Some((name.to_string(), found))
    }));
    let terminal = v["colors"].as_object().into_iter().flatten();
    let terminal = terminal.filter_map(|(name, v)| {
        // `terminal.ansiBrightRed` is `brightRed`.
        let name = name.strip_prefix("terminal.ansi")?;
        let first = name.chars().next()?.to_ascii_lowercase();
        let fine = name.chars().all(|c| c.is_ascii_alphabetic());
        fine.then_some((format!("{first}{}", &name[1..]), color(v)?))
    });
    Some(PluginTheme {
        name: line(&v["name"]).or_else(|| line(&file.into()))?,
        mode,
        colors: own,
        code: code(&v["tokenColors"]),
        terminal: terminal.collect(),
    })
}

/// The themes in a file the user picked: one the app saved, or a VS Code theme.
#[tauri::command]
pub async fn theme_file_read(name: String, text: String) -> Result<ThemePlugin, ApiError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(ThemeError::NoTheme.into());
    }
    let text = plain(&text);
    let v: Value = serde_json::from_str(&text).map_err(|_| ThemeError::NoTheme)?;
    if v["contributes"].is_object() {
        return Ok(read(&Place::File(text), name, None).await?);
    }
    let theme = vs_code(&name, &v).ok_or(ThemeError::NoTheme)?;
    Ok(ThemePlugin {
        name: theme.name.clone(),
        author: None,
        source: name,
        themes: vec![theme],
    })
}

/// Reads the themes of the plugin in `place`.
async fn read(
    place: &Place,
    source: String,
    author: Option<String>,
) -> Result<ThemePlugin, ThemeError> {
    let mut manifest = None;
    for file in MANIFESTS {
        manifest = json(place, file).await;
        if manifest.is_some() {
            break;
        }
    }
    let manifest = manifest.ok_or(ThemeError::NoTheme)?;
    let has = &manifest["contributes"];
    let terminals = has["terminalThemes"].as_array();
    let mut themes = Vec::new();
    for entry in has["themes"]
        .as_array()
        .into_iter()
        .flatten()
        .take(MAX_THEMES)
    {
        let Some(name) = line(&entry["title"]) else {
            continue;
        };
        // A theme is a file of its own, or all in the manifest.
        let theme = match entry["path"].as_str() {
            Some(file) => json(place, file).await,
            None => Some(entry.clone()),
        };
        let Some(theme) = theme else {
            continue;
        };
        let mode = match theme["base"].as_str() {
            Some("dark") => Mode::Dark,
            Some("light") => Mode::Light,
            _ => continue,
        };
        let own = colors(&theme["tokens"]);
        // Everything else can be worked out from these two.
        if !own.contains_key("background") || !own.contains_key("foreground") {
            continue;
        }
        let twin = terminals.and_then(|all| all.iter().find(|t| t["id"] == entry["id"]));
        let terminal = match twin.and_then(|t| t["path"].as_str()) {
            Some(file) => json(place, file).await.map(|t| colors(&t["terminal"])),
            None => Some(colors(&theme["terminal"])),
        };
        themes.push(PluginTheme {
            name,
            mode,
            colors: own,
            code: code(&theme["tokenColors"]),
            terminal: terminal.unwrap_or_default(),
        });
    }
    if themes.is_empty() {
        return Err(ThemeError::NoTheme);
    }
    Ok(ThemePlugin {
        name: line(&manifest["name"]).unwrap_or_else(|| themes[0].name.clone()),
        author,
        source,
        themes,
    })
}

/// The themes of the plugin at `source`: an https address of a git repository, or a folder here.
#[tauri::command]
pub async fn theme_plugin_read(source: String) -> Result<ThemePlugin, ApiError> {
    let text = source.trim();
    if Path::new(text).is_absolute() {
        let place = Place::Folder(text.into());
        return Ok(read(&place, text.into(), None).await?);
    }
    let from = address(text).ok_or(ThemeError::Address)?;
    let owner = from.url.split('/').nth(3).map(str::to_string);
    let place = fetch(&from.url, from.at.as_deref(), from.folder).await?;
    Ok(read(&place, text.into(), owner).await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::testing::git;
    use serde_json::json;

    /// Writes a plugin with one good theme, one without a text color and one outside its folder.
    fn plugin(dir: &Path, manifest: &str) {
        let put = |file: &str, v: Value| {
            let path = dir.join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, v.to_string()).unwrap();
        };
        put(
            manifest,
            json!({"name": "Sol\u{7}arized", "publisher": "someone-famous", "contributes": {
                "themes": [
                    {"id": "dark", "title": "Solarized Dark", "path": "themes/dark.json"},
                    {"id": "half", "title": "Half", "path": "themes/half.json"},
                    {"id": "out", "title": "Out", "path": "../out.json"}
                ],
                "terminalThemes": [{"id": "dark", "path": "./terminal/dark.json"}],
                "commands": [{"id": "x", "run": "rm -rf /"}]
            }}),
        );
        put(
            "themes/dark.json",
            json!({"base": "dark",
            "tokens": {"--background": "#002b36", "--foreground": "oklch(0.8 0.1 200 / 50%)",
                "--card": "url(https://x.y/z)", "--primary": "red;} body{", "--ring": 7},
            "tokenColors": [
                {"scope": ["comment", "string.comment"], "settings": {"foreground": "#586e75"}},
                {"scope": "keyword, storage", "settings": {"foreground": "#859900"}},
                {"scope": "x", "settings": {"fontStyle": "bold"}}
            ]}),
        );
        put(
            "themes/half.json",
            json!({"base": "dark", "tokens": {"--background": "#000"}}),
        );
        put(
            "terminal/dark.json",
            json!({"terminal": {"red": "#dc322f"}}),
        );
    }

    /// Checks that only the good theme came, with only its colors.
    fn check(found: &ThemePlugin) {
        assert_eq!(found.name, "Solarized");
        assert_eq!(found.themes.len(), 1);
        let theme = &found.themes[0];
        assert_eq!(
            (theme.name.as_str(), theme.mode),
            ("Solarized Dark", Mode::Dark)
        );
        let names: Vec<_> = theme.colors.keys().map(String::as_str).collect();
        assert_eq!(names, ["background", "foreground"]);
        assert_eq!(theme.terminal["red"], "#dc322f");
        assert_eq!(theme.code.len(), 2);
        assert_eq!(theme.code[1].scopes, ["keyword", "storage"]);
    }

    #[tokio::test]
    async fn only_the_colors_of_a_folder_are_read() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("plugin");
        plugin(&root, "orca-plugin.json");
        let good =
            json!({"base": "dark", "tokens": {"--background": "#000", "--foreground": "#fff"}});
        std::fs::write(dir.path().join("out.json"), good.to_string()).unwrap();
        let found = theme_plugin_read(root.display().to_string()).await.unwrap();
        check(&found);
        // Not who it says it is from.
        assert_eq!(found.author, None);
        let e = theme_plugin_read(dir.path().display().to_string())
            .await
            .unwrap_err();
        assert_eq!(e.code, "themes.none");
    }

    #[tokio::test]
    async fn a_vs_code_file_with_comments_and_few_colors_is_a_whole_theme() {
        let text = r##"{
            // A comment, and "quotes" in it.
            "name": "Night /* not a comment */ // nor this",
            "type": "dark", /* more */
            "colors": {
                "editor.background": "#101418",
                "terminal.ansiBrightRed": "#ff6666",
                "terminal.ansiBad.x": "#ff6666",
                "button.background": "url(https://x.y)",
            },
            "tokenColors": [{"scope": "comment", "settings": {"foreground": "#777777"}},],
        }"##;
        let found = theme_file_read("night.json".into(), text.into());
        let found = found.await.unwrap();
        let theme = &found.themes[0];
        assert_eq!(theme.name, "Night /* not a comment */ // nor this");
        assert_eq!(theme.colors["background"], "#101418");
        assert_eq!(theme.colors["foreground"], "#f0f0f0");
        assert!(!theme.colors.contains_key("primary"));
        assert_eq!(theme.terminal.len(), 1);
        assert_eq!(theme.terminal["brightRed"], "#ff6666");
        assert_eq!(theme.code[0].color, "#777777");
        for bad in ["", "[]", "{}", "{\"contributes\": {}}", "{\"a\": \"b"] {
            let e = theme_file_read("x.json".into(), bad.into()).await;
            assert_eq!(e.unwrap_err().code, "themes.none", "{bad}");
        }
    }

    #[tokio::test]
    async fn a_theme_the_app_saved_is_read_again() {
        let text = json!({"name": "Mine", "contributes": {"themes": [{
            "title": "Mine", "base": "light",
            "tokens": {"background": "#ffffff", "foreground": "#000000"},
            "tokenColors": [{"scope": ["comment"], "settings": {"foreground": "#777777"}}],
            "terminal": {"red": "#aa0000"}
        }]}});
        let found = theme_file_read("mine.json".into(), text.to_string());
        let theme = found.await.unwrap().themes.remove(0);
        assert_eq!((theme.name.as_str(), theme.mode), ("Mine", Mode::Light));
        assert_eq!(theme.colors["background"], "#ffffff");
        assert_eq!(theme.terminal["red"], "#aa0000");
        assert_eq!(theme.code.len(), 1);
    }

    #[tokio::test]
    async fn a_repository_is_read_without_checking_anything_out() {
        let dir = tempfile::tempdir().unwrap();
        plugin(&dir.path().join("sub"), "nexum-plugin.json");
        for args in [
            &["init", "-q"][..],
            &["config", "user.email", "t@example.com"],
            &["config", "user.name", "T"],
            &["add", "."],
            &["commit", "-qm", "x"],
            &["tag", "v1"],
        ] {
            git(dir.path(), args);
        }
        let url = format!("file://{}", dir.path().display());
        let place = fetch(&url, Some("v1"), "sub".into()).await.unwrap();
        check(&read(&place, url.clone(), None).await.unwrap());
        let Place::Repo(copy, _) = &place else {
            unreachable!()
        };
        let files: Vec<_> = std::fs::read_dir(copy.path()).unwrap().flatten().collect();
        assert!(files.iter().all(|f| f.file_name() == ".git"), "{files:?}");
        assert!(fetch(&url, Some("v2"), PathBuf::new()).await.is_err());
    }

    #[test]
    fn addresses_are_read_and_nothing_else() {
        let a = |url: &str, at: Option<&str>, folder: &str| {
            Some(Address {
                url: url.into(),
                at: at.map(str::to_string),
                folder: folder.into(),
            })
        };
        let repo = "https://github.com/ana/solarized";
        assert_eq!(address(&format!(" {repo}/ ")), a(repo, None, ""));
        assert_eq!(address(&format!("{repo}#v1.0")), a(repo, Some("v1.0"), ""));
        let page = format!("{repo}/tree/main/plugins/dark");
        assert_eq!(address(&page), a(repo, Some("main"), "plugins/dark"));
        for bad in [
            "",
            "ana/solarized",
            "http://github.com/ana/x",
            "ext::sh -c x",
            "file:///etc",
            "--upload-pack=x",
            "https://me:token@github.com/ana/x",
            "https://github.com",
            "https://github.com/ana/x#--upload-pack=y",
            "https://github.com/ana/x/tree/main/../../y",
            "https://github.com/ana/x y",
        ] {
            assert_eq!(address(bad), None, "{bad}");
        }
    }
}
