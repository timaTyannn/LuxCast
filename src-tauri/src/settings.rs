//! The settings: `%APPDATA%\LuxCast\settings.json`, written by the window. A missing or broken file
//! means the defaults; a broken one is kept aside as `settings.broken.json` so nothing the person wrote
//! by hand is lost.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri_plugin_global_shortcut::Shortcut;

/// Starts a recording from anywhere (the picker), and stops the one going.
pub const DEFAULT_KEY_RECORD: &str = "Ctrl+Alt+R";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// `auto` (Windows' language) | `ru` | `en`.
    pub lang: String,
    /// Start with Windows (the `Run` key), quietly into the tray.
    pub autostart: bool,
    /// The global key that starts (the picker) and stops a recording, as «Ctrl+Alt+R»; empty = none.
    pub key_record: String,
    /// The global key that opens the window; empty = none (the tray opens it).
    pub key_open: String,
    /// What the picker starts with: `area` | `window` | `screen`.
    pub mode: String,
    /// What the PC plays, into the recording.
    pub system_audio: bool,
    /// The microphone, into the recording.
    pub mic: bool,
    /// Which microphone (a Windows endpoint id); empty = the default one.
    pub mic_device: String,
    /// The camera (webcam), into the recording beside the screen.
    pub camera: bool,
    /// Which camera (a device id); empty = the first one.
    pub camera_device: String,
    /// Shortcuts and special keys logged while recording, for «keys on screen» (never plain typing).
    pub keys: bool,
    /// Looks saved in the editor under a name (at most 20).
    pub presets: Vec<Preset>,
    /// Speech to text for the subtitles: `local` (whisper.cpp here), `openai`, `groq` or `custom`.
    pub stt_mode: String,
    /// The local model: `base` or `small`.
    pub stt_model: String,
    /// `auto`, `ru` or `en`.
    pub stt_lang: String,
    /// `custom`: the service's address (…/v1) and model.
    pub stt_base_url: String,
    pub stt_api_model: String,
    /// A quiet look for a newer release on GitHub when the window opens (update.rs).
    pub update_auto: bool,
    /// Frames per second: 30 | 60.
    pub fps: u32,
    /// The 3-2-1 before the recording starts.
    pub countdown: bool,
    /// The last area (physical px on the virtual desktop: x, y, w, h): the picker offers it again.
    pub last_rect: Option<[i32; 4]>,
    /// Where exported videos go; empty = «Videos\LuxCast».
    pub out_dir: String,
    /// The editor's last look (background, frame, cursor, zoom): new recordings start with it.
    pub style: Value,
    /// Where the keys work: `all` | `except` (not in `apps`) | `only` (in `apps`).
    pub apps_mode: String,
    /// Programs by exe name, lower-case («photoshop.exe»).
    pub apps: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            lang: "auto".into(),
            autostart: false,
            key_record: DEFAULT_KEY_RECORD.into(),
            key_open: String::new(),
            mode: "area".into(),
            system_audio: true,
            mic: false,
            mic_device: String::new(),
            camera: false,
            camera_device: String::new(),
            keys: true,
            presets: Vec::new(),
            stt_mode: "local".into(),
            stt_model: "base".into(),
            stt_lang: "auto".into(),
            stt_base_url: String::new(),
            stt_api_model: String::new(),
            update_auto: true,
            fps: 60,
            countdown: true,
            last_rect: None,
            out_dir: String::new(),
            style: Value::Object(Default::default()),
            apps_mode: "all".into(),
            apps: Vec::new(),
        }
    }
}

/// How many programs the list keeps.
pub const MAX_APPS: usize = 64;

/// «ctrl + alt + m» → «Ctrl+Alt+M»; `None` if the global-shortcut parser does not take it.
pub fn normalize_key(raw: &str) -> Option<String> {
    let parts: Vec<String> = raw.split('+').map(str::trim).filter(|p| !p.is_empty()).map(word).collect();
    if parts.is_empty() {
        return None;
    }
    let label = parts.join("+");
    label.parse::<Shortcut>().ok().map(|_| label)
}

/// A key's word in the usual spelling: modifiers and named keys capitalised, letters upper-case.
fn word(p: &str) -> String {
    match p.to_ascii_lowercase().as_str() {
        "ctrl" | "control" => "Ctrl".into(),
        "alt" | "option" => "Alt".into(),
        "shift" => "Shift".into(),
        "super" | "win" | "meta" | "cmd" | "command" => "Super".into(),
        "printscreen" | "prtsc" | "print" => "PrintScreen".into(),
        _ if p.chars().count() == 1 => p.to_uppercase(),
        _ => {
            let mut c = p.chars();
            c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
        }
    }
}

