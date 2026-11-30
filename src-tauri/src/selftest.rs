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
        camera: None,
        keys: false,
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

/// `--selftest windows`: the main window and the editor, hidden with their real labels and pages, try
/// their title bar (dragging, closing; common/wintest.ts) and put the result in their title.
fn windows(app: &tauri::AppHandle) {
    use std::sync::{Arc, Mutex};
    let seen: Arc<Mutex<serde_json::Map<String, serde_json::Value>>> = Arc::default();
    for (label, page) in [(crate::MAIN, "index.html?wintest=1"), (crate::editor::LABEL, "editor.html?wintest=1")] {
        let s = seen.clone();
        let built = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
            .visible(false)
            .skip_taskbar(true)
            .decorations(false)
            .on_document_title_changed(move |w, title| {
                if let Some(json) = title.strip_prefix("WINTEST ") {
                    let v = serde_json::from_str(json).unwrap_or(serde_json::Value::String(json.into()));
                    s.lock().unwrap().insert(w.label().to_owned(), v);
                }
            })
            .build();
        if let Err(e) = built {
            println!("{{\"error\": \"{label}: {e}\"}}");
        }
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let start = std::time::Instant::now();
        let labels = [crate::MAIN, crate::editor::LABEL];
        loop {
            std::thread::sleep(std::time::Duration::from_millis(200));
            let closed: Vec<bool> = labels.iter().map(|l| handle.get_webview_window(l).is_none()).collect();
            if closed.iter().all(|c| *c) || start.elapsed().as_secs() > 20 {
                let results = seen.lock().unwrap().clone();
                let ok = closed.iter().all(|c| *c) && labels.iter().all(|l| results.get(*l).and_then(|v| v.get("startDragging")).and_then(|v| v.as_str()).is_some_and(|v| !v.contains("not allowed")));
                let report = serde_json::json!({ "what": "windows", "ok": ok, "closed": closed, "results": results, "order": labels });
                println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
                handle.exit(if ok { 0 } else { 1 });
                return;
            }
        }
    });
}

