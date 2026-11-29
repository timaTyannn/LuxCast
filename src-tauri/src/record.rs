//! The recording's life in the app:
//! 1. the picker (`pick.html`, label [`PICK`]): a transparent window over the monitor under the cursor
//!    to choose an area (the last one offered again), a window or the whole screen, the sound switches
//!    and «Start»;
//! 2. the 3-2-1 on the picker, then the recording: the picker turns into the area's four corners
//!    (click-through) or goes away (a window, a screen), and the plaque (`bar.html`, label [`BAR`])
//!    shows the time, the pause and «Stop». Both are kept out of the video;
//! 3. «Stop»: the files are closed and the editor opens on the recording.
//!
//! The capture itself is in `capture/`. Everything the pages see goes out as `luxcast://record`.

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl, WebviewWindowBuilder};

use crate::monitors::{Monitor, Win};
use crate::settings::{Settings, Store};

pub const PICK: &str = "pick";
pub const BAR: &str = "bar";
pub const EVENT_RECORD: &str = "luxcast://record";
const EVENT_PICK: &str = "luxcast://pick";

/// What every page hears about the recording.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct State {
    /// `idle` | `pick` | `countdown` | `starting` | `rec` | `paused` | `saving` | `error`.
    pub state: String,
    /// Recorded so far (pauses left out), ms, and when that was measured (unix ms), for a live clock.
    pub elapsed_ms: u64,
    pub at: u64,
    /// `area` | `window` | `screen` while recording.
    pub mode: String,
    pub error: Option<String>,
    /// A line without red: «the microphone did not open».
    pub warn: Option<String>,
    /// The finished recording's id.
    pub id: Option<String>,
}

/// What the picker needs when it opens.
#[derive(Clone, Debug, Serialize)]
pub struct PickInfo {
    pub mode: String,
    /// The monitor (physical px) and its scale.
    pub w: i32,
    pub h: i32,
    pub scale: f64,
    pub windows: Vec<Win>,
    /// The last area, when it fits on this monitor (its px).
    pub last: Option<[i32; 4]>,
    pub system_audio: bool,
    pub mic: bool,
    pub countdown: bool,
    pub lang: &'static str,
    pub key_record: String,
}

/// What «Start» chose.
#[derive(Clone, Debug)]
struct Target {
    mode: String,
    monitor: Monitor,
    /// The area inside the monitor (px), for `area`.
    rect: Option<[i32; 4]>,
    hwnd: Option<isize>,
    system_audio: bool,
    mic: Option<String>,
    camera: Option<String>,
}

/// The recording going, if any, and the picker's state.
#[derive(Default)]
pub struct Recording {
    #[cfg(windows)]
    pub(crate) current: Mutex<Option<crate::capture::Recorder>>,
    #[cfg(not(windows))]
    pub(crate) current: Mutex<Option<()>>,
    state: Mutex<State>,
    monitor: Mutex<Option<Monitor>>,
    info: Mutex<Option<PickInfo>>,
    target: Mutex<Option<Target>>,
    /// The main window was open when the picker came: it comes back if the picker is left.
    main_was_open: AtomicBool,
    /// The recording's id and folder, until it is saved.
    going: Mutex<Option<(String, PathBuf, String)>>,
}

impl Recording {
    pub fn going(&self) -> bool {
        self.current.lock().map(|c| c.is_some()).unwrap_or(false)
    }

