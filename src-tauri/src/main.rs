//! LuxCast: a screen recorder for Windows with an editor. It records an area, a window or a screen
//! with the PC's sound and the microphone, keeps the cursor apart (the editor draws it anew, smooth and
//! bigger, with its clicks), and the editor lays the recording on a background in a rounded frame,
//! zooms in where you click, cuts and exports MP4 or GIF. It lives in the tray.
//!
//! `LuxCast.exe` opens the window; `LuxCast.exe --autostart` (how Windows starts it) goes straight to
//! the tray. A second launch brings the running copy's window up.

// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod apps;
mod backgrounds;
mod capture;
mod clip;
mod demux;
mod denoise;
mod diag;
mod editor;
mod export;
mod faststart;
mod hotkeys;
mod i18n;
mod import;
mod library;
mod loudness;
mod monitors;
mod music;
mod net;
mod paths;
mod record;
mod secret;
mod selftest;
mod settings;
mod stretch;
mod stt;
mod tray;
mod update;
mod voice;
mod win;

use std::path::Path;
#[cfg(test)]
use std::path::PathBuf;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::hotkeys::{Action, Hotkeys};
use crate::settings::{Settings, Store};

/// The main window: the recordings and the settings.
pub const MAIN: &str = "main";
/// To the window: the settings changed elsewhere (the tray).
const EVENT_SETTINGS: &str = "luxcast://settings";
/// To the window: show the settings.
const EVENT_SHOW_SETTINGS: &str = "luxcast://show-settings";
/// To the window: show the recordings (back from the editor).
const EVENT_SHOW_RECORDS: &str = "luxcast://show-records";
/// To every page: the recordings changed (a new one, a rename, a delete).
pub const EVENT_LIBRARY: &str = "luxcast://library";
/// To the main window: how much of an update is downloaded (`{got, total}`).
const EVENT_UPDATE: &str = "luxcast://update";
/// Started by an update (`--after-update`): the window says so once.
static JUST_UPDATED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The release «Check for updates» found, for «Update».
#[derive(Default)]
struct Updates(std::sync::Mutex<Option<update::Release>>);
/// The licences of what LuxCast carries (the fonts, OpenScreen's ideas), made by build.rs.
const THIRD_PARTY: &str = include_str!(concat!(env!("OUT_DIR"), "/third-party.txt"));

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(i) = args.iter().position(|a| a == "--selftest") {
        // a hidden window runs a check of the pages (WebGPU, the codecs, an export) and LuxCast ends;
        // nothing shows on the screen, no tray, no keys
        selftest::run(args.get(i + 1).cloned().unwrap_or_else(|| "gpu".into()), args.get(i + 2).cloned());
        return;
    }
    let quiet = args.iter().any(|a| a == "--autostart" || a == "--tray");
    // started by an update: the copy that downloaded it must end first (it holds the single-instance lock)
    update::wait_for_previous(&args);
    JUST_UPDATED.store(args.iter().any(|a| a == "--after-update"), std::sync::atomic::Ordering::SeqCst);
    let Some(instance) = win::single_instance(|| {}) else {
        // the running copy opens its window
        return;
    };
    let store = Store::load(paths::settings_file());
    i18n::set(i18n::Lang::resolve(&store.get().lang));
    let first_run = store.first_run;

    let app = tauri::Builder::default()
        .plugin(log_plugin())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(store)
        .manage(Hotkeys::default())
        .manage(record::Recording::default())
        .manage(Updates::default())
        .invoke_handler(tauri::generate_handler![
            app_view,
            app_quit,
            settings_set,
            settings_pick_folder,
            settings_keys_pause,
            mics_list,
            cameras_list,
            apps_running,
            apps_pick,
            reveal_path,
            open_path,
            licenses_open,
            record_start,
            record_state,
            pick_info,
            pick_start,
            pick_go,
            pick_cancel,
            rec_pause,
            rec_stop,
            library_list,
            library_rename,
            library_delete,
            library_reveal,
            library_import,
            editor_open,
            editor_info,
            editor_save,
            editor_style,
            bg_add,
            bg_desktop,
            editor_hub,
            ui_log,
            presets_save,
            presets_delete,
            voice_start,
            voice_stop,
            stt_status,
            stt_key,
            stt_install,
            stt_run,
            editor_settings,
            copy_file,
            audio_levels,
            clean_audio,
            music_import,
            music_save,
            export_track,
            export_samples,
            export_begin,
            export_chunk,
            export_gif_frame,
            export_finish,
            export_cancel,
            update_check,
            update_install,
            update_page,
        ])
        // the recordings' files for the pages: video and sound with ranges, pictures, the project
        .register_asynchronous_uri_scheme_protocol("luxcast", |_ctx, request, responder| {
            let path = request.uri().path().to_owned();
            let range = request.headers().get("range").and_then(|v| v.to_str().ok()).map(str::to_owned);
            std::thread::spawn(move || {
                let a = library::serve(&paths::recordings_dir(), &paths::backgrounds_dir(), &path, range.as_deref());
                let mut b = tauri::http::Response::builder()
                    .status(a.status)
                    .header("Content-Type", a.mime)
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Accept-Ranges", "bytes")
                    .header("Cache-Control", "no-store");
                if let Some(r) = a.range {
                    b = b.header("Content-Range", r);
                }
                if let Ok(r) = b.body(a.body) {
                    responder.respond(r);
                }
            });
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            // the window closed while recording a key: the keys must not stay off
            if let tauri::WindowEvent::Destroyed = event
                && window.label() == MAIN
            {
                let hotkeys = app.state::<Hotkeys>();
                if hotkeys.is_paused() {
                    hotkeys.pause(app, false, &app.state::<Store>().get());
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            log::info!("LuxCast {} starting", handle.package_info().version);
            let store = handle.state::<Store>();
            if let Some(note) = &store.note {
                log::warn!("{note}");
            }
            if first_run {
                // the file appears with the defaults, so it is there to look at
                let _ = store.put(store.get());
            }
            let s = store.get();
            // what an earlier update left beside the exe
            if let Ok(exe) = std::env::current_exe() {
                update::tidy(&exe);
            }
            tray::create(&handle)?;
            handle.state::<Hotkeys>().apply(&handle, &s);
            if s.autostart
                && let Err(err) = win::set_autostart(true)
            {
                log::warn!("cannot refresh the autostart entry: {err}");
            }
            apps::configure(&s);
            #[cfg(windows)]
            apps::start(handle.clone());
            if !apps::everywhere() {
                std::thread::spawn(apps::recheck);
            }
            let poked = handle.clone();
            instance.listen(move || {
                let app = poked.clone();
                let _ = poked.run_on_main_thread(move || open_main(&app));
            });
            if !quiet {
                open_main(&handle);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building LuxCast");

    app.run(|app, event| {
        // closing the window keeps LuxCast in the tray; only «Quit» ends it (an explicit exit code)
        match event {
            RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            RunEvent::Exit => record::on_exit(app),
            _ => {}
        }
    });
}

/// `%APPDATA%\LuxCast\logs\luxcast.log`, 3 × 1 MB.
fn log_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_log::{Builder, RotationStrategy, Target, TargetKind, TimezoneStrategy};
    Builder::new()
        .clear_targets()
        .targets([Target::new(TargetKind::Stdout), Target::new(TargetKind::Folder { path: paths::logs_dir(), file_name: Some("luxcast".into()) })])
        .level(log::LevelFilter::Info)
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(3))
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .build()
}

/// A global key (or the tray's item for it).
pub fn on_key<R: Runtime>(app: &AppHandle<R>, action: Action) {
    match action {
        Action::Record => record::toggle(app),
        Action::Open => open_main(app),
    }
}

/// «Quit»: a recording going is saved first.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    record::on_exit(app);
    app.exit(0);
}

/// Shows the main window (made the first time; it shows itself once drawn).
pub fn open_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("LuxCast")
        .inner_size(1180.0, 720.0)
        .resizable(false)
        .maximizable(false)
        .decorations(false)
        .shadow(true)
        .center()
        .visible(false)
        .build();
    match built {
        Ok(w) => square_corners(&w),
        Err(err) => log::warn!("cannot open the window: {err}"),
    }
}

