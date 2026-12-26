//! How much disk and memory this computer has left, for the warning before an agent or a build
//! fails for the lack of it. Only the system's own counters are read; no tool is started.

use crate::commands::{ApiError, AppState, git_dir};
use crate::ssh::place;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;
use uuid::Uuid;

/// What is left; none where the system doesn't say.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, specta::Type)]
pub struct Room {
    /// Bytes left on the fuller of the two disks: the app's data and the folder in use.
    #[specta(type = Option<f64>)]
    pub disk: Option<u64>,
    /// Percent of memory programs can still get, with what the system can take back.
    pub memory: Option<f32>,
}

/// Measures both; the folder is a chat's or a project's, unless it is on a host.
#[tauri::command]
pub async fn resources_room(
    state: State<'_, AppState>,
    session_id: Option<Uuid>,
    project_id: Option<Uuid>,
) -> Result<Room, ApiError> {
    let r = state.ready()?;
    let mut folders = vec![r.data_dir.clone()];
    folders.extend(
        git_dir(r, session_id, project_id, None)
            .ok()
            .filter(|dir| place::host(dir).is_none()),
    );
    // A disk on the network may take long to answer.
    tokio::task::spawn_blocking(move || measure(&folders))
        .await
        .map_err(|e| ApiError::new("resources.failed", e.to_string()))
}

/// The room now.
fn measure(folders: &[PathBuf]) -> Room {
    Room {
        disk: folders.iter().filter_map(|f| disk(f)).min(),
        memory: memory(),
    }
}

/// Bytes the user can still write on the disk with `folder`.
#[cfg(unix)]
#[allow(clippy::unnecessary_cast)] // The fields' types differ between systems.
fn disk(folder: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(folder.as_os_str().as_bytes()).ok()?;
    // SAFETY: a C string, and a struct of plain numbers that the call fills.
    unsafe {
        let mut s: libc::statvfs = std::mem::zeroed();
        (libc::statvfs(path.as_ptr(), &mut s) == 0).then(|| s.f_bavail as u64 * s.f_frsize as u64)
    }
}

/// The percent the system itself calls free (what `memory_pressure` prints).
#[cfg(target_os = "macos")]
fn memory() -> Option<f32> {
    let mut level: libc::c_int = 0;
    let mut size = size_of::<libc::c_int>();
    // SAFETY: a C string, and a number with its size for the answer.
    let done = unsafe {
        libc::sysctlbyname(
            c"kern.memorystatus_level".as_ptr(),
            (&raw mut level).cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    (done == 0).then_some(level as f32)
}

/// `/proc/meminfo`.
#[cfg(target_os = "linux")]
fn memory() -> Option<f32> {
    meminfo(&std::fs::read_to_string("/proc/meminfo").ok()?)
}

/// `MemAvailable` counts what the system can take back; `MemFree` would nearly always be low.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn meminfo(text: &str) -> Option<f32> {
    let kb = |name: &str| {
        let line = text.lines().find_map(|l| l.strip_prefix(name))?;
        line.trim().strip_suffix("kB")?.trim().parse::<f32>().ok()
    };
    Some(kb("MemAvailable:")? * 100.0 / kb("MemTotal:")?)
}

#[cfg(windows)]
mod win {
    //! The two calls, by hand: no crate that has them is used otherwise.

    /// MEMORYSTATUSEX.
    #[repr(C)]
    #[derive(Default)]
    pub struct Memory {
        pub length: u32,
        pub load: u32,
        pub total: u64,
        pub free: u64,
        pub rest: [u64; 5],
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn GlobalMemoryStatusEx(memory: *mut Memory) -> i32;
        pub fn GetDiskFreeSpaceExW(
            folder: *const u16,
            mine: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
}

/// Bytes the user can still write on the disk with `folder`.
#[cfg(windows)]
fn disk(folder: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let path: Vec<u16> = folder.as_os_str().encode_wide().chain([0]).collect();
    let mut mine = 0;
    let none = std::ptr::null_mut();
    // SAFETY: a wide string that ends in 0, and a number for the answer; the others are optional.
    let done = unsafe { win::GetDiskFreeSpaceExW(path.as_ptr(), &mut mine, none, none) };
    (done != 0).then_some(mine)
}

/// Physical memory; what the system can take back counts as free.
#[cfg(windows)]
fn memory() -> Option<f32> {
    let mut m = win::Memory {
        length: size_of::<win::Memory>() as u32,
        ..Default::default()
    };
    // SAFETY: the struct the call fills, with its size.
    let done = unsafe { win::GlobalMemoryStatusEx(&mut m) };
    (done != 0 && m.total > 0).then(|| m.free as f32 * 100.0 / m.total as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_computer_says_what_is_left() {
        let gone = PathBuf::from("/no/such/folder");
        let room = measure(&[std::env::temp_dir(), gone]);
        assert!(room.disk.unwrap() > 0);
        let memory = room.memory.unwrap();
        assert!((0.0..=100.0).contains(&memory), "{memory}");
    }

    #[test]
    fn memory_linux_can_take_back_is_left() {
        let text = "MemTotal:       16000000 kB\nMemFree:          200000 kB\nMemAvailable:    8000000 kB\n";
        assert_eq!(meminfo(text), Some(50.0));
        assert_eq!(meminfo("MemTotal: 1 kB\n"), None);
    }
}