    pub fn state(&self) -> State {
        self.state.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn set_state<R: Runtime>(app: &AppHandle<R>, s: State) {
    if let Ok(mut st) = app.state::<Recording>().state.lock() {
        *st = s.clone();
    }
    let _ = app.emit(EVENT_RECORD, &s);
}

fn state_of(name: &str) -> State {
    State { state: name.into(), at: now_ms(), ..Default::default() }
}

/// Where exported videos go: the chosen folder, else «Videos\LuxCast».
pub fn out_dir(s: &Settings) -> PathBuf {
    if std::env::var_os("LUXCAST_HOME").is_some_and(|v| !v.is_empty()) {
        return crate::paths::local_dir().join("exports");
    }
    if !s.out_dir.is_empty() {
        return PathBuf::from(&s.out_dir);
    }
    crate::win::Known::Videos.path().map(|v| v.join("LuxCast")).unwrap_or_else(|| crate::paths::local_dir().join("exports"))
}

/// «29.11 14.32» (no «:» in Windows names).
pub fn stamp() -> String {
    #[cfg(windows)]
    {
        // SAFETY: a plain call filling a SYSTEMTIME.
        let t = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
        format!("{:02}.{:02} {:02}.{:02}", t.wDay, t.wMonth, t.wHour, t.wMinute)
    }
    #[cfg(not(windows))]
    {
        now_ms().to_string()
    }
}

/// The record key (or the tray): the picker when nothing records; while recording, «Stop»; on an
/// open picker, it closes.
/// `--selftest flow`: the picker, the plaque and the editor are made, placed and used, but never shown.
pub static NEVER_SHOW: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn may_show() -> bool {
    !NEVER_SHOW.load(Ordering::SeqCst)
}

pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    let rec = app.state::<Recording>();
    let st = rec.state().state;
    match st.as_str() {
        "rec" | "paused" => stop(app),
        "pick" | "countdown" => cancel(app),
        "starting" | "saving" => {}
        _ => {
            let mode = app.state::<Store>().get().mode;
            pick(app, &mode);
        }
    }
}

// ---------------------------------------------------------------- the picker

/// Opens the picker over the monitor under the cursor.
pub fn pick<R: Runtime>(app: &AppHandle<R>, mode: &str) {
    let rec = app.state::<Recording>();
    if rec.going() || matches!(rec.state().state.as_str(), "starting" | "saving" | "countdown") {
        return;
    }
    #[cfg(windows)]
    let Some(m) = crate::monitors::monitor_under_cursor() else {
        return;
    };
    #[cfg(not(windows))]
    let m = Monitor { handle: 0, left: 0, top: 0, w: 1920, h: 1080, scale: 1.0 };
    let s = app.state::<Store>().get();
    let last = s.last_rect.and_then(|[x, y, w, h]| {
        let (rx, ry) = (x - m.left, y - m.top);
        (rx >= 0 && ry >= 0 && rx + w <= m.w && ry + h <= m.h && w >= 16 && h >= 16).then_some([rx, ry, w, h])
    });
    #[cfg(windows)]
    let windows = crate::monitors::windows_on(&m);
    #[cfg(not(windows))]
    let windows = Vec::new();
    let info = PickInfo {
        mode: if matches!(mode, "window" | "screen") { mode.into() } else { "area".into() },
        w: m.w,
        h: m.h,
        scale: m.scale,
        windows,
        last,
        system_audio: s.system_audio,
        mic: s.mic,
        countdown: s.countdown,
        lang: crate::i18n::current().code(),
        key_record: s.key_record.clone(),
    };
    if let Ok(mut i) = rec.info.lock() {
        *i = Some(info.clone());
    }
    if let Ok(mut mm) = rec.monitor.lock() {
        *mm = Some(m);
    }
    // the main window steps aside (it would be in the picture), and comes back if the picker is left
    let main_open = app.get_webview_window(crate::MAIN).is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
    rec.main_was_open.store(main_open, Ordering::SeqCst);
    if main_open && let Some(w) = app.get_webview_window(crate::MAIN) {
        let _ = w.hide();
    }
    set_state(app, state_of("pick"));
    let place = |win: &tauri::WebviewWindow<R>| {
        let _ = win.set_ignore_cursor_events(false);
        let _ = win.set_position(PhysicalPosition::new(m.left, m.top));
        let _ = win.set_size(PhysicalSize::new(m.w as u32, m.h as u32));
    };
    if let Some(win) = app.get_webview_window(PICK) {
        place(&win);
        set_capture_hidden(&win, false);
        let _ = win.emit_to(PICK, EVENT_PICK, &info);
        if may_show() {
            let _ = win.show();
            let _ = win.set_focus();
        }
        return;
    }
    let built = WebviewWindowBuilder::new(app, PICK, WebviewUrl::App("pick.html".into()))
        .title("LuxCast")
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .focused(true)
        .build();
    match built {
        Ok(win) => {
            place(&win);
            // transparent until the page draws its shade, so it can show at once
            if may_show() {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
        Err(err) => log::warn!("record: cannot open the picker: {err}"),
    }
}

/// The picker's first load: what to show.
pub fn pick_info<R: Runtime>(app: &AppHandle<R>) -> Option<PickInfo> {
    app.state::<Recording>().info.lock().ok().and_then(|i| i.clone())
}

/// Esc on the picker (or the key again): nothing records; the main window comes back if it was open.
pub fn cancel<R: Runtime>(app: &AppHandle<R>) {
    let rec = app.state::<Recording>();
    if rec.going() {
        return;
    }
    if let Some(w) = app.get_webview_window(PICK) {
        let _ = w.hide();
        set_capture_hidden(&w, false);
    }
    if let Ok(mut t) = rec.target.lock() {
        *t = None;
    }
    set_state(app, state_of("idle"));
    if rec.main_was_open.swap(false, Ordering::SeqCst) {
        crate::open_main(app);
    }
}

/// «Start» on the picker: the choice is remembered, then the 3-2-1 (the page counts and calls
/// [`go`]) or the recording at once.
#[allow(clippy::too_many_arguments)]
pub fn start<R: Runtime>(app: &AppHandle<R>, mode: &str, rect: Option<[i32; 4]>, hwnd: Option<isize>, system_audio: bool, mic: bool) -> Result<State, String> {
    let rec = app.state::<Recording>();
    let m = rec.monitor.lock().ok().and_then(|m| *m).ok_or("no monitor")?;
    let s = app.state::<Store>().get();
    let mode = match mode {
        "window" if hwnd.is_some() => "window",
        "screen" => "screen",
        _ if rect.is_some() => "area",
        _ => return Err(crate::i18n::t("Выбери, что записывать", "Choose what to record").into()),
    };
    let mut patch = serde_json::json!({ "mode": mode, "system_audio": system_audio, "mic": mic });
    let rect = rect.map(|[x, y, w, h]| {
        // even sizes inside the monitor
        let x = x.clamp(0, m.w - 16);
        let y = y.clamp(0, m.h - 16);
        [x, y, (w.min(m.w - x) / 2 * 2).max(16), (h.min(m.h - y) / 2 * 2).max(16)]
    });
    if mode == "area"
        && let Some([x, y, w, h]) = rect
    {
        patch["last_rect"] = serde_json::json!([m.left + x, m.top + y, w, h]);
    }
    crate::change(app, &patch)?;
    let target = Target { mode: mode.into(), monitor: m, rect, hwnd, system_audio, mic: mic.then(|| s.mic_device.clone()), camera: s.camera.then(|| s.camera_device.clone()) };
    if let Ok(mut t) = rec.target.lock() {
        *t = Some(target);
    }
    if s.countdown {
        let mut st = state_of("countdown");
        st.mode = mode.into();
        set_state(app, st.clone());
        Ok(st)
    } else {
        go(app)?;
        Ok(rec.state())
    }
}

/// After the 3-2-1: the recording starts (waits for the first frame, about half a second).
pub fn go<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let rec = app.state::<Recording>();
    let target = rec.target.lock().ok().and_then(|mut t| t.take()).ok_or("nothing chosen")?;
    let mut st = state_of("starting");
    st.mode = target.mode.clone();
    set_state(app, st);
    match begin(app, &target) {
        Ok(()) => {
            let mut st = state_of("rec");
            st.mode = target.mode.clone();
            set_state(app, st);
            Ok(())
        }
        Err(err) => {
            log::warn!("record: cannot start: {err}");
            let mut st = state_of("error");
            st.error = Some(err.clone());
            set_state(app, st);
            recording_windows(app, false);
            if let Some(w) = app.get_webview_window(PICK) {
                let _ = w.set_ignore_cursor_events(false);
                let _ = w.show();
            }
            Err(err)
        }
    }
}

#[cfg(not(windows))]
fn begin<R: Runtime>(_app: &AppHandle<R>, _t: &Target) -> Result<(), String> {
    Err("Windows only".into())
}

#[cfg(windows)]
fn begin<R: Runtime>(app: &AppHandle<R>, t: &Target) -> Result<(), String> {
    use crate::capture::{Recorder, Request, Status, video::Source};
    let s = app.state::<Store>().get();
    let id = crate::library::new_id();
    let dir = crate::paths::recordings_dir().join(&id);
    let m = t.monitor;
    let (source, origin) = match t.mode.as_str() {
        "window" => {
            let hwnd = t.hwnd.ok_or("no window")?;
            let r = crate::monitors::window_rect(hwnd).ok_or_else(|| crate::i18n::t("Окна уже нет", "The window is gone").to_owned())?;
            (Source::Window { hwnd }, (r.0, r.1))
        }
        "screen" => (Source::Monitor { monitor: m.handle, crop: None }, (m.left, m.top)),
        _ => {
            let [x, y, w, h] = t.rect.ok_or("no area")?;
            (Source::Monitor { monitor: m.handle, crop: Some([x as u32, y as u32, w as u32, h as u32]) }, (m.left + x, m.top + y))
        }
    };
    // from here until «Stop», the corners and the plaque are in no capture (not in the video)
    recording_windows(app, true);
    // the picker: the area's corners stay (click-through); for a window or a screen it goes
    if let Some(w) = app.get_webview_window(PICK) {
        if t.mode == "area" {
            let _ = w.set_ignore_cursor_events(true);
        } else {
            let _ = w.hide();
        }
    }
    let name = format!("{} {}", crate::i18n::t("Запись", "Recording"), stamp());
    let req =
        Request { id: id.clone(), name, dir: dir.clone(), kind: t.mode.clone(), source, origin, fps: s.fps, system_audio: t.system_audio, mic: t.mic.clone(), camera: t.camera.clone(), keys: s.keys };
    let handle = app.clone();
    let recorder = Recorder::start(req, move |status| {
        let mut st = handle.state::<Recording>().state();
        match status {
            Status::Warn(w) => {
                st.warn = Some(w);
                set_state(&handle, st);
            }
            Status::Broken(err) => {
                log::warn!("record: the picture stopped: {err}");
                let h = handle.clone();
                let line = format!("{err}: {}", crate::i18n::t("запись остановлена и сохранена", "the recording stopped and is saved"));
                std::thread::spawn(move || stop_with(&h, Some(line)));
            }
        }
    })?;
    if let Ok(mut c) = app.state::<Recording>().current.lock() {
        *c = Some(recorder);
    }
    if let Ok(mut g) = app.state::<Recording>().going.lock() {
        *g = Some((id, dir.clone(), t.mode.clone()));
    }
    app.state::<crate::hotkeys::Hotkeys>().set_recording(app, true, &s);
    crate::tray::set_recording(app, true);
    show_bar(app, &m);
    watch(app, dir);
    Ok(())
}

/// Every second while recording: at least 500 MB free (else stop and save).
fn watch<R: Runtime>(app: &AppHandle<R>, dir: PathBuf) {
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            if !app.state::<Recording>().going() {
                return;
            }
            if crate::win::free_bytes(&dir).is_some_and(|b| b < 500 * 1024 * 1024) {
                stop_with(&app, Some(crate::i18n::t("Мало места на диске: запись остановлена и сохранена", "Low disk space: the recording stopped and is saved").into()));
                return;
            }
        }
    });
}