/// The window on its settings.
pub fn open_settings<R: Runtime>(app: &AppHandle<R>) {
    open_main(app);
    let _ = app.emit_to(MAIN, EVENT_SHOW_SETTINGS, ());
}

/// Windows 11 rounds every window; LuxCast's stay square, as the Lux hub.
pub fn square_corners<R: Runtime>(w: &WebviewWindow<R>) {
    #[cfg(windows)]
    if let Ok(hwnd) = w.hwnd() {
        use windows::Win32::Graphics::Dwm::{DWM_WINDOW_CORNER_PREFERENCE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DwmSetWindowAttribute};
        let pref = DWMWCP_DONOTROUND;
        // SAFETY: our own live window; the value is a 4-byte enum as the attribute expects.
        let _ = unsafe { DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, (&pref as *const DWM_WINDOW_CORNER_PREFERENCE).cast(), size_of_val(&pref) as u32) };
    }
    #[cfg(not(windows))]
    let _ = w;
}

// ---------------------------------------------------------------- what the window shows

#[derive(Serialize)]
struct View {
    settings: Settings,
    /// The interface language now (`ru` | `en`), `auto` resolved.
    lang: &'static str,
    version: String,
    /// The export folder the way Explorer names it, and in full.
    out_label: String,
    out_path: String,
    /// Each key: None = not set, false = taken by another program.
    key_record_ok: Option<bool>,
    key_open_ok: Option<bool>,
    /// This run was started by an update.
    just_updated: bool,
}

fn view<R: Runtime>(app: &AppHandle<R>) -> View {
    let settings = app.state::<Store>().get();
    let out = record::out_dir(&settings);
    let hk = app.state::<Hotkeys>();
    View {
        lang: i18n::current().code(),
        version: app.package_info().version.to_string(),
        out_label: win::human_path(&out, &win::known_folders()),
        out_path: out.to_string_lossy().into_owned(),
        key_record_ok: hk.status(Action::Record),
        key_open_ok: hk.status(Action::Open),
        just_updated: JUST_UPDATED.load(std::sync::atomic::Ordering::SeqCst),
        settings,
    }
}

/// What «Check for updates» found.
#[derive(Serialize)]
struct UpdateView {
    current: String,
    latest: String,
    /// The latest release is a later version than this one.
    newer: bool,
    /// Its notes in the interface language.
    notes: String,
    size: u64,
}

/// «Check for updates»: the latest release on GitHub (update.rs).
#[tauri::command]
async fn update_check(app: AppHandle) -> Result<UpdateView, String> {
    let found = tauri::async_runtime::spawn_blocking(update::latest).await.map_err(|e| e.to_string())?;
    let r = found.map_err(|e| format!("{}{e}", i18n::t("GitHub не ответил: ", "GitHub did not answer: ")))?;
    let current = app.package_info().version.to_string();
    let view = UpdateView { newer: update::newer(&r.version, &current), latest: r.version.clone(), notes: update::notes_in(&r.notes, i18n::current() == i18n::Lang::Ru), size: r.size, current };
    if let Ok(mut f) = app.state::<Updates>().0.lock() {
        *f = Some(r);
    }
    Ok(view)
}

