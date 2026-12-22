//! Terminal colors from the terminals people already use (spec 6.3.5): reads Ghostty's
//! configuration and Warp's theme files, only when the user asks, and hands the interface their
//! colors. Nothing else in those files is used and they are never changed.
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

use serde::{Deserialize, Serialize};
use serde_yaml_ng::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Where a theme came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ThemeSource {
    Ghostty,
    Warp,
    File,
}

/// A theme's colors under xterm.js's names (`background`, `red`, `brightRed`…), as `#rrggbb`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
pub struct TerminalTheme {
    pub name: String,
    pub source: ThemeSource,
    pub colors: BTreeMap<String, String>,
}

/// Bigger files are no themes.
const MAX_BYTES: u64 = 256 * 1024;
/// How many files of one app are looked at.
const MAX_FILES: usize = 500;
/// How deep Warp's themes folder is searched (people clone whole collections into it).
const MAX_DEPTH: usize = 3;

/// The palette's sixteen colors in order, as xterm.js names them.
const ANSI: [&str; 16] = [
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
];

/// What Ghostty shows where neither the theme nor the configuration says.
const GHOSTTY_ANSI: [&str; 16] = [
    "#1d1f21", "#cc6666", "#b5bd68", "#f0c674", "#81a2be", "#b294bb", "#8abeb7", "#c5c8c6",
    "#666666", "#d54e53", "#b9ca4a", "#e7c547", "#7aa6da", "#c397d8", "#70c0b1", "#eaeaea",
];
const GHOSTTY_BACKGROUND: &str = "#282c34";
const GHOSTTY_FOREGROUND: &str = "#ffffff";

type Colors = BTreeMap<String, String>;

/// `#rgb`, `rrggbb` and the like as `#rrggbb`; anything else is no color.
fn hex(value: &str) -> Option<String> {
    let digits = value.trim();
    let digits = digits.strip_prefix('#').unwrap_or(digits);
    if !digits.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let full: String = match digits.len() {
        3 => digits.chars().flat_map(|c| [c, c]).collect(),
        6 => digits.into(),
        _ => return None,
    };
    Some(format!("#{}", full.to_lowercase()))
}