/// The plaque: 420 × 60 at the top centre of the recorded monitor; never takes the focus; kept out of
/// the video.
fn show_bar<R: Runtime>(app: &AppHandle<R>, m: &Monitor) {
    let (w, h) = ((420.0 * m.scale).round() as u32, (60.0 * m.scale).round() as u32);
    let place = |win: &tauri::WebviewWindow<R>| {
        set_capture_hidden(win, true);
        let _ = win.set_size(PhysicalSize::new(w, h));
        let _ = win.set_position(PhysicalPosition::new(m.left + (m.w - w as i32) / 2, m.top));
        if may_show() {
            let _ = win.show();
        }
    };
    if let Some(win) = app.get_webview_window(BAR) {
        place(&win);
        return;
    }
    let built = WebviewWindowBuilder::new(app, BAR, WebviewUrl::App("bar.html".into()))
        .title("LuxCast")
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .focused(false)
        .visible(false)
        .build();
    match built {
        Ok(win) => place(&win),
        Err(err) => log::warn!("record: cannot open the plaque: {err}"),
    }
}

/// Keeps a window of ours out of every capture (`hidden`: WGC, DXGI and screenshots all honour it), or
/// lets it be captured again. Only while a recording goes are our windows hidden: the rest of the time
/// screenshots see them (the owner shows LuxCast to people that way).
pub fn set_capture_hidden<R: Runtime>(win: &tauri::WebviewWindow<R>, hidden: bool) {
    #[cfg(windows)]
    if let Ok(hwnd) = win.hwnd() {
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
        // SAFETY: our own live window.
        if let Err(err) = unsafe { SetWindowDisplayAffinity(hwnd, if hidden { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE }) } {
            log::debug!("record: cannot set {}'s capture: {err}", win.label());
        }
    }
    #[cfg(not(windows))]
    let _ = (win, hidden);
}