/// «Update»: downloads the new exe (progress to the window), checks it, puts it in this one's place, starts it
/// and quits. Nothing changes if any step fails.
#[tauri::command]
async fn update_install(app: AppHandle) -> Result<(), String> {
    let r = app.state::<Updates>().0.lock().ok().and_then(|f| f.clone()).ok_or(i18n::t("Сначала проверь обновления", "Check for updates first"))?;
    if !update::newer(&r.version, &app.package_info().version.to_string()) {
        return Err(i18n::t("Это уже последняя версия", "This is the latest version already").into());
    }
    if matches!(record::state_now(&app).state.as_str(), "rec" | "paused" | "countdown") {
        return Err(i18n::t("Сначала останови запись", "Stop the recording first").into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let (download, _) = update::side_paths(&exe);
    let (handle, to, release) = (app.clone(), download.clone(), r.clone());
    let fetched = tauri::async_runtime::spawn_blocking(move || {
        let mut shown = u64::MAX;
        update::download(&release, &to, |got, total| {
            // a step per percent, not per piece
            let pct = (got * 100).checked_div(total).unwrap_or(0);
            if pct != shown {
                shown = pct;
                let _ = handle.emit_to(MAIN, EVENT_UPDATE, serde_json::json!({"got": got, "total": total}));
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?;
    let installed = fetched.and_then(|()| update::swap(&exe, &download));
    if let Err(e) = installed {
        let _ = std::fs::remove_file(&download);
        log::warn!("update to {} failed: {e}", r.version);
        return Err(format!("{}{e}", i18n::t("Не обновилось: ", "Not updated: ")));
    }
    update::mark_installed_version(&exe, &r.version);
    log::info!("updated to {}, starting it", r.version);
    std::process::Command::new(&exe).arg("--after-update").arg(std::process::id().to_string()).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

/// «What's new»: the release page on GitHub.
#[tauri::command]
fn update_page(app: AppHandle) -> Result<(), String> {
    let page = app.state::<Updates>().0.lock().ok().and_then(|f| f.as_ref().map(|r| r.page.clone())).filter(|p| !p.is_empty());
    win::open_path(Path::new(&page.unwrap_or_else(|| format!("https://github.com/{}/releases", update::REPO))))
}

/// Saves the new settings and applies what changed: the keys, the Run key, the language, the programs.
fn apply<R: Runtime>(app: &AppHandle<R>, new: Settings) -> Result<(), String> {
    let store = app.state::<Store>();
    let old = store.get();
    if new.autostart != old.autostart {
        win::set_autostart(new.autostart)?;
    }
    store.put(new.clone())?;
    if new.key_record != old.key_record || new.key_open != old.key_open {
        app.state::<Hotkeys>().apply(app, &new);
    }
    if new.lang != old.lang {
        i18n::set(i18n::Lang::resolve(&new.lang));
        tray::relabel(app);
    }
    if new.apps_mode != old.apps_mode || new.apps != old.apps {
        apps::configure(&new);
        log::info!("programs: {} {:?}", new.apps_mode, new.apps);
        // the program in front now (off this thread: the keys are registered through the main thread)
        std::thread::spawn(apps::recheck);
    }
    Ok(())
}

/// A patch from anywhere (the window, the picker, the tray): saved, applied, the window told.
pub fn change<R: Runtime>(app: &AppHandle<R>, patch: &Value) -> Result<(), String> {
    let new = settings::merge(&app.state::<Store>().get(), patch)?;
    apply(app, new)?;
    let _ = app.emit_to(MAIN, EVENT_SETTINGS, ());
    Ok(())
}

fn owner_hwnd(window: &WebviewWindow) -> Option<isize> {
    #[cfg(windows)]
    {
        window.hwnd().ok().map(|h| h.0 as isize)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        None
    }
}

/// Runs a modal Windows dialog on the main thread (COM's STA) and waits for it off the IPC thread.
async fn on_main<T: Send + 'static>(app: &AppHandle, f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv()).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- commands: the window

#[tauri::command]
fn app_view(app: AppHandle) -> View {
    view(&app)
}

#[tauri::command]
fn app_quit(app: AppHandle) {
    log::info!("quit from the window");
    quit(&app);
}

/// `patch`: the fields to change, e.g. `{"mic": true}` or `{"style": {"radius": 12}}`.
#[tauri::command]
async fn settings_set(app: AppHandle, patch: Value) -> Result<View, String> {
    change(&app, &patch)?;
    Ok(view(&app))
}

/// «Change» the export folder: Windows' folder dialog. `None` = cancelled.
#[tauri::command]
async fn settings_pick_folder(app: AppHandle, window: WebviewWindow) -> Result<Option<View>, String> {
    #[cfg(windows)]
    {
        let start = record::out_dir(&app.state::<Store>().get());
        let owner = owner_hwnd(&window);
        let picked = on_main(&app, move || win::pick_folder(owner.map(|h| windows::Win32::Foundation::HWND(h as *mut _)), &start)).await??;
        let Some(dir) = picked else { return Ok(None) };
        change(&app, &serde_json::json!({ "out_dir": dir }))?;
        Ok(Some(view(&app)))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window);
        Err("Windows only".into())
    }
}

/// The window is recording a new combination: the keys are off until it is done.
#[tauri::command]
fn settings_keys_pause(app: AppHandle, paused: bool) -> View {
    let s = app.state::<Store>().get();
    app.state::<Hotkeys>().pause(&app, paused, &s);
    view(&app)
}

/// The microphones Windows has, for the settings and the picker.
#[tauri::command]
async fn mics_list() -> Vec<capture::audio::Device> {
    tauri::async_runtime::spawn_blocking(capture::audio::microphones).await.unwrap_or_default()
}

/// The cameras for «Camera» (listing turns none on).
#[tauri::command]
async fn cameras_list() -> Vec<capture::camera::Device> {
    tauri::async_runtime::spawn_blocking(capture::camera::list).await.unwrap_or_default()
}

/// «Programs → Add»: the programs with a window open now.
#[tauri::command]
async fn apps_running() -> Vec<apps::Running> {
    tauri::async_runtime::spawn_blocking(apps::running).await.unwrap_or_default()
}

/// «Programs → Choose .exe»: Windows' «Open» dialog; the program joins the list. `None` = cancelled.
#[tauri::command]
async fn apps_pick(app: AppHandle, window: WebviewWindow) -> Result<Option<View>, String> {
    #[cfg(windows)]
    {
        let owner = owner_hwnd(&window);
        let filter = vec![(i18n::t("Программы", "Programs").to_owned(), "*.exe".to_owned())];
        let picked = on_main(&app, move || win::pick_files(owner.map(|h| windows::Win32::Foundation::HWND(h as *mut _)), None, &filter, false)).await??;
        let Some(exe) = picked.into_iter().next() else {
            return Ok(None);
        };
        let mut list = app.state::<Store>().get().apps;
        list.push(apps::exe_name(&exe));
        let a = app.clone();
        tauri::async_runtime::spawn_blocking(move || change(&a, &serde_json::json!({ "apps": list }))).await.map_err(|e| e.to_string())??;
        Ok(Some(view(&app)))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window);
        Err("Windows only".into())
    }
}

#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    win::reveal(Path::new(&path))
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    win::open_path(Path::new(&path))
}

/// The licences of what LuxCast carries, as a text file opened in the person's editor.
#[tauri::command]
fn licenses_open() -> Result<(), String> {
    let path = paths::local_dir().join("THIRD-PARTY-LICENSES.txt");
    std::fs::create_dir_all(paths::local_dir()).map_err(|e| e.to_string())?;
    std::fs::write(&path, THIRD_PARTY).map_err(|e| e.to_string())?;
    win::open_path(&path)
}

// ---------------------------------------------------------------- commands: recording

/// The window's «Area», «Window», «Screen»: the picker.
#[tauri::command]
async fn record_start(app: AppHandle, mode: String) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || record::pick(&a, &mode));
}

#[tauri::command]
fn record_state(app: AppHandle) -> record::State {
    record::state_now(&app)
}

#[tauri::command]
fn pick_info(app: AppHandle) -> Option<record::PickInfo> {
    record::pick_info(&app)
}

/// «Start» on the picker: `rect` (an area, monitor px) or `hwnd` (a window).
#[tauri::command]
async fn pick_start(app: AppHandle, mode: String, rect: Option<[i32; 4]>, hwnd: Option<isize>, system_audio: bool, mic: bool) -> Result<record::State, String> {
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || record::start(&a, &mode, rect, hwnd, system_audio, mic)).await.map_err(|e| e.to_string())?
}

/// After the 3-2-1.
#[tauri::command]
async fn pick_go(app: AppHandle) -> Result<(), String> {
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || record::go(&a)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn pick_cancel(app: AppHandle) {
    record::cancel(&app);
}

#[tauri::command]
fn rec_pause(app: AppHandle, on: bool) {
    record::pause(&app, on);
}

#[tauri::command]
fn rec_stop(app: AppHandle) {
    record::stop(&app);
}

// ---------------------------------------------------------------- commands: the recordings

#[tauri::command]
async fn library_list() -> Vec<library::Item> {
    tauri::async_runtime::spawn_blocking(|| library::list(&paths::recordings_dir())).await.unwrap_or_default()
}

#[tauri::command]
fn library_rename(app: AppHandle, id: String, name: String) -> Result<(), String> {
    library::rename(&paths::recordings_dir(), &id, &name)?;
    let _ = app.emit(EVENT_LIBRARY, ());
    Ok(())
}

/// Into the Recycle Bin (the window asked first). The editor on it closes.
#[tauri::command]
fn library_delete(app: AppHandle, id: String) -> Result<(), String> {
    if editor::current().as_deref() == Some(id.as_str())
        && let Some(w) = app.get_webview_window(editor::LABEL)
    {
        let _ = w.close();
    }
    library::delete(&paths::recordings_dir(), &id)?;
    let _ = app.emit(EVENT_LIBRARY, ());
    Ok(())
}

#[tauri::command]
fn library_reveal(id: String) -> Result<(), String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).ok_or("no recording")?;
    win::reveal(&dir.join("screen.mp4"))
}

// ---------------------------------------------------------------- commands: the editor

/// A recording opened from the list. Async on purpose: a sync command runs inside the calling page's
/// WebView2 message handler, and building the editor's WebView2 there never finishes (the page's
/// later calls, its own close and minimise among them, then wait forever).
#[tauri::command]
async fn editor_open(app: AppHandle, id: String) -> Result<(), String> {
    library::meta(&paths::recordings_dir(), &id)?;
    editor::open(&app, &id);
    Ok(())
}

/// The recording to show: `id`, or the one the editor was opened on.
#[tauri::command]
async fn editor_info(app: AppHandle, id: Option<String>) -> Result<editor::Info, String> {
    let id = id.or_else(editor::current).ok_or("no recording")?;
    let a = app.clone();
    tauri::async_runtime::spawn_blocking(move || editor::info(&a, &id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn editor_save(app: AppHandle, id: String, project: Value) -> Result<(), String> {
    if editor::save(&id, &project)? {
        let _ = app.emit(EVENT_LIBRARY, ());
    }
    Ok(())
}

/// The look just chosen becomes the one new recordings start with.
#[tauri::command]
fn editor_style(app: AppHandle, style: Value) -> Result<(), String> {
    change(&app, &serde_json::json!({ "style": style }))
}

/// «+» among the backgrounds: Windows' «Open» dialog; the picture joins the library. Its name, or
/// `None` when cancelled.
#[tauri::command]
async fn bg_add(app: AppHandle, window: WebviewWindow) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let owner = owner_hwnd(&window);
        let filter = vec![(i18n::t("Картинки", "Pictures").to_owned(), "*.png;*.jpg;*.jpeg;*.webp".to_owned())];
        let start = win::Known::Pictures.path();
        let picked = on_main(&app, move || win::pick_files(owner.map(|h| windows::Win32::Foundation::HWND(h as *mut _)), start.as_deref(), &filter, false)).await??;
        let Some(file) = picked.into_iter().next() else {
            return Ok(None);
        };
        backgrounds::add(&paths::backgrounds_dir(), Path::new(&file)).map(Some)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window);
        Err("Windows only".into())
    }
}

/// «Open a video»: an MP4 picked becomes a recording (import.rs); its id, or none when cancelled.
#[tauri::command]
async fn library_import(app: AppHandle, window: WebviewWindow) -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        let owner = owner_hwnd(&window);
        let filter = vec![(i18n::t("Видео MP4", "MP4 videos").to_owned(), "*.mp4;*.m4v;*.mov".to_owned())];
        let start = win::Known::Videos.path();
        let picked = on_main(&app, move || win::pick_files(owner.map(|h| windows::Win32::Foundation::HWND(h as *mut _)), start.as_deref(), &filter, false)).await??;
        let Some(file) = picked.into_iter().next() else {
            return Ok(None);
        };
        let id = tauri::async_runtime::spawn_blocking(move || import::import(Path::new(&file))).await.map_err(|e| e.to_string())??;
        let _ = app.emit(EVENT_LIBRARY, ());
        Ok(Some(id))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window);
        Err("Windows only".into())
    }
}

