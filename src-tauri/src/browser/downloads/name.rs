//! What a downloaded file is called. The name comes from a website, so it is only ever a
//! plain file name: no folders, nothing hidden, nothing a system reads as a device.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.

/// The longest name kept, in bytes: every file system takes 255, and a number may be added.
const NAME_MAX: usize = 240;

/// Names Windows reads as devices, whatever their extension.
const DEVICES: [&str; 7] = ["con", "prn", "aux", "nul", "clock$", "conin$", "conout$"];

/// Where a name's extension starts, `.tar.gz` and the like as a whole; its length without one.
fn stem_end(name: &str) -> usize {
    let Some(last) = name.rfind('.').filter(|&at| at > 0) else {
        return name.len();
    };
    let packed = matches!(
        name[last + 1..].to_ascii_lowercase().as_str(),
        "bz" | "bz2" | "gz" | "lz" | "lzma" | "lzo" | "xz" | "z" | "zst"
    );
    match name[..last].rfind('.') {
        Some(inner) if packed && inner > 0 && (2..=5).contains(&(last - inner)) => inner,
        _ => last,
    }
}

/// `name` with its stem cut so that it fits in `max` bytes, its extension kept if it is a real one.
fn fitted(name: &str, max: usize) -> String {
    if name.len() <= max {
        return name.to_string();
    }
    let (stem, extension) = name.split_at(stem_end(name));
    let extension = if extension.len() <= 32 { extension } else { "" };
    let stem = &stem[..stem.floor_char_boundary(max - extension.len())];
    format!("{stem}{extension}")
}

/// Whether a character changes how a name reads without being seen: `exe.txt` written
/// backwards must not pass for a text file.
fn unseen(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}')
}

/// The file name for what a website calls `suggested`.
pub(super) fn safe(suggested: &str) -> String {
    let last = suggested.rsplit(['/', '\\']).next().unwrap_or_default();
    let plain: String = last
        .chars()
        .filter(|c| !unseen(*c))
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let ends = |c: char| c == '.' || c.is_whitespace();
    let name = fitted(plain.trim_matches(ends), NAME_MAX);
    let name = name.trim_end_matches(ends);
    if name.is_empty() {
        return "download".into();
    }
    let stem = name.split('.').next().unwrap_or(name).trim_end();
    let stem = stem.to_ascii_lowercase();
    // COM0 to COM9 and LPT0 to LPT9.
    let port = (stem.starts_with("com") || stem.starts_with("lpt"))
        && stem.chars().count() == 4
        && stem.ends_with(|c: char| c.is_ascii_digit() || "¹²³".contains(c));
    if port || DEVICES.contains(&stem.as_str()) {
        return format!("_{name}");
    }
    name.to_string()
}

/// `name` for the `n`th file called so: "report (1).pdf".
pub(super) fn numbered(name: &str, n: u32) -> String {
    if n == 0 {
        return name.to_string();
    }
    let (stem, extension) = name.split_at(stem_end(name));
    format!("{stem} ({n}){extension}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_website_can_only_choose_a_plain_file_name() {
        for (suggested, name) in [
            ("report.pdf", "report.pdf"),
            ("../../.ssh/authorized_keys", "authorized_keys"),
            ("C:\\Windows\\system.ini", "system.ini"),
            (".zshrc", "zshrc"),
            ("a<b>:c?.txt", "a_b__c_.txt"),
            ("line\nbreak.txt", "line_break.txt"),
            // Shown with its end turned around, it would pass for a PDF.
            ("invoice\u{202E}fdp.exe", "invoicefdp.exe"),
            ("NUL.txt", "_NUL.txt"),
            ("com1", "_com1"),
            ("command.txt", "command.txt"),
            ("trailing. . ", "trailing"),
            ("..", "download"),
            ("", "download"),
            ("folder/", "download"),
        ] {
            assert_eq!(safe(suggested), name, "{suggested:?}");
        }
    }

    #[test]
    fn a_long_name_is_cut_before_its_extension_and_between_characters() {
        let name = safe(&format!("{}.tar.gz", "é".repeat(400)));
        assert!(name.len() <= NAME_MAX && name.ends_with("é.tar.gz"));
        assert!(safe(&format!("a.{}", "b".repeat(400))).len() <= NAME_MAX);
    }

    #[test]
    fn a_second_file_of_the_same_name_gets_a_number() {
        assert_eq!(numbered("a.pdf", 0), "a.pdf");
        assert_eq!(numbered("a.pdf", 1), "a (1).pdf");
        assert_eq!(numbered("a.tar.gz", 2), "a (2).tar.gz");
        assert_eq!(numbered("notes", 3), "notes (3)");
    }
}