/// Whether a window of ours is kept out of capture now (for the checks).
pub fn capture_hidden<R: Runtime>(win: &tauri::WebviewWindow<R>) -> Option<bool> {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE};
        let hwnd = win.hwnd().ok()?;
        let mut a = 0u32;
        // SAFETY: a plain query on our own window into a local.
        unsafe { GetWindowDisplayAffinity(hwnd, &mut a) }.ok()?;
        Some(a == WDA_EXCLUDEFROMCAPTURE.0)
    }
    #[cfg(not(windows))]
    {
        let _ = win;
        None
    }
}

/// The windows seen while recording (the picker's corners, the plaque): out of every capture from
/// the recording's start to its end, back in after it.
pub fn recording_windows<R: Runtime>(app: &AppHandle<R>, hidden: bool) {
    for label in [PICK, BAR] {
        if let Some(w) = app.get_webview_window(label) {
            set_capture_hidden(&w, hidden);
        }
    }
}

// ---------------------------------------------------------------- while recording

pub fn pause<R: Runtime>(app: &AppHandle<R>, on: bool) {
    let rec = app.state::<Recording>();
    #[cfg(windows)]
    let elapsed = {
        let Ok(c) = rec.current.lock() else { return };
        let Some(r) = c.as_ref() else { return };
        if on {
            r.pause();
        } else {
            r.resume();
        }
        r.elapsed_ms()
    };
    #[cfg(not(windows))]
    let elapsed = 0;
    let mut st = rec.state();
    st.state = if on { "paused" } else { "rec" }.into();
    st.elapsed_ms = elapsed;
    st.at = now_ms();
    set_state(app, st);
}

