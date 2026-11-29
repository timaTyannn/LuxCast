//! The export's sound evened out: its loudness measured as ITU-R BS.1770 / EBU R128 say (K-weighting,
//! 400 ms blocks every 100 ms, the −70 LUFS and −10 LU gates) and brought to −14 LUFS, what YouTube
//! and the like play at; a limiter keeps the peaks under −1 dBFS. 48 kHz stereo, samples in i16 scale.

/// Where the sound is brought to, LUFS.
pub const TARGET: f64 = -14.0;
/// The peaks' ceiling, dBFS.
const CEILING_DB: f64 = -1.0;
const FULL: f64 = 32768.0;

/// One biquad, direct form I.
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    x: [f64; 2],
    y: [f64; 2],
}

impl Biquad {
    fn new(b: [f64; 3], a: [f64; 2]) -> Self {
        Self { b, a, x: [0.0; 2], y: [0.0; 2] }
    }
    fn run(&mut self, v: f64) -> f64 {
        let out = self.b[0] * v + self.b[1] * self.x[0] + self.b[2] * self.x[1] - self.a[0] * self.y[0] - self.a[1] * self.y[1];
        self.x = [v, self.x[0]];
        self.y = [out, self.y[0]];
        out
    }
}

/// The K-weighting at 48 kHz: the head's shelf, then the low cut.
fn k_filter() -> (Biquad, Biquad) {
    (
        Biquad::new([1.535_124_859_586_97, -2.691_696_189_406_38, 1.198_392_810_852_85], [-1.690_659_293_182_41, 0.732_480_774_215_85]),
        Biquad::new([1.0, -2.0, 1.0], [-1.990_047_454_833_98, 0.990_072_250_366_21]),
    )
}

/// The integrated loudness of interleaved stereo at 48 kHz, LUFS; none for silence or under 0.4 s.
pub fn integrated(x: &[f32]) -> Option<f64> {
    let n = x.len() / 2;
    let (block, step) = (19_200usize, 4_800usize);
    if n < block {
        return None;
    }
    // K-weighted squares per channel, then summed per 100 ms step
    let mut steps = vec![0f64; n / step];
    for ch in 0..2 {
        let (mut f1, mut f2) = k_filter();
        for i in 0..steps.len() * step {
            let v = f2.run(f1.run(f64::from(x[i * 2 + ch]) / FULL));
            steps[i / step] += v * v;
        }
    }
    let blocks: Vec<f64> = steps.windows(4).map(|w| w.iter().sum::<f64>() / block as f64).collect();
    let lufs = |ms: f64| -0.691 + 10.0 * ms.log10();
    let gated: Vec<f64> = blocks.iter().copied().filter(|&ms| ms > 0.0 && lufs(ms) > -70.0).collect();
    if gated.is_empty() {
        return None;
    }
    let rel = lufs(gated.iter().sum::<f64>() / gated.len() as f64) - 10.0;
    let kept: Vec<f64> = gated.into_iter().filter(|&ms| lufs(ms) > rel).collect();
    (!kept.is_empty()).then(|| lufs(kept.iter().sum::<f64>() / kept.len() as f64))
}

/// Brings `x` to [`TARGET`] (at most 20 dB up or down) and holds the peaks under the ceiling: the gain
/// drops at once where a peak would pass it and comes back over about 50 ms. Returns the gain, dB.
pub fn normalize(x: &mut [f32]) -> f64 {
    let Some(l) = integrated(x) else { return 0.0 };
    let db = (TARGET - l).clamp(-20.0, 20.0);
    let gain = 10f64.powf(db / 20.0) as f32;
    let ceiling = (10f64.powf(CEILING_DB / 20.0) * FULL) as f32;
    let back = 1.0 / 2_400.0;
    let mut g = 1.0f32;
    for frame in x.as_chunks_mut::<2>().0 {
        let (l, r) = (frame[0] * gain, frame[1] * gain);
        let peak = l.abs().max(r.abs());
        let need = if peak > ceiling { ceiling / peak } else { 1.0 };
        g = if need < g { need } else { (g + (1.0 - g) * back).min(need) };
        frame[0] = l * g;
        frame[1] = r * g;
    }
    db
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(amp: f32, secs: f32) -> Vec<f32> {
        let n = (48_000.0 * secs) as usize;
        (0..n)
            .flat_map(|i| {
                let v = (2.0 * std::f32::consts::PI * 997.0 * i as f32 / 48_000.0).sin() * amp * 32767.0;
                [v, v]
            })
            .collect()
    }

    #[test]
    fn a_full_scale_tone_in_both_channels_is_0_lufs() {
        let l = integrated(&tone(1.0, 2.0)).unwrap();
        assert!(l.abs() < 0.15, "{l}");
        let quiet = integrated(&tone(0.1, 2.0)).unwrap();
        assert!((quiet + 20.0).abs() < 0.15, "{quiet}");
        assert!(integrated(&tone(1.0, 0.2)).is_none(), "too short");
        assert!(integrated(&vec![0.0; 96_000]).is_none(), "silence");
    }

    #[test]
    fn quiet_sound_comes_up_to_minus_14_and_peaks_stay_under() {
        let mut x = tone(0.03, 3.0);
        let db = normalize(&mut x);
        assert!(db > 15.0, "{db}");
        let l = integrated(&x).unwrap();
        assert!((l - TARGET).abs() < 0.5, "{l}");
        let mut loud = tone(1.0, 2.0);
        normalize(&mut loud);
        let ceiling = 10f32.powf(-1.0 / 20.0) * 32768.0;
        assert!(loud.iter().all(|v| v.abs() <= ceiling + 1.0), "held under −1 dBFS");
    }
}