/// A look saved under a name (the editor's «Presets»).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Preset {
    pub name: String,
    pub style: Value,
}

/// Keeps every value inside what the app understands.
pub fn sanitize(mut s: Settings) -> Settings {
    if !matches!(s.lang.as_str(), "auto" | "ru" | "en") {
        s.lang = "auto".into();
    }
    if !matches!(s.mode.as_str(), "area" | "window" | "screen") {
        s.mode = "area".into();
    }
    if !matches!(s.fps, 30 | 60 | 120) {
        s.fps = 60;
    }
    s.out_dir = s.out_dir.trim().to_owned();
    s.mic_device = s.mic_device.trim().to_owned();
    s.camera_device = s.camera_device.trim().to_owned();
    s.key_record = normalize_key(&s.key_record).unwrap_or_default();
    s.key_open = normalize_key(&s.key_open).unwrap_or_default();
    if !s.key_open.is_empty() && s.key_open == s.key_record {
        s.key_open.clear();
    }
    if let Some([_, _, w, h]) = s.last_rect
        && (w < 16 || h < 16)
    {
        s.last_rect = None;
    }
    // the style: an object of simple values, at most 40 of them
    let simple = |v: &Value| !v.is_object() && !v.is_array();
    let style_ok = |st: &Value| st.as_object().is_some_and(|o| o.len() <= 40 && o.values().all(simple));
    if !style_ok(&s.style) {
        s.style = Value::Object(Default::default());
    }
    // the presets: named looks of the same kind, named once each, 20 at most
    let mut seen = std::collections::HashSet::new();
    s.presets.retain_mut(|p| {
        p.name = p.name.trim().chars().take(40).collect();
        !p.name.is_empty() && style_ok(&p.style) && seen.insert(p.name.to_lowercase())
    });
    s.presets.truncate(20);
    if !matches!(s.stt_mode.as_str(), "local" | "openai" | "groq" | "custom") {
        s.stt_mode = "local".into();
    }
    if !crate::stt::MODELS.iter().any(|(m, _)| *m == s.stt_model) {
        s.stt_model = "base".into();
    }
    if !matches!(s.stt_lang.as_str(), "auto" | "ru" | "en") {
        s.stt_lang = "auto".into();
    }
    s.stt_base_url = s.stt_base_url.trim().chars().take(300).collect();
    s.stt_api_model = s.stt_api_model.trim().chars().take(100).collect();
    if !matches!(s.apps_mode.as_str(), "all" | "except" | "only") {
        s.apps_mode = "all".into();
    }
    let mut apps: Vec<String> = Vec::new();
    for a in s.apps.iter().map(|a| crate::apps::exe_name(a)) {
        if !a.is_empty() && !apps.contains(&a) && apps.len() < MAX_APPS {
            apps.push(a);
        }
    }
    s.apps = apps;
    s
}

/// Reads the settings from text; never fails (broken = defaults).
pub fn parse(text: &str) -> Option<Settings> {
    serde_json::from_str::<Settings>(text.trim_start_matches('\u{feff}')).ok().map(sanitize)
}

/// Lays `patch` (an object of the fields to change; `style` may be partial) over `current`.
pub fn merge(current: &Settings, patch: &Value) -> Result<Settings, String> {
    let Value::Object(patch) = patch else {
        return Err("settings patch must be an object".into());
    };
    let mut whole = serde_json::to_value(current).map_err(|e| e.to_string())?;
    for (k, v) in patch {
        if k == "style"
            && let (Some(Value::Object(dst)), Value::Object(src)) = (whole.get_mut("style"), v)
        {
            for (key, val) in src {
                dst.insert(key.clone(), val.clone());
            }
            continue;
        }
        whole[k] = v.clone();
    }
    serde_json::from_value::<Settings>(whole).map(sanitize).map_err(|e| e.to_string())
}

/// The settings in memory and their file.
pub struct Store {
    path: PathBuf,
    inner: Mutex<Settings>,
    /// There was no file yet: the first start.
    pub first_run: bool,
    /// What happened to a broken file, for the log once it is up.
    pub note: Option<String>,
}

impl Store {
    pub fn load(path: PathBuf) -> Store {
        let mut note = None;
        let (settings, first_run) = match std::fs::read_to_string(&path) {
            Ok(text) => match parse(&text) {
                Some(s) => (s, false),
                None => {
                    let aside = path.with_file_name("settings.broken.json");
                    let _ = std::fs::rename(&path, &aside);
                    note = Some(format!("settings file was broken, kept as {}; using the defaults", aside.display()));
                    (Settings::default(), false)
                }
            },
            Err(_) => (Settings::default(), true),
        };
        Store { path, inner: Mutex::new(settings), first_run, note }
    }