/// The plaque's clock: the state with the time recorded so far.
pub fn state_now<R: Runtime>(app: &AppHandle<R>) -> State {
    let rec = app.state::<Recording>();
    let mut st = rec.state();
    #[cfg(windows)]
    if let Ok(c) = rec.current.lock()
        && let Some(r) = c.as_ref()
    {
        st.elapsed_ms = r.elapsed_ms();
        st.at = now_ms();
    }
    st
}

/// «Stop»: the files are closed off the calling thread; then the editor.
pub fn stop<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || stop_with(&app, None));
}

fn stop_with<R: Runtime>(app: &AppHandle<R>, warn: Option<String>) {
    let rec = app.state::<Recording>();
    #[cfg(windows)]
    let Some(recorder) = rec.current.lock().ok().and_then(|mut c| c.take()) else {
        return;
    };
    let going = rec.going.lock().ok().and_then(|mut g| g.take());
    let mut st = state_of("saving");
    st.warn = warn.clone();
    set_state(app, st);
    if let Some(w) = app.get_webview_window(PICK) {
        let _ = w.hide();
    }
    #[cfg(windows)]
    let result = recorder.stop();
    #[cfg(not(windows))]
    let result: Result<crate::capture::Meta, String> = Err("Windows only".into());
    if let Some(w) = app.get_webview_window(BAR) {
        let _ = w.hide();
    }
    recording_windows(app, false);
    // after a recording the picker and the plaque go for good (made anew next time): a hidden page
    // that took the mouse while the area was chosen must not keep it over the editor
    for label in [PICK, BAR] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
    crate::diag::windows(app, "after stop");
    let s = app.state::<Store>().get();
    app.state::<crate::hotkeys::Hotkeys>().set_recording(app, false, &s);
    crate::tray::set_recording(app, false);
    match result {
        Ok(meta) => {
            log::info!("record: saved {} ({} ms, {} frames, {} dropped)", meta.id, meta.duration_ms, meta.frames, meta.dropped);
            let mut st = state_of("idle");
            st.id = Some(meta.id.clone());
            st.warn = warn;
            set_state(app, st);
            let _ = app.emit(crate::EVENT_LIBRARY, ());
            crate::editor::open(app, &meta.id);
        }
        Err(err) => {
            log::warn!("record: not saved: {err}");
            if let Some((_, dir, _)) = going
                && !dir.join("meta.json").exists()
                && !dir.join("screen.mp4").exists()
            {
                let _ = std::fs::remove_dir_all(&dir);
            }
            let mut st = state_of("error");
            st.error = Some(err);
            set_state(app, st);
            crate::open_main(app);
        }
    }
}