/// The text of a file of sane size.
fn read(path: &Path) -> Option<String> {
    let info = std::fs::metadata(path).ok()?;
    if !info.is_file() || info.len() > MAX_BYTES {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

/// A file's name without its extension, for themes that don't carry one.
fn stem(path: &Path) -> String {
    path.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into()
}

// ---- Ghostty

/// The colors a Ghostty file sets, and the theme it names. Later lines win, as in Ghostty.
fn ghostty_file(text: &str) -> (Colors, Option<String>) {
    let mut colors = Colors::new();
    let mut theme = None;
    for line in text.lines().map(str::trim) {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        let value = value
            .strip_prefix('"')
            .and_then(|v| v.strip_suffix('"'))
            .unwrap_or(value);
        let name = match key.trim() {
            "theme" => {
                theme = (!value.is_empty()).then(|| value.to_string());
                continue;
            }
            "palette" => {
                let Some((n, color)) = value.split_once('=') else {
                    continue;
                };
                let slot = n.trim().parse::<usize>().ok().and_then(|n| ANSI.get(n));
                if let (Some(slot), Some(color)) = (slot, hex(color)) {
                    colors.insert((*slot).into(), color);
                }
                continue;
            }
            "background" => "background",
            "foreground" => "foreground",
            "cursor-color" => "cursor",
            "cursor-text" => "cursorAccent",
            "selection-background" => "selectionBackground",
            "selection-foreground" => "selectionForeground",
            _ => continue,
        };
        if let Some(color) = hex(value) {
            colors.insert(name.into(), color);
        }
    }
    (colors, theme)
}

/// The themes a `theme` value names: one, or a `light:X,dark:Y` pair.
fn ghostty_names(value: &str) -> Vec<String> {
    let pair: Vec<String> = value
        .split(',')
        .filter_map(|part| {
            let (mode, name) = part.trim().split_once(':')?;
            matches!(mode.trim(), "light" | "dark").then(|| name.trim().trim_matches('"').into())
        })
        .collect();
    if pair.is_empty() {
        vec![value.trim().into()]
    } else {
        pair
    }
}

/// `colors` over Ghostty's own, so a theme that sets few looks as it does there.
fn over_ghostty(name: String, colors: Colors) -> TerminalTheme {
    let mut all: Colors = ANSI
        .iter()
        .zip(GHOSTTY_ANSI)
        .map(|(k, v)| ((*k).into(), v.into()))
        .collect();
    all.insert("background".into(), GHOSTTY_BACKGROUND.into());
    all.insert("foreground".into(), GHOSTTY_FOREGROUND.into());
    all.extend(colors);
    let (fg, bg) = (all["foreground"].clone(), all["background"].clone());
    all.entry("cursor".into()).or_insert(fg);
    all.entry("cursorAccent".into()).or_insert(bg);
    TerminalTheme {
        name,
        source: ThemeSource::Ghostty,
        colors: all,
    }
}

/// What Ghostty shows now (its configuration files, a later one winning, over the themes they
/// name), then the themes the user added themselves (`own`). `themes` are the folders a name is
/// looked up in. The hundreds that come with Ghostty are only read when named.
// shortcut: `config-file` includes are not followed, until someone keeps their colors in one.
fn ghostty(configs: &[PathBuf], themes: &[PathBuf], own: &Path, home: &Path) -> Vec<TerminalTheme> {
    let mut set = Colors::new();
    let mut theme = None;
    for text in configs.iter().filter_map(|p| read(p)) {
        let (colors, named) = ghostty_file(&text);
        set.extend(colors);
        theme = named.or(theme);
    }
    let mut found: Vec<TerminalTheme> = Vec::new();
    for name in theme.as_deref().map(ghostty_names).unwrap_or_default() {
        let path = match name.strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None => PathBuf::from(&name),
        };
        let text = if path.is_absolute() {
            read(&path)
        } else if name.contains(['/', '\\']) || name.starts_with("..") {
            None
        } else {
            themes.iter().find_map(|dir| read(&dir.join(&name)))
        };
        if let Some(text) = text {
            let mut colors = ghostty_file(&text).0;
            colors.extend(set.clone());
            let label = path.file_name().unwrap_or_default().to_string_lossy();
            found.push(over_ghostty(label.into(), colors));
        }
    }
    if found.is_empty() && !set.is_empty() {
        found.push(over_ghostty("Ghostty".into(), set));
    }
    for path in files(own, 1) {
        let name: String = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into();
        let colors = read(&path).map(|t| ghostty_file(&t).0).unwrap_or_default();
        if !colors.is_empty() && !found.iter().any(|t| t.name == name) {
            found.push(over_ghostty(name, colors));
        }
    }
    found
}

// ---- Warp

/// A Warp color: plain, or a gradient's first part.
fn warp_color(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => hex(s),
        // An unquoted 112233 is a number to YAML; Warp's own files are quoted.
        Value::Mapping(m) => ["top", "bottom", "left", "right"]
            .iter()
            .find_map(|k| m.get(*k)?.as_str().and_then(hex)),
        _ => None,
    }
}

/// A Warp theme file; `None` when it lacks a background, a text color or any palette color.
fn warp_file(text: &str, fallback: &str) -> Option<TerminalTheme> {
    let root: Value = serde_yaml_ng::from_str(text).ok()?;
    let mut colors = Colors::new();
    for (set, names) in [("normal", &ANSI[..8]), ("bright", &ANSI[8..])] {
        for (i, name) in names.iter().enumerate() {
            let color = root
                .get("terminal_colors")
                .and_then(|c| c.get(set)?.get(ANSI[i]))
                .and_then(warp_color);
            if let Some(color) = color {
                colors.insert((*name).into(), color);
            }
        }
    }
    if colors.is_empty() {
        return None;
    }
    colors.insert("background".into(), warp_color(root.get("background")?)?);
    colors.insert("foreground".into(), warp_color(root.get("foreground")?)?);
    let cursor = ["cursor", "accent"]
        .iter()
        .find_map(|k| warp_color(root.get(*k)?));
    if let Some(cursor) = cursor {
        colors.insert("cursor".into(), cursor);
    }
    let name = root
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    Some(TerminalTheme {
        name: if name.is_empty() { fallback } else { name }.into(),
        source: ThemeSource::Warp,
        colors,
    })
}

/// The files under `dir`, by name, down to `depth` folders.
fn files(dir: &Path, depth: usize) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    let mut out = Vec::new();
    for path in paths {
        if out.len() >= MAX_FILES {
            break;
        }
        let hidden = path
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with('.'));
        if hidden {
            continue;
        }
        if path.is_dir() {
            if depth > 1 {
                out.extend(files(&path, depth - 1));
            }
        } else {
            out.push(path);
        }
    }
    out.truncate(MAX_FILES);
    out
}

/// Whether a file is YAML by its name, as Warp's themes are.
fn is_yaml(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("yaml") || e.eq_ignore_ascii_case("yml"))
}

