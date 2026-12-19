//! Tests for the window material choice and the UI zoom levels.

use super::*;

const MAC: Host<'static> = Host {
    platform: "macos",
    os_release: "25.0.0",
};
const LINUX: Host<'static> = Host {
    platform: "linux",
    os_release: "6.8.0",
};
const WIN11: Host<'static> = Host {
    platform: "windows",
    os_release: "10.0.22631",
};
const WIN10: Host<'static> = Host {
    platform: "windows",
    os_release: "10.0.19045",
};

use WindowMaterial::{Blur, Off, Translucent};

#[test]
fn each_system_offers_what_it_can_draw() {
    assert_eq!(selectable(MAC), &[Off, Translucent, Blur]);
    assert_eq!(selectable(WIN11), &[Off, Blur]);
    assert_eq!(selectable(WIN10), &[Off]);
    assert_eq!(selectable(LINUX), &[Off, Translucent]);
}

#[test]
fn a_choice_this_system_cannot_draw_falls_back_without_adding_blur() {
    assert_eq!(on_host(Blur, LINUX), Translucent);
    assert_eq!(on_host(Translucent, WIN11), Off);
    assert_eq!(on_host(Blur, WIN10), Off);
    assert_eq!(on_host(Blur, MAC), Blur);
}

#[test]
fn the_material_is_off_unless_something_shows_through() {
    let chosen = |opacity| MaterialSettings {
        window_material: Some(Blur),
        reduce_visual_effects: false,
        terminal_background_opacity: opacity,
    };
    assert_eq!(resolve(None, MAC, false), Off);
    assert_eq!(resolve(Some(&chosen(None)), MAC, false), Off);
    assert_eq!(resolve(Some(&chosen(Some(1.0))), MAC, false), Off);
    assert_eq!(resolve(Some(&chosen(Some(0.8))), MAC, false), Blur);
    assert_eq!(resolve(Some(&chosen(Some(0.8))), LINUX, false), Translucent);
    // Reduce transparency (the system's) and reduced visual effects (the app's) both win.
    assert_eq!(resolve(Some(&chosen(Some(0.8))), MAC, true), Off);
    let reduced = MaterialSettings {
        reduce_visual_effects: true,
        ..chosen(Some(0.8))
    };
    assert_eq!(resolve(Some(&reduced), MAC, false), Off);
    let unset = MaterialSettings {
        window_material: None,
        ..chosen(Some(0.8))
    };
    assert_eq!(resolve(Some(&unset), MAC, false), Off);
}

#[test]
fn zoom_levels_stay_between_minus_3_and_5_and_scale_by_1_2() {
    assert_eq!(clamp_zoom(f64::NAN), 0.0);
    assert_eq!(clamp_zoom(9.0), 5.0);
    assert_eq!(clamp_zoom(-4.0), -3.0);
    assert_eq!(zoom_factor(0.0), 1.0);
    assert!((zoom_factor(1.0) - 1.2).abs() < 1e-9);
    assert!((zoom_factor(-1.0) - 1.0 / 1.2).abs() < 1e-9);
}