/// «Desktop» among the backgrounds: the wallpaper now joins the library; its name.
#[tauri::command]
async fn bg_desktop() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| backgrounds::add_desktop(&paths::backgrounds_dir())).await.map_err(|e| e.to_string())?
}

/// A line from a page into the log (the editor's title bar: presses and window calls); a press on the
/// title bar also logs our windows' state (diag.rs).
#[tauri::command]
async fn ui_log(app: AppHandle, line: String) {
    let line: String = line.chars().take(300).collect();
    log::info!("ui: {line}");
    if line.starts_with("titlebar press") {
        diag::windows(&app, "titlebar press");
    }
}

/// «Save the look»: `style` under `name` (the same name is replaced; the newest first). The presets now.
#[tauri::command]
fn presets_save(app: AppHandle, name: String, style: Value) -> Result<Vec<settings::Preset>, String> {
    let mut list = app.state::<Store>().get().presets;
    let name = name.trim().to_owned();
    if name.is_empty() {
        return Err(i18n::t("Нужно название", "A name is needed").into());
    }
    list.retain(|p| p.name.to_lowercase() != name.to_lowercase());
    list.insert(0, settings::Preset { name, style });
    list.truncate(20);
    change(&app, &serde_json::json!({ "presets": list }))?;
    Ok(app.state::<Store>().get().presets)
}

