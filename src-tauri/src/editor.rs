//! The editor's window (`editor.html`, label [`LABEL`]): one recording at a time. The page reads the
//! recording's files through `luxcast://` and keeps its project in `project.json` beside them.

use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

use crate::capture::Meta;
use crate::settings::Store;

pub const LABEL: &str = "editor";
const EVENT_OPEN: &str = "luxcast://editor";

/// The recording the editor shows.
static CURRENT: Mutex<Option<String>> = Mutex::new(None);

pub fn current() -> Option<String> {
    CURRENT.lock().ok().and_then(|c| c.clone())
}

/// Opens the editor on a recording (after «Stop», or from the window's list).
pub fn open<R: Runtime>(app: &AppHandle<R>, id: &str) {
    let hidden = crate::record::NEVER_SHOW.load(std::sync::atomic::Ordering::SeqCst);
    open_page(app, id, if hidden { "editor.html?hidden=1&probe=1" } else { "editor.html" });
}

/// [`open`] with the page to load (the selftest's keeps the window hidden).
pub fn open_page<R: Runtime>(app: &AppHandle<R>, id: &str, page: &'static str) {
    if let Ok(mut c) = CURRENT.lock() {
        *c = Some(id.to_owned());
    }
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.emit_to(LABEL, EVENT_OPEN, id);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        crate::diag::after_editor_opens(app);
        return;
    }
    let app2 = app.clone();
    // a window is built off the command threads (Windows deadlocks building it from a sync one)
    let _ = app.run_on_main_thread(move || {
        let built = WebviewWindowBuilder::new(&app2, LABEL, WebviewUrl::App(page.into()))
            .title("LuxCast")
            .decorations(false)
            .shadow(true)
            .inner_size(1440.0, 880.0)
            .min_inner_size(1180.0, 720.0)
            .center()
            .visible(false)
            .build();
        match built {
            // seen by screenshots, as any window (only the corners and the plaque hide, while recording)
            Ok(win) => {
                crate::square_corners(&win);
                crate::diag::after_editor_opens(&app2);
            }
            Err(err) => log::warn!("editor: cannot open: {err}"),
        }
    });
}

/// What the editor needs to open a recording.
#[derive(Serialize)]
pub struct Info {
    pub id: String,
    pub meta: Meta,
    /// project.json, when the recording was edited before.
    pub project: Option<Value>,
    /// The last look chosen (the settings' `style`): a new project starts with it.
    pub style: Value,
    pub lang: &'static str,
    /// The export folder the way Explorer names it, and in full.
    pub out_label: String,
    pub out_path: String,
    pub backgrounds: Vec<String>,
    pub presets: Vec<crate::settings::Preset>,
}

pub fn info<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Info, String> {
    let root = crate::paths::recordings_dir();
    let meta = crate::library::meta(&root, id)?;
    let dir = crate::library::dir_of(&root, id).ok_or("no folder")?;
    let project = std::fs::read_to_string(dir.join("project.json")).ok().and_then(|t| serde_json::from_str(&t).ok());
    let s = app.state::<Store>().get();
    let out = crate::record::out_dir(&s);
    Ok(Info {
        id: id.to_owned(),
        meta,
        project,
        style: s.style,
        lang: crate::i18n::current().code(),
        out_label: crate::win::human_path(&out, &crate::win::known_folders()),
        out_path: out.to_string_lossy().into_owned(),
        backgrounds: crate::backgrounds::list(&crate::paths::backgrounds_dir()),
        presets: s.presets.clone(),
    })
}

/// Saves the project (at most 2 MB of JSON); its name goes into meta.json too.
pub fn save(id: &str, project: &Value) -> Result<bool, String> {
    let root = crate::paths::recordings_dir();
    let dir = crate::library::dir_of(&root, id).filter(|d| d.is_dir()).ok_or_else(|| crate::i18n::t("Записи уже нет", "The recording is gone").to_owned())?;
    let text = serde_json::to_string(project).map_err(|e| e.to_string())?;
    if text.len() > 2_000_000 {
        return Err(crate::i18n::t("Проект слишком большой", "The project is too big").into());
    }
    crate::library::write_atomic(&dir.join("project.json"), &text)?;
    let mut renamed = false;
    if let Some(name) = project.get("name").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty())
        && crate::library::meta(&root, id).is_ok_and(|m| m.name != name)
    {
        crate::library::rename(&root, id, name)?;
        renamed = true;
    }
    Ok(renamed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projects_are_saved_beside_the_recording() {
        let _turn = crate::testing::serial();
        // a recording in the real recordings folder would touch the person's data: only refusals here
        assert!(save("..", &serde_json::json!({})).is_err());
        assert!(save("99999999999999999999", &serde_json::json!({})).is_err(), "no such folder");
        let big = serde_json::json!({ "x": "a".repeat(2_100_000) });
        assert!(save("1", &big).is_err());
    }
}
