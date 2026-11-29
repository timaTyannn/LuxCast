//! The editor's «Voice»: narration recorded from the microphone (the one chosen in the settings) while
//! the video plays, into `voice-<n>.wav` beside the recording. One at a time; the editor places it.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use serde::Serialize;

struct Going {
    stop: Arc<AtomicBool>,
    handle: JoinHandle<Result<u64, String>>,
    path: PathBuf,
    file: String,
}

static GOING: Mutex<Option<Going>> = Mutex::new(None);

/// A narration clip recorded: its file and length.
#[derive(Clone, Debug, Serialize)]
pub struct Clip {
    pub file: String,
    pub dur_ms: u64,
}

/// Starts recording the microphone `mic` (empty: Windows' default) into the recording folder `dir`.
pub fn start(dir: PathBuf, mic: String) -> Result<String, String> {
    let mut g = GOING.lock().map_err(|e| e.to_string())?;
    if g.is_some() {
        return Err(crate::i18n::t("Голос уже записывается", "A voice is being recorded already").into());
    }
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let file = format!("voice-{stamp}.wav");
    let path = dir.join(&file);
    let stop = Arc::new(AtomicBool::new(false));
    let (s2, p2) = (Arc::clone(&stop), path.clone());
    let handle = std::thread::Builder::new()
        .name("luxcast-voice".into())
        .spawn(move || {
            #[cfg(windows)]
            {
                let clock = crate::capture::clock::RecClock::default();
                clock.start(crate::capture::clock::qpc());
                crate::capture::audio::capture(&p2, false, &mic, &clock, &s2)
            }
            #[cfg(not(windows))]
            {
                let _ = (p2, s2, mic);
                Err("Windows only".to_owned())
            }
        })
        .map_err(|e| e.to_string())?;
    *g = Some(Going { stop, handle, path, file: file.clone() });
    Ok(file)
}

/// Stops the narration: its clip, or an error when nothing was heard (the file goes then).
pub fn stop() -> Result<Clip, String> {
    let going = GOING.lock().map_err(|e| e.to_string())?.take().ok_or("no voice recording")?;
    going.stop.store(true, Ordering::SeqCst);
    let frames = going.handle.join().map_err(|_| "the voice thread failed".to_owned())??;
    if frames == 0 {
        let _ = std::fs::remove_file(&going.path);
        return Err(crate::i18n::t("Микрофон ничего не записал", "The microphone recorded nothing").into());
    }
    Ok(Clip { file: going.file, dur_ms: frames * 1000 / u64::from(crate::capture::audio::RATE) })
}

#[cfg(test)]
mod tests {
    #[test]
    fn stop_without_start_says_so() {
        assert!(super::stop().is_err());
    }
}