/// The editor's «Voice»: the microphone (the settings' one) recorded beside recording `id`.
#[tauri::command]
async fn voice_start(app: AppHandle, id: String) -> Result<String, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    let mic = app.state::<Store>().get().mic_device;
    tauri::async_runtime::spawn_blocking(move || voice::start(dir, mic)).await.map_err(|e| e.to_string())?
}

/// What the subtitles' recognizer is and has: the settings' choice, the local program and models
/// downloaded, which services have a key kept.
#[derive(Serialize)]
struct SttStatus {
    mode: String,
    model: String,
    lang: String,
    base_url: String,
    api_model: String,
    local_bin: bool,
    local_models: Vec<String>,
    models: Vec<(String, u64)>,
    keys: std::collections::BTreeMap<String, bool>,
    busy: bool,
}

static STT_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn stt_status_of(s: &settings::Settings) -> SttStatus {
    SttStatus {
        mode: s.stt_mode.clone(),
        model: s.stt_model.clone(),
        lang: s.stt_lang.clone(),
        base_url: s.stt_base_url.clone(),
        api_model: s.stt_api_model.clone(),
        local_bin: stt::cli().is_some(),
        local_models: stt::MODELS.iter().filter(|(m, _)| stt::model_path(m).is_file()).map(|(m, _)| (*m).to_owned()).collect(),
        models: stt::MODELS.iter().map(|(m, b)| ((*m).to_owned(), *b)).collect(),
        keys: ["openai", "groq", "custom"].iter().map(|p| ((*p).to_owned(), secret::get(&format!("stt-{p}")).is_some())).collect(),
        busy: STT_BUSY.load(std::sync::atomic::Ordering::SeqCst),
    }
}

