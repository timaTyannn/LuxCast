use std::path::Path;

/// The app's own commands. Declaring them makes tauri-build generate `allow-<command>` permissions, so
/// each command is reachable only from the windows whose capability grants it (capabilities/*.json).
const COMMANDS: &[&str] = &[
    "app_view",
    "app_quit",
    "settings_set",
    "settings_pick_folder",
    "settings_keys_pause",
    "mics_list",
    "cameras_list",
    "apps_running",
    "apps_pick",
    "reveal_path",
    "open_path",
    "licenses_open",
    "record_start",
    "record_state",
    "pick_info",
    "pick_start",
    "pick_go",
    "pick_cancel",
    "rec_pause",
    "rec_stop",
    "library_list",
    "library_rename",
    "library_delete",
    "library_reveal",
    "library_import",
    "editor_open",
    "editor_info",
    "editor_save",
    "editor_style",
    "bg_add",
    "bg_desktop",
    "editor_hub",
    "ui_log",
    "presets_save",
    "presets_delete",
    "voice_start",
    "voice_stop",
    "stt_status",
    "stt_key",
    "stt_install",
    "stt_run",
    "editor_settings",
    "copy_file",
    "audio_levels",
    "clean_audio",
    "music_import",
    "music_save",
    "selftest_report",
    "export_track",
    "export_samples",
    "export_begin",
    "export_chunk",
    "export_gif_frame",
    "export_finish",
    "export_cancel",
    "update_check",
    "update_install",
    "update_page",
];

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    third_party(&root);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("failed to run tauri-build");
}

/// One text with every notice LuxCast.exe carries: OpenScreen's (whose ideas it follows) and the fonts'.
fn third_party(root: &Path) {
    let mut text = String::from(
        "LuxCast carries these third-party works. LuxCast itself is MIT-licensed (see LICENSE).\n\
         LuxCast carries no FFmpeg: it uses the encoders Windows has (Media Foundation).\n\n",
    );
    let mut add = |title: &str, file: &Path| {
        if let Ok(body) = std::fs::read_to_string(file) {
            text.push_str(&format!("{}\n{title}\n{}\n\n{}\n\n", "=".repeat(78), "=".repeat(78), body.trim()));
        }
        println!("cargo:rerun-if-changed={}", file.display());
    };
    add("Notices (OpenScreen, Recordly, fonts, crates)", &root.join("THIRD-PARTY-NOTICES.md"));
    let fonts = root.join("src/assets/fonts");
    add("Geologica (SIL Open Font License 1.1)", &fonts.join("OFL-Geologica.txt"));
    add("IBM Plex Mono (SIL Open Font License 1.1)", &fonts.join("OFL-IBMPlexMono.txt"));
    let out = Path::new(&std::env::var("OUT_DIR").expect("OUT_DIR")).join("third-party.txt");
    std::fs::write(out, text).expect("write third-party.txt");
}