/// The themes in Warp's theme folders.
fn warp(dirs: &[PathBuf]) -> Vec<TerminalTheme> {
    let mut found: Vec<TerminalTheme> = Vec::new();
    for path in dirs.iter().flat_map(|d| files(d, MAX_DEPTH)) {
        if !is_yaml(&path) {
            continue;
        }
        if let Some(theme) = read(&path).and_then(|t| warp_file(&t, &stem(&path)))
            && !found.contains(&theme)
        {
            found.push(theme);
        }
    }
    found
}

// ---- Where they are

/// A folder from the environment, if it is an absolute path.
fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

/// The folders in `dir` whose name starts with `prefix` (Warp's channels: `.warp`, `.warp-preview`…).
fn starting_with(dir: &Path, prefix: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with(prefix))
        .map(|e| e.path())
        .collect();
    found.sort();
    found
}

/// Ghostty's colors on this computer.
fn find_ghostty(home: &Path) -> Vec<TerminalTheme> {
    let config = env_dir("XDG_CONFIG_HOME")
        .or_else(|| env_dir("LOCALAPPDATA").filter(|_| cfg!(windows)))
        .unwrap_or_else(|| home.join(".config"))
        .join("ghostty");
    let own = config.join("themes");
    let mut dirs = vec![config];
    let mut themes = vec![own.clone()];
    if let Some(resources) = env_dir("GHOSTTY_RESOURCES_DIR") {
        themes.push(resources.join("themes"));
    }
    if cfg!(target_os = "macos") {
        dirs.push(home.join("Library/Application Support/com.mitchellh.ghostty"));
        for apps in [PathBuf::from("/Applications"), home.join("Applications")] {
            themes.push(apps.join("Ghostty.app/Contents/Resources/ghostty/themes"));
        }
    } else if cfg!(target_os = "linux") {
        let shared = std::env::var_os("XDG_DATA_DIRS")
            .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
        themes.extend(
            std::env::split_paths(&shared)
                .chain([
                    home.join(".local/share"),
                    PathBuf::from("/snap/ghostty/current/share"),
                ])
                .map(|d| d.join("ghostty/themes")),
        );
    }
    let configs: Vec<PathBuf> = dirs
        .iter()
        .flat_map(|d| [d.join("config"), d.join("config.ghostty")])
        .collect();
    ghostty(&configs, &themes, &own, home)
}

/// Warp's themes on this computer.
fn find_warp(home: &Path) -> Vec<TerminalTheme> {
    let dirs: Vec<PathBuf> = if cfg!(windows) {
        let warp = env_dir("APPDATA")
            .unwrap_or_else(|| home.into())
            .join("warp");
        starting_with(&warp, "")
            .iter()
            .map(|d| d.join("data").join("themes"))
            .collect()
    } else {
        let (dir, prefix) = if cfg!(target_os = "macos") {
            (home.to_path_buf(), ".warp")
        } else {
            let data = env_dir("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"));
            (data, "warp-")
        };
        starting_with(&dir, prefix)
            .iter()
            .map(|d| d.join("themes"))
            .collect()
    };
    warp(&dirs)
}

/// The colors found in Ghostty or Warp on this computer; empty when there are none.
#[tauri::command]
pub async fn terminal_themes_find(source: ThemeSource) -> Vec<TerminalTheme> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = crate::commands::home_dir();
        match source {
            ThemeSource::Ghostty => find_ghostty(&home),
            ThemeSource::Warp => find_warp(&home),
            ThemeSource::File => Vec::new(),
        }
    })
    .await
    .unwrap_or_default()
}

