//! The installed font families, for the font fields' suggestions (Settings → Chat's font family,
//! as Orca). Read with fontdb from the OS font folders; no font file leaves the device.

/// The family names to suggest from `names`: each once (case-insensitively), sorted, without
/// the system's hidden families (macOS names them with a leading dot, such as `.SF NS`).
pub fn suggestions(names: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut out: Vec<String> = names
        .into_iter()
        .map(|n| n.trim().to_owned())
        .filter(|n| !n.is_empty() && !n.starts_with('.'))
        .collect();
    out.sort_by_key(|n| n.to_lowercase());
    out.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    out
}

/// The installed font families, sorted. Scanning the font folders takes a moment, so it runs
/// off the async runtime's threads.
#[tauri::command]
pub async fn system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        suggestions(
            db.faces()
                .flat_map(|face| face.families.iter().map(|(name, _)| name.clone())),
        )
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::suggestions;

    #[test]
    fn families_are_unique_sorted_and_skip_hidden_ones() {
        let names = ["Menlo", "geist", ".SF NS", "Geist", "Arial", "  ", "menlo"].map(String::from);
        assert_eq!(suggestions(names), ["Arial", "geist", "Menlo"]);
    }
}
