//! `LuxCast.exe --selftest <what> [<recording id>]`: a hidden window runs a check of the pages in the
//! real WebView2 (WebGPU, the codecs, an export of a recording) and reports it on stdout and in
//! `%LOCALAPPDATA%\LuxCast\selftest.json`; then LuxCast ends. Nothing shows on the screen: no window,
//! no tray, no keys. For the developers' checks without anything popping up.

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn selftest_report(app: tauri::AppHandle, report: serde_json::Value) {
    let text = serde_json::to_string_pretty(&report).unwrap_or_default();
    println!("{text}");
    let _ = std::fs::create_dir_all(crate::paths::local_dir());
    let _ = std::fs::write(crate::paths::local_dir().join("selftest.json"), &text);
    app.exit(0);
}

/// `--selftest record <seconds>`: records a small corner of the main screen with the PC's sound into
/// the recordings (no window: the capture alone) and prints the new id.
#[cfg(windows)]
fn record(secs: f64) {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
    // SAFETY: a plain query.
    let monitor = unsafe { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) };
    let id = crate::library::new_id();
    let req = crate::capture::Request {
        id: id.clone(),
        name: format!("Selftest {id}"),
        dir: crate::paths::recordings_dir().join(&id),
        kind: "area".into(),
        source: crate::capture::video::Source::Monitor { monitor: monitor.0 as isize, crop: Some([0, 0, 960, 540]) },
        origin: (0, 0),
        fps: 60,
        system_audio: true,
        mic: None,
    };
    match crate::capture::Recorder::start(req, |s| eprintln!("status {s:?}")) {
        Ok(rec) => {
            std::thread::sleep(std::time::Duration::from_secs_f64(secs));
            match rec.stop() {
                Ok(m) => println!("{}", serde_json::json!({ "id": m.id, "frames": m.frames, "duration_ms": m.duration_ms, "encoder": m.encoder })),
                Err(e) => println!("{}", serde_json::json!({ "error": e })),
            }
        }
        Err(e) => println!("{}", serde_json::json!({ "error": e })),
    }
}

/// `--selftest affinity`: the picker and the plaque (hidden windows with their real labels and pages)
/// are seen by screenshots before a recording, hidden from every capture during it, seen again after;
/// the editor never hides. Nothing shows on the screen.
fn affinity(app: &tauri::AppHandle) {
    use crate::record::{BAR, PICK, capture_hidden, recording_windows};
    let make = |label: &str, page: &str| WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into())).visible(false).skip_taskbar(true).build();
    let (Ok(pick), Ok(bar), Ok(editor)) = (make(PICK, "pick.html"), make(BAR, "bar.html"), make(crate::editor::LABEL, "editor.html")) else {
        println!("{{\"error\": \"windows\"}}");
        app.exit(2);
        return;
    };
    let read = || [capture_hidden(&pick), capture_hidden(&bar), capture_hidden(&editor)];
    let before = read();
    recording_windows(app, true);
    let during = read();
    recording_windows(app, false);
    let after = read();
    let ok = before == [Some(false); 3] && during == [Some(true), Some(true), Some(false)] && after == [Some(false); 3];
    let report = serde_json::json!({ "what": "affinity", "ok": ok, "before": before, "during": during, "after": after, "order": ["pick", "bar", "editor"] });
    println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
    app.exit(if ok { 0 } else { 1 });
}

pub fn run(what: String, id: Option<String>) {
    #[cfg(windows)]
    if what == "record" {
        record(id.as_deref().and_then(|s| s.parse().ok()).unwrap_or(4.0));
        return;
    }
    let store = crate::settings::Store::load(crate::paths::settings_file());
    let app = tauri::Builder::default()
        .manage(store)
        .manage(crate::hotkeys::Hotkeys::default())
        .manage(crate::record::Recording::default())
        .invoke_handler(tauri::generate_handler![
            selftest_report,
            crate::app_view,
            crate::editor_info,
            crate::editor_save,
            crate::export_track,
            crate::export_samples,
            crate::export_begin,
            crate::export_chunk,
            crate::export_gif_frame,
            crate::export_finish,
            crate::export_cancel,
        ])
        .register_asynchronous_uri_scheme_protocol("luxcast", |_ctx, request, responder| {
            let path = request.uri().path().to_owned();
            let range = request.headers().get("range").and_then(|v| v.to_str().ok()).map(str::to_owned);
            std::thread::spawn(move || {
                let a = crate::library::serve(&crate::paths::recordings_dir(), &crate::paths::backgrounds_dir(), &path, range.as_deref());
                let mut b = tauri::http::Response::builder().status(a.status).header("Content-Type", a.mime).header("Access-Control-Allow-Origin", "*").header("Accept-Ranges", "bytes");
                if let Some(r) = a.range {
                    b = b.header("Content-Range", r);
                }
                if let Ok(r) = b.body(a.body) {
                    responder.respond(r);
                }
            });
        })
        .setup(move |app| {
            if what == "affinity" {
                affinity(app.handle());
                return Ok(());
            }
            let url = format!("editor.html?selftest={what}{}", id.as_ref().map(|i| format!("&id={i}")).unwrap_or_default());
            let w = WebviewWindowBuilder::new(app, "selftest", WebviewUrl::App(url.into())).title("LuxCast selftest").visible(false).skip_taskbar(true).inner_size(1280.0, 720.0).build()?;
            let handle = app.handle().clone();
            // never hangs: 10 minutes at most
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(600));
                println!("{{\"error\": \"selftest timed out\"}}");
                handle.exit(2);
            });
            let _ = w.label();
            let _ = app.get_webview_window("selftest");
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the selftest");
    app.run(|_, _| {});
}