/// The colors in a file the user picked, from its name and text: a Warp theme when it is YAML,
/// else a Ghostty theme or configuration. `None` when it has none.
#[tauri::command]
pub fn terminal_themes_read(name: String, text: String) -> Option<TerminalTheme> {
    let path = Path::new(&name);
    let theme = if is_yaml(path) {
        warp_file(&text, &stem(path))?
    } else {
        let colors = ghostty_file(&text).0;
        if colors.is_empty() {
            return None;
        }
        over_ghostty(name, colors)
    };
    Some(TerminalTheme {
        source: ThemeSource::File,
        ..theme
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Writes `text` at `dir/name`, making its folders.
    fn put(dir: &Path, name: &str, text: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    #[test]
    fn colors_are_read_in_every_form() {
        assert_eq!(hex("#ABC").as_deref(), Some("#aabbcc"));
        assert_eq!(hex(" 1e1E2e ").as_deref(), Some("#1e1e2e"));
        for bad in [
            "",
            "#",
            "red",
            "#12345",
            "cell-foreground",
            "url(x)",
            "#ééé",
        ] {
            assert_eq!(hex(bad), None, "{bad}");
        }
    }

    #[test]
    fn ghostty_puts_its_configuration_over_the_theme_it_names() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let first = put(
            d,
            "config",
            "# mine\ntheme = Old\nfont-family = Hack\npalette = 1=#ff0000\nbackground = 000",
        );
        let second = put(
            d,
            "config.ghostty",
            "theme = \"Mocha\"\nforeground=#eeeeee\n",
        );
        put(
            d,
            "app/Mocha",
            "background = #1e1e2e\nforeground = #cdd6f4\npalette = 2=#a6e3a1\npalette = 99=#111111\ncursor-color = #f5e0dc",
        );
        let own = d.join("themes");
        put(d, "themes/Mine", "background = #101010");
        put(d, "themes/notes.txt", "no colors here");
        let found = ghostty(&[first, second], &[own.clone(), d.join("app")], &own, d);
        let names: Vec<_> = found.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["Mocha", "Mine"]);
        let c = &found[0].colors;
        assert_eq!(c["background"], "#000000");
        assert_eq!(c["foreground"], "#eeeeee");
        assert_eq!(
            (c["red"].as_str(), c["green"].as_str()),
            ("#ff0000", "#a6e3a1")
        );
        assert_eq!(c["cursor"], "#f5e0dc");
        // What nobody set is Ghostty's own.
        assert_eq!(c["blue"], "#81a2be");
        assert_eq!(found[1].colors["cursor"], GHOSTTY_FOREGROUND);
        assert!(!c.contains_key("font-family"));
    }

    #[test]
    fn a_light_and_dark_pair_gives_both_and_a_missing_theme_none() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        put(d, "t/Day", "background = #ffffff");
        put(d, "t/Night", "background = #000000");
        let none = d.join("none");
        let themes = [d.join("t")];
        let names = |value: &str| -> Vec<String> {
            let config = put(d, "config", &format!("theme = {value}"));
            ghostty(&[config], &themes, &none, d)
                .into_iter()
                .map(|t| t.name)
                .collect()
        };
        assert_eq!(names("light:Day,dark:Night"), ["Day", "Night"]);
        assert_eq!(names("~/t/Day"), ["Day"]);
        assert!(names("Nowhere").is_empty());
        // A name is no way out of the themes folder.
        assert!(names("../t/Day").is_empty());
        // Colors without a theme are Ghostty's.
        let config = put(d, "config", "background = #123456");
        assert_eq!(ghostty(&[config], &themes, &none, d)[0].name, "Ghostty");
        assert!(ghostty(std::slice::from_ref(&none), &themes, &none, d).is_empty());
    }

    const DRACULA: &str = "
name: Dracula
accent: '#ff79c6'
background: {top: '#282a36', bottom: '#000000'}
foreground: '#f8f8f2'
details: darker
terminal_colors:
  normal: {black: '#000000', red: '#ff5555', green: '#50fa7b'}
  bright: {red: '#ff6e67'}
";

    #[test]
    fn warp_themes_are_found_in_nested_folders() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        put(d, "themes/dracula.yaml", DRACULA);
        put(
            d,
            "themes/collection/standard/plain.yml",
            &DRACULA.replace("name: Dracula", ""),
        );
        put(d, "themes/broken.yaml", "background: [");
        put(
            d,
            "themes/no-palette.yaml",
            "background: '#000000'\nforeground: '#ffffff'",
        );
        put(d, "themes/readme.md", DRACULA);
        let found = warp(&[d.join("themes"), d.join("missing")]);
        let names: Vec<_> = found.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names, ["plain", "Dracula"]);
        let c = &found[1].colors;
        assert_eq!(c["background"], "#282a36");
        assert_eq!(c["cursor"], "#ff79c6");
        assert_eq!(
            (c["red"].as_str(), c["brightRed"].as_str()),
            ("#ff5555", "#ff6e67")
        );
        assert!(!c.contains_key("blue"));
    }

    #[test]
    fn a_picked_file_is_read_by_its_kind() {
        let warp = terminal_themes_read("x.YAML".into(), DRACULA.into()).unwrap();
        assert_eq!(
            (warp.name.as_str(), warp.source),
            ("Dracula", ThemeSource::File)
        );
        let ghostty = terminal_themes_read("Mocha".into(), "background=#1e1e2e".into()).unwrap();
        assert_eq!(ghostty.name, "Mocha");
        assert_eq!(terminal_themes_read("notes".into(), "hello".into()), None);
    }
}