#[tauri::command]
fn stt_status(app: AppHandle) -> SttStatus {
    stt_status_of(&app.state::<Store>().get())
}

/// A service's key kept by Windows (empty: taken away).
#[tauri::command]
fn stt_key(app: AppHandle, provider: String, key: String) -> Result<SttStatus, String> {
    if !matches!(provider.as_str(), "openai" | "groq" | "custom") {
        return Err("no such service".into());
    }
    secret::set(&format!("stt-{provider}"), key.trim())?;
    Ok(stt_status_of(&app.state::<Store>().get()))
}

/// «Download»: the local recognizer's program and the chosen model, the progress on `luxcast://stt`.
#[tauri::command]
async fn stt_install(app: AppHandle) -> Result<SttStatus, String> {
    if STT_BUSY.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return Err(i18n::t("Распознаватель уже занят", "The recognizer is busy").into());
    }
    let a = app.clone();
    let model = app.state::<Store>().get().stt_model;
    let r = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            stt::install(&model, &|stage, got, total| {
                let _ = a.emit("luxcast://stt", serde_json::json!({ "stage": stage, "got": got, "total": total }));
            })
        }
        #[cfg(not(windows))]
        {
            let _ = (a, model);
            Err::<(), String>("Windows only".into())
        }
    })
    .await
    .map_err(|e| e.to_string());
    STT_BUSY.store(false, std::sync::atomic::Ordering::SeqCst);
    r??;
    Ok(stt_status_of(&app.state::<Store>().get()))
}

/// «Recognize speech»: the recording's sound (and its narration: file, recording second) to lines,
/// the settings' way; the progress on `luxcast://stt`.
#[tauri::command]
async fn stt_run(app: AppHandle, id: String, voices: Vec<(String, f64)>) -> Result<Vec<stt::Seg>, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    if STT_BUSY.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return Err(i18n::t("Распознаватель уже занят", "The recognizer is busy").into());
    }
    let s = app.state::<Store>().get();
    let a = app.clone();
    let r = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<stt::Seg>, String> {
        let x = stt::sound_16k(&dir, &voices);
        if x.iter().all(|v| v.abs() < 1e-3) {
            return Err(i18n::t("В записи нет звука", "The recording has no sound").into());
        }
        let progress = |p: u64| {
            let _ = a.emit("luxcast://stt", serde_json::json!({ "stage": "run", "got": p, "total": 100 }));
        };
        #[cfg(windows)]
        {
            if s.stt_mode == "local" {
                return stt::run_local(&x, &s.stt_model, &s.stt_lang, &progress);
            }
            let (base, model) = stt::endpoint(&s.stt_mode, &s.stt_base_url, &s.stt_api_model).ok_or_else(|| i18n::t("Не указан адрес сервиса", "No service address").to_owned())?;
            let key = secret::get(&format!("stt-{}", s.stt_mode)).unwrap_or_default();
            if key.is_empty() && s.stt_mode != "custom" {
                return Err(i18n::t("Нет ключа: задай его в настройках LuxCast", "No key: set it in LuxCast's settings").into());
            }
            stt::run_api(&x, &base, &model, &key, &s.stt_lang, &progress)
        }
        #[cfg(not(windows))]
        {
            let _ = (s, progress);
            Err("Windows only".into())
        }
    })
    .await
    .map_err(|e| e.to_string());
    STT_BUSY.store(false, std::sync::atomic::Ordering::SeqCst);
    let segs = r??;
    log::info!("stt: {} lines", segs.len());
    Ok(segs)
}

/// «Find pauses»: the recording's loudness (PC, microphone, narration) every 50 ms, dBFS.
#[tauri::command]
async fn audio_levels(id: String, voices: Vec<(String, f64)>) -> Result<Vec<f32>, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    tauri::async_runtime::spawn_blocking(move || stt::levels(&stt::sound_16k(&dir, &voices))).await.map_err(|e| e.to_string())
}

/// «Clean the sound»: `files` (the microphone, the narration) denoised into `<name>.clean.wav`; their names.
#[tauri::command]
async fn clean_audio(id: String, files: Vec<String>) -> Result<Vec<String>, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    tauri::async_runtime::spawn_blocking(move || files.iter().filter(|f| dir.join(f).is_file()).map(|f| denoise::clean_file(&dir, f)).collect::<Result<Vec<_>, _>>())
        .await
        .map_err(|e| e.to_string())?
}

/// «Your music…»: a sound file picked (Windows' «Open» dialog), decoded into the recording's folder.
#[tauri::command]
async fn music_import(app: AppHandle, window: WebviewWindow, id: String) -> Result<Option<music::Clip>, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    #[cfg(windows)]
    {
        let owner = owner_hwnd(&window);
        let filter = vec![(i18n::t("Музыка", "Music").to_owned(), "*.mp3;*.wav;*.m4a;*.aac;*.flac;*.wma;*.ogg;*.opus".to_owned())];
        let start = win::Known::Music.path();
        let picked = on_main(&app, move || win::pick_files(owner.map(|h| windows::Win32::Foundation::HWND(h as *mut _)), start.as_deref(), &filter, false)).await??;
        let Some(file) = picked.into_iter().next() else {
            return Ok(None);
        };
        let clip = tauri::async_runtime::spawn_blocking(move || music::import(&dir, Path::new(&file))).await.map_err(|e| e.to_string())??;
        Ok(Some(clip))
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window, dir);
        Err("Windows only".into())
    }
}