/// LuxCast ends: a recording going is saved first.
pub fn on_exit<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(windows)]
    if let Some(rec) = app.state::<Recording>().current.lock().ok().and_then(|mut c| c.take()) {
        match rec.stop() {
            Ok(m) => log::info!("record: saved {} on exit", m.id),
            Err(err) => log::warn!("record: not saved on exit: {err}"),
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_picker_remembers_the_choice() {
        let _turn = crate::testing::serial();
        let dir = crate::testing::temp_dir("pick");
        let app = crate::testing::app(&dir);
        let h = app.handle();
        let rec = h.state::<Recording>();
        *rec.monitor.lock().unwrap() = Some(Monitor { handle: 0, left: 1920, top: 0, w: 2560, h: 1440, scale: 1.25 });
        // countdown on (the default): «Start» only remembers and counts
        assert!(start(h, "area", None, None, true, false).is_err(), "an area needs a rectangle");
        let st = start(h, "area", Some([2551, 10, 333, 201]), None, false, true).unwrap();
        assert_eq!((st.state.as_str(), st.mode.as_str()), ("countdown", "area"));
        let s = h.state::<Store>().get();
        assert_eq!(s.last_rect, Some([1920 + 2544, 10, 16, 200]), "inside the monitor, even sizes, on the virtual desktop");
        assert!(!s.system_audio && s.mic);
        let t = rec.target.lock().unwrap().clone().unwrap();
        assert_eq!((t.rect, t.mic.as_deref()), (Some([2544, 10, 16, 200]), Some("")));
        // the key on a counting picker: it closes, nothing records
        toggle(h);
        assert_eq!(rec.state().state, "idle");
        assert!(rec.target.lock().unwrap().is_none());
        assert!(start(h, "window", None, None, true, false).is_err(), "a window needs its handle");
        let st = start(h, "window", None, Some(42), true, false).unwrap();
        assert_eq!(st.mode, "window");
        assert_eq!(h.state::<Store>().get().mode, "window");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_have_no_colon() {
        assert!(!stamp().contains(':'));
        let s = Settings { out_dir: "D:\\Clips".into(), ..Settings::default() };
        assert_eq!(out_dir(&s), PathBuf::from("D:\\Clips"));
        assert!(out_dir(&Settings::default()).ends_with("LuxCast") || out_dir(&Settings::default()).ends_with("exports"));
    }
}
