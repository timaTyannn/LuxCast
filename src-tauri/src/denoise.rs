//! «Clean the sound»: the microphone's and the narration's steady noise (a fan, a hum, the room)
//! taken down. The sound is cut into 1024-sample windows every 256 (Hann, overlap-added back); the
//! noise's spectrum is the average of the quietest tenth of them; each window's bins are turned down
//! where they are not above it (a spectral gate, never under 12 %, smoothed over time against the
//! «musical» chirps); a low cut at 80 Hz takes the rumble. 48 kHz, interleaved stereo, i16 scale.

const N: usize = 1024;
const HOP: usize = 256;

/// An in-place radix-2 FFT of `re`/`im` (length a power of two); `inverse` scales by 1/n.
pub fn fft(re: &mut [f32], im: &mut [f32], inverse: bool) {
    let n = re.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = 2.0 * std::f32::consts::PI / len as f32 * if inverse { 1.0 } else { -1.0 };
        let (wr, wi) = (ang.cos(), ang.sin());
        for start in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0f32, 0.0f32);
            for k in 0..len / 2 {
                let (a, b) = (start + k, start + k + len / 2);
                let tr = re[b] * cr - im[b] * ci;
                let ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                let nr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = nr;
            }
        }
        len <<= 1;
    }
    if inverse {
        for v in re.iter_mut().chain(im.iter_mut()) {
            *v /= n as f32;
        }
    }
}

/// One channel cleaned.
fn channel(x: &[f32]) -> Vec<f32> {
    if x.len() < N * 4 {
        return x.to_vec();
    }
    let win: Vec<f32> = (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N as f32).cos()).collect();
    let frames = (x.len() - N) / HOP + 1;
    let half = N / 2 + 1;
    // every window's magnitudes (and the windows' energy, to find the quiet ones)
    let mut spectra: Vec<(Vec<f32>, Vec<f32>)> = Vec::with_capacity(frames);
    let mut energy = Vec::with_capacity(frames);
    for f in 0..frames {
        let mut re: Vec<f32> = (0..N).map(|i| x[f * HOP + i] * win[i]).collect();
        let mut im = vec![0f32; N];
        fft(&mut re, &mut im, false);
        energy.push(re.iter().zip(&im).take(half).map(|(a, b)| a * a + b * b).sum::<f32>());
        spectra.push((re, im));
    }
    let mut order: Vec<usize> = (0..frames).collect();
    order.sort_by(|a, b| energy[*a].total_cmp(&energy[*b]));
    let quiet = &order[..(frames / 10).max(1)];
    let mut noise = vec![0f32; half];
    for &f in quiet {
        let (re, im) = &spectra[f];
        for k in 0..half {
            noise[k] += (re[k] * re[k] + im[k] * im[k]).sqrt();
        }
    }
    for v in &mut noise {
        *v /= quiet.len() as f32;
    }
    // the gate, smoothed over time; the windows put back together
    let mut out = vec![0f32; x.len()];
    let mut norm = vec![0f32; x.len()];
    let mut prev = vec![1f32; half];
    for (f, (re, im)) in spectra.iter_mut().enumerate() {
        let mut g = vec![0f32; half];
        for k in 0..half {
            let mag = (re[k] * re[k] + im[k] * im[k]).sqrt();
            let raw = (1.0 - 1.6 * noise[k] / (mag + 1e-9)).max(0.12);
            g[k] = if raw > prev[k] { raw } else { prev[k] * 0.6 + raw * 0.4 };
        }
        // a little across neighbouring bins too
        let gs: Vec<f32> = (0..half).map(|k| (g[k.saturating_sub(1)] + 2.0 * g[k] + g[(k + 1).min(half - 1)]) / 4.0).collect();
        prev = gs.clone();
        for k in 0..half {
            re[k] *= gs[k];
            im[k] *= gs[k];
            if k > 0 && k < N / 2 {
                re[N - k] *= gs[k];
                im[N - k] *= gs[k];
            }
        }
        fft(re, im, true);
        for i in 0..N {
            out[f * HOP + i] += re[i] * win[i];
            norm[f * HOP + i] += win[i] * win[i];
        }
    }
    for (o, (n, src)) in out.iter_mut().zip(norm.iter().zip(x)) {
        *o = if *n > 1e-3 { *o / n } else { *src * 0.12 };
    }
    // the low cut: a 2nd-order high-pass at 80 Hz
    let w0 = 2.0 * std::f32::consts::PI * 80.0 / 48_000.0;
    let alpha = w0.sin() / (2.0 * std::f32::consts::FRAC_1_SQRT_2);
    let cw = w0.cos();
    let a0 = 1.0 + alpha;
    let (b0, b1, b2, a1, a2) = ((1.0 + cw) / 2.0 / a0, -(1.0 + cw) / a0, (1.0 + cw) / 2.0 / a0, -2.0 * cw / a0, (1.0 - alpha) / a0);
    let (mut x1, mut x2, mut y1, mut y2) = (0f32, 0f32, 0f32, 0f32);
    for v in &mut out {
        let y = b0 * *v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = *v;
        y2 = y1;
        y1 = y;
        *v = y;
    }
    out
}

