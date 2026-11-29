//! Where LuxCast keeps its things: `%APPDATA%\LuxCast` (settings.json, logs\) and
//! `%LOCALAPPDATA%\LuxCast` (the recordings, which are big and never roam; the editor's backgrounds).

use std::path::PathBuf;

fn under(var: &str, fallback: &str) -> PathBuf {
    // the developers' checks keep everything in a folder of their own (LUXCAST_HOME)
    if let Some(home) = std::env::var_os("LUXCAST_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(home).join(if var == "APPDATA" { "data" } else { "local" });
    }
    match std::env::var_os(var).filter(|v| !v.is_empty()) {
        Some(base) => PathBuf::from(base).join("LuxCast"),
        None => std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join(fallback))).unwrap_or_else(|| PathBuf::from(fallback)),
    }
}

/// `%APPDATA%\LuxCast`, or a folder next to the exe when there is no %APPDATA%.
pub fn data_dir() -> PathBuf {
    under("APPDATA", "LuxCast-data")
}

/// `%LOCALAPPDATA%\LuxCast`: the recordings and what can be made again.
pub fn local_dir() -> PathBuf {
    under("LOCALAPPDATA", "LuxCast-local")
}

pub fn settings_file() -> PathBuf {
    data_dir().join("settings.json")
}

pub fn logs_dir() -> PathBuf {
    data_dir().join("logs")
}

/// One folder per recording: `recordings\<id>\` (screen.mp4, the sound, the cursor, the project).
pub fn recordings_dir() -> PathBuf {
    local_dir().join("recordings")
}

/// The editor's own background pictures (the last ones added), shared by every recording.
pub fn backgrounds_dir() -> PathBuf {
    local_dir().join("backgrounds")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_lives_in_two_folders() {
        let data = data_dir();
        assert!(data.ends_with("LuxCast") || data.ends_with("LuxCast-data"));
        assert_eq!(settings_file(), data.join("settings.json"));
        assert_eq!(logs_dir(), data.join("logs"));
        let local = local_dir();
        assert!(local.ends_with("LuxCast") || local.ends_with("LuxCast-local"));
        assert_eq!(recordings_dir(), local.join("recordings"));
        assert_eq!(backgrounds_dir(), local.join("backgrounds"));
    }
}