/// A track the editor composed: the body is 48 kHz stereo 16-bit samples (little-endian); `x-id` and `x-name`
/// (URI-encoded) in the headers.
#[tauri::command]
async fn music_save(request: tauri::ipc::Request<'_>) -> Result<music::Clip, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw body expected".into());
    };
    let id = header(&request, "x-id").ok_or("no recording")?.to_owned();
    let name = header(&request, "x-name").map(|n| n.to_owned()).unwrap_or_default();
    let dir = library::dir_of(&paths::recordings_dir(), &id).filter(|d| d.is_dir()).ok_or("no recording")?;
    let samples: Vec<f32> = bytes.as_chunks::<2>().0.iter().map(|b| f32::from(i16::from_le_bytes(*b)) / 32768.0).collect();
    let name = urlencoding_decode(&name);
    tauri::async_runtime::spawn_blocking(move || music::save(&dir, &samples, &name)).await.map_err(|e| e.to_string())?
}

/// `%XX` escapes undone (a header carries only ASCII).
fn urlencoding_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..(i + 3).min(s.len())], 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// «Copy»: the exported file on the clipboard, to paste into a chat.
#[tauri::command]
async fn copy_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || clip::copy_file(std::path::Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// The editor's «Set up»: the main window on its settings.
#[tauri::command]
async fn editor_settings(app: AppHandle) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || open_settings(&a));
}

/// The narration stopped: its file and length.
#[tauri::command]
async fn voice_stop() -> Result<voice::Clip, String> {
    tauri::async_runtime::spawn_blocking(voice::stop).await.map_err(|e| e.to_string())?
}

/// A saved look taken away. The presets now.
#[tauri::command]
fn presets_delete(app: AppHandle, name: String) -> Result<Vec<settings::Preset>, String> {
    let mut list = app.state::<Store>().get().presets;
    list.retain(|p| p.name != name);
    change(&app, &serde_json::json!({ "presets": list }))?;
    Ok(app.state::<Store>().get().presets)
}

/// The editor's «Recordings»: back to the window with the list (the editor closes, its project saved).
#[tauri::command]
async fn editor_hub(app: AppHandle) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        open_main(&a);
        let _ = a.emit_to(MAIN, EVENT_SHOW_RECORDS, ());
        let _ = a.emit_to(MAIN, EVENT_LIBRARY, ());
        if let Some(w) = a.get_webview_window(editor::LABEL) {
            let _ = w.close();
        }
    });
}

// ---------------------------------------------------------------- commands: the export

/// The recording's H.264 track (read once, kept for the samples' requests).
/// The recording's picture, or its camera's (`camera.mp4`).
fn media_file(camera: Option<bool>) -> &'static str {
    if camera == Some(true) { "camera.mp4" } else { "screen.mp4" }
}

fn track_of(id: &str, file: &str) -> Result<std::sync::Arc<demux::Track>, String> {
    static CACHE: std::sync::Mutex<Vec<(String, std::sync::Arc<demux::Track>)>> = std::sync::Mutex::new(Vec::new());
    let key = format!("{id}/{file}");
    if let Ok(c) = CACHE.lock()
        && let Some((_, t)) = c.iter().find(|(k, _)| *k == key)
    {
        return Ok(std::sync::Arc::clone(t));
    }
    let dir = library::dir_of(&paths::recordings_dir(), id).ok_or("no recording")?;
    let t = std::sync::Arc::new(demux::read(&dir.join(file))?);
    if let Ok(mut c) = CACHE.lock() {
        c.retain(|(k, _)| k.starts_with(&format!("{id}/")));
        c.push((key, std::sync::Arc::clone(&t)));
    }
    Ok(t)
}

#[tauri::command]
async fn export_track(id: String, camera: Option<bool>) -> Result<std::sync::Arc<demux::Track>, String> {
    tauri::async_runtime::spawn_blocking(move || track_of(&id, media_file(camera))).await.map_err(|e| e.to_string())?
}

/// The bytes of samples `[from, to)`, back to back (a binary answer, not JSON).
#[tauri::command]
async fn export_samples(id: String, from: usize, to: usize, camera: Option<bool>) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = media_file(camera);
        let t = track_of(&id, file)?;
        let dir = library::dir_of(&paths::recordings_dir(), &id).ok_or("no recording")?;
        let (a, b) = (from.min(t.samples.len()), to.min(t.samples.len()));
        demux::sample_bytes(&dir.join(file), &t.samples[a..b.max(a)]).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn export_begin(app: AppHandle, id: String, opts: export::Opts) -> Result<export::Started, String> {
    let dir = library::dir_of(&paths::recordings_dir(), &id).ok_or("no recording")?;
    let out = record::out_dir(&app.state::<Store>().get());
    log::info!("export {id}: {} {}×{} {} fps", opts.format, opts.w, opts.h, opts.fps);
    export::begin(&dir, &out, opts)
}

fn header<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Option<&'a str> {
    request.headers().get(name).and_then(|v| v.to_str().ok())
}

/// One encoded frame: the body is the Annex B bytes; `x-job`, `x-ts` (µs), `x-key` in the headers.
/// Async: a sync command would run on the window's main thread and wait for it.
#[tauri::command]
async fn export_chunk(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw body expected".into());
    };
    let job = header(&request, "x-job").ok_or("no job")?.to_owned();
    let ts: i64 = header(&request, "x-ts").and_then(|v| v.parse().ok()).ok_or("no time")?;
    let key = header(&request, "x-key") == Some("1");
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || export::chunk(&job, &bytes, ts, key)).await.map_err(|e| e.to_string())?
}