    pub fn get(&self) -> Settings {
        self.inner.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Keeps `new` in memory and writes it (temp file, then rename).
    pub fn put(&self, new: Settings) -> Result<(), String> {
        if let Ok(mut s) = self.inner.lock() {
            *s = new.clone();
        }
        save(&self.path, &new)
    }
}

pub fn save(path: &Path, s: &Settings) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_when_empty_or_partial() {
        assert_eq!(parse("{}").unwrap(), Settings::default());
        let s = parse(r#"{"fps": 30, "mic": true}"#).unwrap();
        assert_eq!((s.fps, s.mic, s.system_audio), (30, true, true));
        assert_eq!(s.key_record, DEFAULT_KEY_RECORD);
        assert_eq!(s.key_open, "");
        assert!(parse("not json").is_none());
        assert!(parse("\u{feff}{}").is_some(), "a BOM is fine");
    }

    #[test]
    fn programs() {
        let s = parse(r#"{"apps_mode": "only", "apps": ["C:\\Adobe\\Photoshop.exe", "photoshop.exe", " ", "CS2.EXE"]}"#).unwrap();
        assert_eq!(s.apps_mode, "only");
        assert_eq!(s.apps, vec!["photoshop.exe", "cs2.exe"], "names only, lower-case, no doubles or blanks");
        assert_eq!(parse(r#"{"apps_mode": "sometimes"}"#).unwrap().apps_mode, "all");
        let many: Vec<String> = (0..100).map(|i| format!("p{i}.exe")).collect();
        assert_eq!(parse(&serde_json::json!({ "apps": many }).to_string()).unwrap().apps.len(), MAX_APPS);
    }

    #[test]
    fn bad_values_fall_back() {
        let s = parse(r#"{"lang": "de", "mode": "zone", "fps": 144, "key_record": "Ctrl+Alt+Nope", "key_open": " ctrl + alt + l ", "last_rect": [0, 0, 4, 4], "style": {"a": {"b": 1}}}"#).unwrap();
        assert_eq!((s.lang.as_str(), s.mode.as_str(), s.fps), ("auto", "area", 60));
        assert_eq!((s.key_record.as_str(), s.key_open.as_str()), ("", "Ctrl+Alt+L"));
        assert_eq!(s.last_rect, None, "too small to offer");
        assert_eq!(s.style, Value::Object(Default::default()), "only simple values");
        let same = parse(r#"{"key_record": "Ctrl+Alt+R", "key_open": "ctrl+alt+r"}"#).unwrap();
        assert_eq!(same.key_open, "", "one combination, one job");
    }

    #[test]
    fn keys_are_normalised() {
        assert_eq!(normalize_key(" control + alt + m ").as_deref(), Some("Ctrl+Alt+M"));
        assert_eq!(normalize_key("Ctrl+Shift+F5").as_deref(), Some("Ctrl+Shift+F5"));
        assert_eq!(normalize_key("Ctrl+Alt+Nope"), None);
        assert_eq!(normalize_key(""), None);
    }

    #[test]
    fn patches_merge() {
        let base = Settings::default();
        let s = merge(&base, &serde_json::json!({"mic": true, "style": {"radius": 12}})).unwrap();
        let s = merge(&s, &serde_json::json!({"style": {"padding": 0.08}})).unwrap();
        assert!(s.mic);
        assert_eq!(s.style, serde_json::json!({"radius": 12, "padding": 0.08}), "the style is laid over, key by key");
        assert!(merge(&base, &serde_json::json!([1])).is_err());
        assert!(merge(&base, &serde_json::json!({"mic": "yes"})).is_err());
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = std::env::temp_dir().join(format!("luxcast-settings-{}", std::process::id()));
        let path = dir.join("settings.json");
        let _ = std::fs::remove_dir_all(&dir);
        let store = Store::load(path.clone());
        assert!(store.first_run);
        let mut s = store.get();
        s.last_rect = Some([10, 20, 640, 360]);
        store.put(s.clone()).unwrap();
        let again = Store::load(path.clone());
        assert!(!again.first_run);
        assert_eq!(again.get(), s);
        std::fs::write(&path, "{broken").unwrap();
        let broken = Store::load(path);
        assert_eq!(broken.get(), Settings::default());
        assert!(dir.join("settings.broken.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn presets_are_named_once_and_kept_simple() {
        let s = parse(r#"{"presets": [{"name": " Мой ", "style": {"radius": 4}}, {"name": "мой", "style": {}}, {"name": "", "style": {}}, {"name": "x", "style": {"a": [1]}}]}"#).unwrap();
        assert_eq!(s.presets.len(), 1);
        assert_eq!(s.presets[0].name, "Мой");
    }
}
