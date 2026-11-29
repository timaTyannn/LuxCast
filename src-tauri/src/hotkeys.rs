//! The global keys: one starts a recording (the picker) and stops the one going (Ctrl+Alt+R by
//! default), the other opens the window (none by default). A key another program already holds is
//! reported to the window («taken by another program»).

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::settings::Settings;

/// What a key does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Action {
    Record,
    Open,
}

impl Action {
    pub const ALL: [Action; 2] = [Action::Record, Action::Open];

    pub fn key(self, s: &Settings) -> &str {
        match self {
            Action::Record => &s.key_record,
            Action::Open => &s.key_open,
        }
    }
}

#[derive(Default)]
pub struct Hotkeys {
    registered: Mutex<HashMap<Action, Shortcut>>,
    /// None = no key set; Some(false) = taken by another program.
    status: Mutex<HashMap<Action, Option<bool>>>,
    /// The window is listening for a new combination: the keys may not fire meanwhile.
    paused: AtomicBool,
    /// The program in front is one the keys must not work in (apps.rs): let go, so it gets the keystroke.
    held_back: AtomicBool,
    /// A recording is going: its key stays, so it can always be stopped.
    recording: AtomicBool,
}

impl Hotkeys {
    pub fn status(&self, action: Action) -> Option<bool> {
        self.status.lock().ok().and_then(|s| s.get(&action).copied().flatten())
    }

    /// Registers every key of `s` (ours are let go first).
    pub fn apply<R: Runtime>(&self, app: &AppHandle<R>, s: &Settings) {
        let Ok(mut registered) = self.registered.lock() else {
            return;
        };
        for (_, shortcut) in registered.drain() {
            if let Err(err) = app.global_shortcut().unregister(shortcut) {
                log::debug!("cannot unregister a key: {err}");
            }
        }
        let paused = self.paused.load(Ordering::SeqCst);
        let held = self.held_back.load(Ordering::SeqCst);
        let recording = self.recording.load(Ordering::SeqCst);
        let mut status = HashMap::new();
        for action in Action::ALL {
            let key = action.key(s);
            let off = paused || (held && !(recording && action == Action::Record));
            let st = if key.is_empty() {
                None
            } else if let Ok(shortcut) = key.parse::<Shortcut>() {
                if off {
                    // let go for now; the last answer stands
                    self.status(action)
                } else {
                    let result = app.global_shortcut().on_shortcut(shortcut, move |app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            crate::on_key(app, action);
                        }
                    });
                    match result {
                        Ok(()) => {
                            log::info!("key {key} registered ({action:?})");
                            registered.insert(action, shortcut);
                            Some(true)
                        }
                        Err(err) => {
                            log::warn!("cannot register {key}: {err} (taken by another program?)");
                            Some(false)
                        }
                    }
                }
            } else {
                Some(false)
            };
            status.insert(action, st);
        }
        if let Ok(mut s) = self.status.lock() {
            *s = status;
        }
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    /// While the window records a combination, the keys are off (else pressing one would just start
    /// a recording instead of being recorded).
    pub fn pause<R: Runtime>(&self, app: &AppHandle<R>, paused: bool, s: &Settings) {
        self.paused.store(paused, Ordering::SeqCst);
        self.apply(app, s);
    }

    /// A program the keys must not work in came to the front (or left): the keys are let go meanwhile.
    pub fn hold_back<R: Runtime>(&self, app: &AppHandle<R>, held: bool, s: &Settings) {
        if self.held_back.swap(held, Ordering::SeqCst) != held {
            self.apply(app, s);
        }
    }

    /// A recording started or ended: while it goes, its key works everywhere.
    pub fn set_recording<R: Runtime>(&self, app: &AppHandle<R>, on: bool, s: &Settings) {
        if self.recording.swap(on, Ordering::SeqCst) != on && self.held_back.load(Ordering::SeqCst) {
            self.apply(app, s);
        }
    }
}