/// Interleaved stereo cleaned, each channel on its own.
pub fn clean(x: &[f32]) -> Vec<f32> {
    let l: Vec<f32> = x.iter().step_by(2).copied().collect();
    let r: Vec<f32> = x.iter().skip(1).step_by(2).copied().collect();
    let (l, r) = std::thread::scope(|s| {
        let a = s.spawn(|| channel(&l));
        let b = channel(&r);
        (a.join().unwrap_or_default(), b)
    });
    l.iter().zip(&r).flat_map(|(a, b)| [*a, *b]).collect()
}

/// The cleaned file's name: `mic.wav` → `mic.clean.wav`, `voice-<n>.wav` → `voice-<n>.clean.wav`.
pub fn clean_name(file: &str) -> Option<String> {
    (file == "mic.wav" || crate::export::voice_name_ok(file)).then(|| file.replace(".wav", ".clean.wav"))
}

/// Whether `name` is a cleaned file LuxCast makes.
pub fn is_clean_name(name: &str) -> bool {
    name.strip_suffix(".clean.wav").is_some_and(|b| b == "mic" || crate::export::voice_name_ok(&format!("{b}.wav")))
}

/// Cleans `file` in `dir` into its `.clean.wav` beside it.
pub fn clean_file(dir: &std::path::Path, file: &str) -> Result<String, String> {
    let out = clean_name(file).ok_or("not a sound LuxCast cleans")?;
    let s = crate::export::read_wav(&dir.join(file));
    if s.is_empty() {
        return Err(format!("{file}: no sound"));
    }
    let x: Vec<f32> = s.iter().map(|v| f32::from(*v)).collect();
    let y = clean(&x);
    let mut w = crate::capture::audio::Wav::create(&dir.join(&out), 2, 48_000).map_err(|e| e.to_string())?;
    w.write(&y.iter().map(|v| (v / 32768.0).clamp(-1.0, 1.0)).collect::<Vec<f32>>()).map_err(|e| e.to_string())?;
    w.finish().map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_fft_goes_there_and_back() {
        let mut re: Vec<f32> = (0..64).map(|i| (i as f32 * 0.3).sin()).collect();
        let orig = re.clone();
        let mut im = vec![0f32; 64];
        fft(&mut re, &mut im, false);
        // a pure 4-cycle tone lands in bin 4
        let mut tre: Vec<f32> = (0..64).map(|i| (2.0 * std::f32::consts::PI * 4.0 * i as f32 / 64.0).cos()).collect();
        let mut tim = vec![0f32; 64];
        fft(&mut tre, &mut tim, false);
        assert!((tre[4] - 32.0).abs() < 1e-3 && tre[5].abs() < 1e-3);
        fft(&mut re, &mut im, true);
        assert!(re.iter().zip(&orig).all(|(a, b)| (a - b).abs() < 1e-4));
    }

    #[test]
    fn hiss_goes_down_and_a_tone_stays() {
        // 3 s: noise all along, a 440 Hz tone in the middle second
        let mut seed = 12345u32;
        let mut rnd = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 8) as f32 / (1u32 << 24) as f32 - 0.5
        };
        let n = 48_000 * 3;
        let x: Vec<f32> = (0..n)
            .flat_map(|i| {
                let tone = if (48_000..96_000).contains(&i) { (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 48_000.0).sin() * 8000.0 } else { 0.0 };
                let v = tone + rnd() * 1500.0;
                [v, v]
            })
            .collect();
        let y = clean(&x);
        let rms = |s: &[f32], a: usize, b: usize| (s[a * 2..b * 2].iter().step_by(2).map(|v| v * v).sum::<f32>() / (b - a) as f32).sqrt();
        let noise_before = rms(&x, 10_000, 40_000);
        let noise_after = rms(&y, 10_000, 40_000);
        assert!(noise_after < noise_before * 0.3, "{noise_before} → {noise_after}");
        let tone_before = rms(&x, 60_000, 90_000);
        let tone_after = rms(&y, 60_000, 90_000);
        assert!(tone_after > tone_before * 0.85, "{tone_before} → {tone_after}");
    }

    #[test]
    fn cleaned_names() {
        assert_eq!(clean_name("mic.wav").as_deref(), Some("mic.clean.wav"));
        assert_eq!(clean_name("voice-12.wav").as_deref(), Some("voice-12.clean.wav"));
        assert!(clean_name("system.wav").is_none() && clean_name("../mic.wav").is_none());
        assert!(is_clean_name("mic.clean.wav") && is_clean_name("voice-3.clean.wav") && !is_clean_name("x.clean.wav"));
    }
}
