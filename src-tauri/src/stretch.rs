//! The sound of a sped-up or slowed-down piece, its pitch kept (a voice stays a voice): WSOLA, the
//! waveform-similarity overlap-add. 40 ms windows are laid every 20 ms of the output; each is taken
//! from the input near where the speed puts it, at the place (±10 ms) where it best continues the
//! window before, so the waves join without clicks or a metallic ring.

use std::f32::consts::PI;

/// 40 ms at 48 kHz.
const WIN: usize = 1920;
const HOP: usize = WIN / 2;
/// How far from its place a window may be taken (10 ms).
const TOL: usize = 480;

/// `x` (interleaved stereo) played at `rate` (2 = twice as fast): about `len / rate` samples, same pitch.
pub fn stretch(x: &[f32], rate: f64) -> Vec<f32> {
    let n = x.len() / 2;
    let out_n = ((n as f64) / rate).round() as usize;
    if n == 0 || (rate - 1.0).abs() < 1e-9 {
        return x.to_vec();
    }
    if n < WIN * 2 {
        return resample(x, out_n);
    }
    let win: Vec<f32> = (0..WIN).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f32 / WIN as f32).cos()).collect();
    let mono: Vec<f32> = x.as_chunks::<2>().0.iter().map(|c| (c[0] + c[1]) * 0.5).collect();
    let mut out = vec![0f32; (out_n + WIN) * 2];
    let mut norm = vec![0f32; out_n + WIN];
    let last = n - WIN;
    let mut prev = 0usize;
    let mut k = 0usize;
    while k * HOP < out_n {
        let o = k * HOP;
        let nominal = ((k as f64) * HOP as f64 * rate).round() as usize;
        let pos = if k == 0 { 0 } else { best_match(&mono, prev + HOP, nominal.min(last), last) };
        for i in 0..WIN {
            let w = win[i];
            out[(o + i) * 2] += x[(pos + i) * 2] * w;
            out[(o + i) * 2 + 1] += x[(pos + i) * 2 + 1] * w;
            norm[o + i] += w;
        }
        prev = pos;
        k += 1;
    }
    for (i, s) in norm.iter().enumerate().take(out_n) {
        let d = if *s > 1e-3 { *s } else { 1.0 };
        out[i * 2] /= d;
        out[i * 2 + 1] /= d;
    }
    out.truncate(out_n * 2);
    out
}

/// Where near `nominal` (within [`TOL`], at most `last`) the input best continues the input at
/// `target`: the largest cross-correlation, searched every 4th place on every 4th sample, then refined.
fn best_match(mono: &[f32], target: usize, nominal: usize, last: usize) -> usize {
    let len = HOP;
    if target + len > mono.len() {
        return nominal;
    }
    let lo = nominal.saturating_sub(TOL);
    let hi = (nominal + TOL).min(last);
    if hi <= lo {
        return nominal.min(last);
    }
    let score = |c: usize, step: usize| -> f32 { (0..len).step_by(step).map(|i| mono[target + i] * mono[c + i]).sum() };
    let mut best = lo;
    let mut top = f32::MIN;
    for c in (lo..=hi).step_by(4) {
        let s = score(c, 4);
        if s > top {
            top = s;
            best = c;
        }
    }
    let (a, b) = (best.saturating_sub(3).max(lo), (best + 3).min(hi));
    top = f32::MIN;
    for c in a..=b {
        let s = score(c, 1);
        if s > top {
            top = s;
            best = c;
        }
    }
    best
}

/// A short piece: plainly resampled to `out_n` stereo samples (linear).
fn resample(x: &[f32], out_n: usize) -> Vec<f32> {
    let n = x.len() / 2;
    let mut out = Vec::with_capacity(out_n * 2);
    for j in 0..out_n {
        let p = if out_n > 1 { j as f64 * (n - 1) as f64 / (out_n - 1) as f64 } else { 0.0 };
        let i = p.floor() as usize;
        let f = (p - i as f64) as f32;
        let i1 = (i + 1).min(n - 1);
        for ch in 0..2 {
            out.push(x[i * 2 + ch] * (1.0 - f) + x[i1 * 2 + ch] * f);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hz: f32, secs: f32) -> Vec<f32> {
        let n = (48_000.0 * secs) as usize;
        (0..n)
            .flat_map(|i| {
                let v = (2.0 * PI * hz * i as f32 / 48_000.0).sin() * 0.5;
                [v, v]
            })
            .collect()
    }

    /// The pitch from the zero crossings of the left channel.
    fn pitch(x: &[f32]) -> f32 {
        let left: Vec<f32> = x.as_chunks::<2>().0.iter().map(|c| c[0]).collect();
        let crossings = left.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
        crossings as f32 / (left.len() as f32 / 48_000.0)
    }

    #[test]
    fn faster_and_slower_keep_the_pitch() {
        let x = tone(440.0, 1.0);
        for rate in [2.0, 0.5, 1.5, 4.0] {
            let y = stretch(&x, rate);
            let want = (48_000.0 / rate).round() as usize * 2;
            assert_eq!(y.len(), want, "length at {rate}×");
            let p = pitch(&y);
            assert!((p - 440.0).abs() < 440.0 * 0.04, "pitch at {rate}×: {p}");
            assert!(y.iter().all(|v| v.abs() <= 0.75), "no bursts at {rate}×");
        }
    }

    #[test]
    fn short_pieces_and_no_change() {
        let x = tone(200.0, 0.02);
        assert_eq!(stretch(&x, 2.0).len(), (x.len() / 2 / 2) * 2);
        assert_eq!(stretch(&x, 1.0), x);
        assert!(stretch(&[], 2.0).is_empty());
    }
}