/// Times the main thread (where window calls such as dragging, minimising and closing run) for `secs`,
/// then makes one window call on `label`. Returns the report part.
fn probe(handle: &tauri::AppHandle, label: &str, secs: u64) -> serde_json::Value {
    use std::sync::mpsc::channel;
    use std::time::{Duration, Instant};
    let start = Instant::now();
    let mut worst = 0u128;
    let mut stalls: Vec<(u128, u128)> = Vec::new();
    while start.elapsed().as_secs() < secs {
        let (tx, rx) = channel();
        let t0 = Instant::now();
        let _ = handle.run_on_main_thread(move || {
            let _ = tx.send(());
        });
        let lat = rx.recv_timeout(Duration::from_secs(5)).map(|_| t0.elapsed().as_millis()).unwrap_or(5000);
        worst = worst.max(lat);
        if lat > 250 {
            stalls.push((start.elapsed().as_millis(), lat));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    let (tx, rx) = channel();
    if let Some(w) = handle.get_webview_window(label) {
        std::thread::spawn(move || {
            let _ = w.set_title("probe");
            let _ = tx.send(w.title().ok());
        });
    }
    let title = rx.recv_timeout(Duration::from_secs(5)).ok().flatten();
    serde_json::json!({ "ok": worst < 1000 && title.as_deref() == Some("probe"), "worst_ms": worst, "stalls": stalls, "title": title })
}

/// `--selftest flow`: the whole way of an area recording, hidden (the picker, 4 s of recording with the
/// plaque, «Stop», the editor opening on it), then the main thread is timed in the editor.
fn flow(app: &tauri::AppHandle) {
    use std::time::Duration;
    crate::record::NEVER_SHOW.store(true, std::sync::atomic::Ordering::SeqCst);
    let h = app.clone();
    std::thread::spawn(move || {
        let a = h.clone();
        let _ = h.run_on_main_thread(move || crate::record::pick(&a, "area"));
        std::thread::sleep(Duration::from_secs(2));
        let mut steps = serde_json::Map::new();
        match crate::record::start(&h, "area", Some([0, 0, 640, 360]), None, true, false) {
            Ok(st) if st.state == "countdown" => {
                std::thread::sleep(Duration::from_millis(500));
                steps.insert("go".into(), serde_json::json!(crate::record::go(&h).err()));
            }
            Ok(_) => {}
            Err(e) => {
                steps.insert("start".into(), e.into());
            }
        }
        steps.insert("recording".into(), crate::record::state_now(&h).state.into());
        std::thread::sleep(Duration::from_secs(4));
        crate::record::stop(&h);
        let mut waited = 0;
        while h.get_webview_window(crate::editor::LABEL).is_none() && waited < 100 {
            std::thread::sleep(Duration::from_millis(100));
            waited += 1;
        }
        steps.insert("editor_ms".into(), (waited * 100).into());
        // the page loads, then tries its title bar (common/wintest.ts: dragging, then closing itself);
        // the window gone means its calls went through
        let mut closed_after = None;
        for i in 0..150 {
            std::thread::sleep(Duration::from_millis(100));
            if h.get_webview_window(crate::editor::LABEL).is_none() {
                closed_after = Some(i * 100);
                break;
            }
        }
        let ok = closed_after.is_some() && steps.get("recording").and_then(|v| v.as_str()) == Some("rec");
        let report = serde_json::json!({ "what": "flow", "ok": ok, "steps": steps, "editor_closed_ms": closed_after });
        println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
        h.exit(if ok { 0 } else { 1 });
    });
}

/// `--selftest editorlive <id>`: the editor opened on a recording as after «Stop» (from another thread),
/// hidden; the main thread is timed for 20 s.
fn editor_live(app: &tauri::AppHandle, id: String) {
    let handle = app.clone();
    std::thread::spawn(move || {
        crate::editor::open_page(&handle, &id, "editor.html?hidden=1");
        let p = probe(&handle, crate::editor::LABEL, 20);
        let ok = p["ok"].as_bool().unwrap_or(false);
        let report = serde_json::json!({ "what": "editorlive", "ok": ok, "editor": p });
        println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
        handle.exit(if ok { 0 } else { 1 });
    });
}

/// `--selftest listopen <id>`: the main window, hidden, opens a recording the way a click on its card does
/// (the page's IPC call); the editor must appear and the main thread stay free.
fn list_open(app: &tauri::AppHandle, id: String) {
    use std::time::Duration;
    crate::record::NEVER_SHOW.store(true, std::sync::atomic::Ordering::SeqCst);
    let said: std::sync::Arc<std::sync::Mutex<String>> = std::sync::Arc::default();
    let s2 = said.clone();
    let built = WebviewWindowBuilder::new(app, crate::MAIN, WebviewUrl::App("index.html".into()))
        .visible(false)
        .skip_taskbar(true)
        .decorations(false)
        .on_document_title_changed(move |_, t| *s2.lock().unwrap() = t)
        .build();
    let main = match built {
        Ok(w) => w,
        Err(e) => {
            println!("{}", serde_json::json!({ "what": "listopen", "ok": false, "error": format!("main window: {e}") }));
            app.exit(2);
            return;
        }
    };
    let handle = app.clone();
    std::thread::spawn(move || {
        // the call as a click makes it, once the page can make it (a cold start may take a while)
        let js = format!(
            "window.__TAURI_INTERNALS__ && !window.__listopen && (window.__listopen = 1, window.__TAURI_INTERNALS__.invoke('editor_open', {{ id: {} }}).then(() => document.title = 'OPENED', (e) => document.title = 'ERR ' + e))",
            serde_json::json!(id)
        );
        std::thread::sleep(Duration::from_secs(2));
        for _ in 0..20 {
            let _ = main.eval(js.clone());
            std::thread::sleep(Duration::from_millis(500));
            let said = said.lock().unwrap().clone();
            if said == "OPENED" || said.starts_with("ERR") {
                break;
            }
        }
        let mut waited = None;
        for i in 0..80 {
            std::thread::sleep(Duration::from_millis(100));
            if handle.get_webview_window(crate::editor::LABEL).is_some() {
                waited = Some(i * 100);
                break;
            }
        }
        let answer = said.lock().unwrap().clone();
        let p = probe(&handle, crate::MAIN, 4);
        let ok = waited.is_some() && p["ok"].as_bool().unwrap_or(false);
        let report = serde_json::json!({ "what": "listopen", "ok": ok, "editor_ms": waited, "answer": answer, "main": p });
        println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
        handle.exit(if ok { 0 } else { 1 });
    });
}

pub fn run(what: String, id: Option<String>) {
    #[cfg(windows)]
    if what == "record" {
        record(id.as_deref().and_then(|s| s.parse().ok()).unwrap_or(4.0));
        return;
    }
    // `--selftest import <file>`: a video made into a recording, as «Open a video» does
    #[cfg(windows)]
    if what == "import" {
        match crate::import::import(std::path::Path::new(&id.unwrap_or_default())) {
            Ok(rid) => {
                let dir = crate::paths::recordings_dir().join(&rid);
                let meta = std::fs::read_to_string(dir.join("meta.json")).unwrap_or_default();
                let files: Vec<String> = std::fs::read_dir(&dir).map(|r| r.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
                println!("{}", serde_json::json!({ "what": "import", "ok": true, "id": rid, "files": files, "meta": serde_json::from_str::<serde_json::Value>(&meta).unwrap_or_default() }));
            }
            Err(e) => println!("{}", serde_json::json!({ "what": "import", "ok": false, "error": e })),
        }
        return;
    }
    // `--selftest stt-install [model]`: the local recognizer downloaded (as «Download» in the settings)
    #[cfg(windows)]
    if what == "stt-install" {
        let model = id.unwrap_or_else(|| "base".into());
        let r = crate::stt::install(&model, &|stage, got, total| eprintln!("{stage} {got} {total:?}"));
        println!("{}", serde_json::json!({ "what": "stt-install", "ok": r.is_ok(), "error": r.err(), "cli": crate::stt::cli(), "model": crate::stt::model_path(&model).is_file() }));
        return;
    }
    // `--selftest stt <folder>`: the sound of a recording folder (system.wav, mic.wav) recognized locally
    #[cfg(windows)]
    if what == "stt" {
        let dir = std::path::PathBuf::from(id.unwrap_or_default());
        let x = crate::stt::sound_16k(&dir, &[]);
        let t0 = std::time::Instant::now();
        let r = crate::stt::run_local(&x, "base", "auto", &|p| eprintln!("progress {p}"));
        let secs = t0.elapsed().as_secs_f64();
        match r {
            Ok(segs) => println!(
                "{}",
                serde_json::to_string_pretty(&serde_json::json!({ "what": "stt", "ok": !segs.is_empty(), "seconds": secs, "audio_s": x.len() as f64 / 16_000.0, "lines": segs })).unwrap_or_default()
            ),
            Err(e) => println!("{}", serde_json::json!({ "what": "stt", "ok": false, "error": e })),
        }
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
            crate::record_state,
            crate::pick_info,
            crate::library_list,
            crate::editor_open,
            crate::editor_info,
            crate::editor_save,
            crate::export_track,
            crate::export_samples,
            crate::export_begin,
            crate::export_chunk,
            crate::export_gif_frame,
            crate::export_finish,
            crate::export_cancel,
            crate::music_save,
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
            if what == "windows" {
                windows(app.handle());
                return Ok(());
            }
            if what == "flow" {
                flow(app.handle());
                return Ok(());
            }
            if what == "editorlive" {
                editor_live(app.handle(), id.clone().unwrap_or_default());
                return Ok(());
            }
            if what == "listopen" {
                list_open(app.handle(), id.clone().unwrap_or_default());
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
    // closing the last window does not end it: every check ends with its own exit code
    app.run(|_, event| {
        if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
            api.prevent_exit();
        }
    });
}
