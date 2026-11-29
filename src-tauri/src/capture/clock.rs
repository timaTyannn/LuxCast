//! One clock for the picture, the sound and the cursor: the performance counter (QPC). Every piece
//! stamps what it takes with QPC, and [`RecClock`] turns that into recording time: microseconds since
//! the first frame, with the pauses left out.

use std::sync::Mutex;

/// The performance counter now, in its own ticks.
pub fn qpc() -> i64 {
    #[cfg(windows)]
    {
        let mut t = 0i64;
        // SAFETY: a plain query into a local.
        let _ = unsafe { windows::Win32::System::Performance::QueryPerformanceCounter(&mut t) };
        t
    }
    #[cfg(not(windows))]
    {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as i64 / 100).unwrap_or(0)
    }
}

/// Ticks per second of [`qpc`].
pub fn qpc_freq() -> i64 {
    #[cfg(windows)]
    {
        static FREQ: std::sync::OnceLock<i64> = std::sync::OnceLock::new();
        *FREQ.get_or_init(|| {
            let mut f = 0i64;
            // SAFETY: a plain query into a local.
            let _ = unsafe { windows::Win32::System::Performance::QueryPerformanceFrequency(&mut f) };
            f.max(1)
        })
    }
    #[cfg(not(windows))]
    {
        10_000_000
    }
}

/// QPC ticks → µs (no overflow for decades of uptime).
pub fn qpc_to_us(ticks: i64) -> i64 {
    let f = qpc_freq();
    (ticks / f) * 1_000_000 + (ticks % f) * 1_000_000 / f
}

/// µs → QPC ticks.
#[cfg(test)]
pub fn us_to_qpc(us: i64) -> i64 {
    let f = qpc_freq();
    (us / 1_000_000) * f + (us % 1_000_000) * f / 1_000_000
}

/// Windows' 100 ns audio and capture stamps (they are QPC-based) → QPC ticks.
pub fn hns_to_qpc(hns: i64) -> i64 {
    let f = qpc_freq();
    (hns / 10_000_000) * f + (hns % 10_000_000) * f / 10_000_000
}

#[derive(Debug, Default)]
struct State {
    /// QPC of recording time 0 (the first frame); None before it.
    start: Option<i64>,
    /// QPC when the pause began; None while recording.
    paused_at: Option<i64>,
    /// Paused ticks before now.
    paused_total: i64,
    /// Pauses that ended: (QPC begin, QPC end), to place late stamps.
    pauses: Vec<(i64, i64)>,
}

/// Recording time from QPC stamps, pauses left out.
#[derive(Debug, Default)]
pub struct RecClock {
    s: Mutex<State>,
}

impl RecClock {
    /// Recording time 0 is `at` (the first frame's QPC); only the first call counts.
    pub fn start(&self, at: i64) {
        if let Ok(mut s) = self.s.lock()
            && s.start.is_none()
        {
            s.start = Some(at);
        }
    }

    pub fn started(&self) -> bool {
        self.s.lock().map(|s| s.start.is_some()).unwrap_or(false)
    }

    pub fn pause(&self, at: i64) {
        if let Ok(mut s) = self.s.lock()
            && s.paused_at.is_none()
        {
            s.paused_at = Some(at);
        }
    }

    pub fn resume(&self, at: i64) {
        if let Ok(mut s) = self.s.lock()
            && let Some(p) = s.paused_at.take()
        {
            let at = at.max(p);
            s.paused_total += at - p;
            s.pauses.push((p, at));
        }
    }

    pub fn is_paused(&self) -> bool {
        self.s.lock().map(|s| s.paused_at.is_some()).unwrap_or(false)
    }

    /// Recording time (µs) of the QPC stamp `at`; None before the start or inside a pause.
    pub fn rec_us(&self, at: i64) -> Option<i64> {
        let s = self.s.lock().ok()?;
        let start = s.start?;
        if at < start {
            return None;
        }
        if let Some(p) = s.paused_at
            && at >= p
        {
            return None;
        }
        // the pauses that ended before `at` count; a stamp inside an ended pause is dropped
        let mut gone = 0i64;
        for &(b, e) in &s.pauses {
            if at >= e {
                gone += e - b;
            } else if at >= b {
                return None;
            }
        }
        Some(qpc_to_us(at - start - gone))
    }

    /// Recording time now (µs): where a pause stopped it, or now.
    pub fn now_us(&self) -> i64 {
        let Ok(s) = self.s.lock() else { return 0 };
        let Some(start) = s.start else { return 0 };
        let end = s.paused_at.unwrap_or_else(qpc);
        qpc_to_us((end - start - s.paused_total).max(0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversions_round_trip() {
        let f = qpc_freq();
        assert!(f > 0);
        assert_eq!(qpc_to_us(f), 1_000_000);
        assert_eq!(us_to_qpc(1_000_000), f);
        assert!((qpc_to_us(us_to_qpc(1_234_567)) - 1_234_567).abs() <= 1);
        assert_eq!(hns_to_qpc(10_000_000), f);
        let a = qpc();
        let b = qpc();
        assert!(b >= a);
    }

    #[test]
    fn pauses_are_left_out() {
        let f = qpc_freq();
        let c = RecClock::default();
        assert_eq!(c.rec_us(100), None, "nothing before the start");
        c.start(10 * f);
        c.start(20 * f); // only the first call counts
        assert_eq!(c.rec_us(10 * f), Some(0));
        assert_eq!(c.rec_us(11 * f), Some(1_000_000));
        c.pause(12 * f);
        assert!(c.is_paused());
        assert_eq!(c.rec_us(13 * f), None, "inside the pause");
        assert_eq!(c.now_us(), 2_000_000, "the clock stands still while paused");
        c.resume(15 * f);
        assert!(!c.is_paused());
        assert_eq!(c.rec_us(16 * f), Some(3_000_000), "three seconds of pause are gone");
        assert_eq!(c.rec_us(13 * f), None, "a late stamp from inside the pause is still dropped");
        assert_eq!(c.rec_us(11 * f), Some(1_000_000), "a late stamp from before the pause keeps its time");
        c.resume(17 * f); // not paused: nothing happens
        assert_eq!(c.rec_us(18 * f), Some(5_000_000));
    }
}
