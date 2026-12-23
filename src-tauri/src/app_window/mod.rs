//! App shell plumbing (spec step 2.23): the window material (none, see-through,
//! or blurred), the dock badge, and UI zoom.
//!
//! Portions ported from Orca (https://github.com/stablyai/orca), MIT,
//! Copyright (c) 2026 Lovecast Inc.

pub mod icon;

/// What sits behind the window's translucent surfaces: nothing, the desktop, or the blurred desktop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowMaterial {
    Off,
    Translucent,
    Blur,
}

/// The system the window runs on, as `std::env::consts::OS` and the OS release string.
#[derive(Debug, Clone, Copy)]
pub struct Host<'a> {
    pub platform: &'a str,
    pub os_release: &'a str,
}

/// The settings the material depends on.
#[derive(Debug, Clone, Default)]
pub struct MaterialSettings {
    pub window_material: Option<WindowMaterial>,
    pub reduce_visual_effects: bool,
    pub terminal_background_opacity: Option<f64>,
}

/// Chromium's zoom base, as Orca: one level multiplies the rendered size by 1.2.
const ZOOM_BASE: f64 = 1.2;
const ZOOM_MIN: f64 = -3.0;
const ZOOM_MAX: f64 = 5.0;

/// Windows draws system backdrops (acrylic) from Windows 11 22H2 (build 22621); earlier builds show black.
const WINDOWS_BACKDROP_MIN_BUILD: u32 = 22621;

/// The materials `host` can draw: Windows has no unblurred see-through, Linux compositors own blur.
pub fn selectable(host: Host) -> &'static [WindowMaterial] {
    use WindowMaterial::*;
    match host.platform {
        "macos" => &[Off, Translucent, Blur],
        "windows" => {
            let build = host
                .os_release
                .split('.')
                .nth(2)
                .and_then(|b| b.parse::<u32>().ok());
            if build.is_some_and(|b| b >= WINDOWS_BACKDROP_MIN_BUILD) {
                &[Off, Blur]
            } else {
                &[Off]
            }
        }
        _ => &[Off, Translucent],
    }
}

/// `material` mapped onto what `host` can draw (a macOS choice opened on Linux, say).
pub fn on_host(material: WindowMaterial, host: Host) -> WindowMaterial {
    let can = selectable(host);
    if can.contains(&material) {
        return material;
    }
    // Only blur degrades: plain see-through never silently becomes a blur.
    if material == WindowMaterial::Blur && can.contains(&WindowMaterial::Translucent) {
        WindowMaterial::Translucent
    } else {
        WindowMaterial::Off
    }
}

/// The material the window is created with. Off unless a surface actually shows through:
/// a covered vibrancy or see-through window still costs the window server work every frame.
pub fn resolve(
    settings: Option<&MaterialSettings>,
    host: Host,
    reduce_transparency: bool,
) -> WindowMaterial {
    let Some(settings) = settings else {
        return WindowMaterial::Off;
    };
    if settings.reduce_visual_effects || reduce_transparency {
        return WindowMaterial::Off;
    }
    if !settings
        .terminal_background_opacity
        .is_some_and(|o| o < 1.0)
    {
        return WindowMaterial::Off;
    }
    on_host(
        settings.window_material.unwrap_or(WindowMaterial::Off),
        host,
    )
}

/// `level` kept in Orca's range (-3 to 5); anything not a number is the default, 0.
pub fn clamp_zoom(level: f64) -> f64 {
    if level.is_finite() {
        level.clamp(ZOOM_MIN, ZOOM_MAX)
    } else {
        0.0
    }
}

/// The webview zoom factor for `level`.
pub fn zoom_factor(level: f64) -> f64 {
    ZOOM_BASE.powf(level)
}

/// Whether the system asks for less transparency ("Reduce transparency" on macOS,
/// "Transparency effects" off on Windows). Run only when a material would apply.
pub fn reduce_transparency() -> bool {
    #[cfg(target_os = "macos")]
    {
        read(
            "defaults",
            &["read", "com.apple.universalaccess", "reduceTransparency"],
        )
        .is_some_and(|out| out.trim() == "1")
    }
    #[cfg(windows)]
    {
        read(
            "reg",
            &[
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "/v",
                "EnableTransparency",
            ],
        )
        .is_some_and(|out| out.contains("0x0"))
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        false
    }
}

/// A command's standard output, if it ran and succeeded.
#[cfg(any(target_os = "macos", windows))]
fn read(program: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(program)
        .args(args)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Draws `material` behind `window` (created transparent when the material is not off).
pub fn apply(window: &tauri::WebviewWindow, material: WindowMaterial) {
    if material != WindowMaterial::Blur {
        // Off needs nothing; Translucent is the transparent window itself.
        return;
    }
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{NSVisualEffectMaterial, NSVisualEffectState, apply_vibrancy};
        // Active: the default follows focus and turns into a flat grey fill while unfocused.
        let _ = apply_vibrancy(
            window,
            NSVisualEffectMaterial::UnderWindowBackground,
            Some(NSVisualEffectState::Active),
            None,
        );
    }
    #[cfg(windows)]
    {
        let _ = window_vibrancy::apply_acrylic(window, None);
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = window;
}

/// Shows `count` on the dock or taskbar icon (none clears it). Windows has no count badge.
#[tauri::command]
pub fn app_set_badge(
    window: tauri::WebviewWindow,
    count: Option<u32>,
) -> Result<(), crate::commands::ApiError> {
    window
        .set_badge_count(count.map(i64::from))
        .map_err(|e| crate::commands::ApiError::new("window.badge", e))
}

/// Zooms the interface to `level` (Orca's zoom levels); returns the level used after clamping.
#[tauri::command]
pub fn ui_set_zoom(
    window: tauri::WebviewWindow,
    level: f64,
) -> Result<f64, crate::commands::ApiError> {
    let level = clamp_zoom(level);
    window
        .set_zoom(zoom_factor(level))
        .map_err(|e| crate::commands::ApiError::new("window.zoom", e))?;
    Ok(level)
}

#[cfg(test)]
mod tests;