/// One drawn GIF frame: the body is its RGBA; `x-job` in the headers.
#[tauri::command]
async fn export_gif_frame(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("raw body expected".into());
    };
    let job = header(&request, "x-job").ok_or("no job")?.to_owned();
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || export::gif_frame(&job, bytes)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_finish(job: String) -> Result<export::Done, String> {
    tauri::async_runtime::spawn_blocking(move || export::finish(&job)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn export_cancel(job: String) {
    export::cancel(&job);
}

/// What the shell's tests share: a mock LuxCast (tauri's mock runtime, no window) and a turn lock for
/// the tests that touch process-wide state (the interface language).
#[cfg(test)]
pub(crate) mod testing {
    use std::path::Path;
    #[cfg(test)]
    use std::path::PathBuf;
    use std::sync::{Mutex, MutexGuard};

    use crate::hotkeys::Hotkeys;
    use crate::settings::Store;

    static TURN: Mutex<()> = Mutex::new(());

    pub fn serial() -> MutexGuard<'static, ()> {
        TURN.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A fresh folder under the system temp.
    pub fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("luxcast-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Settings in `dir\settings.json`.
    pub fn app(dir: &Path) -> tauri::App<tauri::test::MockRuntime> {
        let store = Store::load(dir.join("settings.json"));
        tauri::test::mock_builder()
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .manage(store)
            .manage(Hotkeys::default())
            .manage(crate::record::Recording::default())
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("a mock app")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_change_saves_and_shows() {
        let _turn = testing::serial();
        let dir = testing::temp_dir("view");
        let app = testing::app(&dir);
        let h = app.handle();
        let patch = serde_json::json!({"fps": 30, "out_dir": dir.join("out").to_string_lossy(), "lang": "en", "style": {"radius": 14}});
        let new = settings::merge(&h.state::<Store>().get(), &patch).unwrap();
        apply(h, new).unwrap();
        let v = view(h);
        assert_eq!((v.lang, v.settings.fps), ("en", 30));
        assert_eq!(PathBuf::from(&v.out_path), dir.join("out"));
        assert_eq!(v.version, h.package_info().version.to_string());
        let on_disk = settings::parse(&std::fs::read_to_string(dir.join("settings.json")).unwrap()).unwrap();
        assert_eq!(on_disk, v.settings, "the file holds what the window shows");
        let new = settings::merge(&h.state::<Store>().get(), &serde_json::json!({"lang": "ru"})).unwrap();
        apply(h, new).unwrap();
        assert_eq!(view(h).lang, "ru");
        i18n::set(i18n::Lang::En);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn keys_register_pause_and_report() {
        let _turn = testing::serial();
        let dir = testing::temp_dir("keys");
        let app = testing::app(&dir);
        let h = app.handle();
        let hk = h.state::<Hotkeys>();
        // combinations nobody uses, so the test takes nothing from the person's keyboard
        let mut s = Settings { key_record: "Ctrl+Alt+Shift+F23".into(), key_open: "Ctrl+Alt+Shift+F24".into(), ..Settings::default() };
        hk.apply(h, &s);
        assert_eq!((hk.status(Action::Record), hk.status(Action::Open)), (Some(true), Some(true)));
        hk.pause(h, true, &s);
        assert!(hk.is_paused());
        hk.pause(h, false, &s);
        assert_eq!(hk.status(Action::Record), Some(true), "registered again");
        // a left-out program in front: the keys go, but a recording's key stays
        hk.set_recording(h, true, &s);
        hk.hold_back(h, true, &s);
        assert_eq!(hk.status(Action::Record), Some(true));
        hk.hold_back(h, false, &s);
        hk.set_recording(h, false, &s);
        s.key_open.clear();
        s.key_record = "Ctrl+Alt+Nope".into();
        hk.apply(h, &s);
        assert_eq!((hk.status(Action::Record), hk.status(Action::Open)), (Some(false), None));
        hk.apply(h, &Settings { key_record: String::new(), ..s });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_licences_are_inside() {
        assert!(THIRD_PARTY.contains("SIL OPEN FONT LICENSE"), "the fonts' licence");
        assert!(THIRD_PARTY.contains("OpenScreen"), "OpenScreen's notice");
    }

    /// A command missing from build.rs is refused at run time («not allowed by ACL»), which no other test sees
    /// (they call the functions directly): every command must be declared and granted to some window.
    #[test]
    fn every_command_is_declared_and_granted() {
        let main = include_str!("main.rs");
        let start = main.find("generate_handler![").unwrap() + "generate_handler![".len();
        let handlers: Vec<&str> = main[start..start + main[start..].find(']').unwrap()].split(',').map(str::trim).filter(|s| !s.is_empty()).collect();
        let build = include_str!("../build.rs");
        // `selftest_report` belongs to the hidden selftest app's own handler (selftest.rs)
        let declared: Vec<&str> = build.split('"').skip(1).step_by(2).filter(|s| !s.is_empty() && *s != "selftest_report" && s.chars().all(|c| c.is_ascii_lowercase() || c == '_')).collect();
        let mut a = handlers.clone();
        let mut b = declared.clone();
        a.sort();
        b.sort();
        assert_eq!(a, b, "generate_handler! and build.rs list the same commands");
        let caps = [include_str!("../capabilities/main.json"), include_str!("../capabilities/editor.json"), include_str!("../capabilities/overlay.json")].concat();
        for c in handlers {
            let permission = format!("\"allow-{}\"", c.replace('_', "-"));
            assert!(caps.contains(&permission), "{c} is granted to no window ({permission})");
        }
    }
}
