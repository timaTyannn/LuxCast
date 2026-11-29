//! BGRA screen pictures → NV12 (what the H.264 encoders take), BT.709 limited range, on a few threads.
//! Optionally halved (2 × 2 → 1) for screens past what H.264 can carry (5K, 8K); and back to a small
//! RGBA picture for the recording's thumbnail.

/// Y, U, V of one BGRA pixel (BT.709, 16–235 / 16–240), from the integer formulas of the standard.
#[inline]
fn yuv(b: i32, g: i32, r: i32) -> (u8, i32, i32) {
    let y = ((47 * r + 157 * g + 16 * b + 128) >> 8) + 16;
    let u = (-26 * r - 86 * g + 112 * b + 128) >> 8;
    let v = (112 * r - 102 * g - 10 * b + 128) >> 8;
    (y.clamp(16, 235) as u8, u, v)
}

/// The NV12 size of a `w` × `h` frame.
pub fn size(w: usize, h: usize) -> usize {
    w * h + w * h / 2
}

/// Where the content sits in the source and how big the frame is.
#[derive(Clone, Copy, Debug)]
pub struct Plan {
    /// The source picture's row pitch in bytes.
    pub pitch: usize,
    /// The part of the source with content (px); the rest of the frame is black.
    pub cw: usize,
    pub ch: usize,
    /// The frame (px, even).
    pub w: usize,
    pub h: usize,
    /// 1 = as it is, 2 = halved.
    pub scale: usize,
}

/// Fills `dst` (NV12, `plan.w` × `plan.h`) from the BGRA `src`. Rows are shared among `threads`.
pub fn convert(src: &[u8], plan: Plan, dst: &mut [u8], threads: usize) {
    let (w, h) = (plan.w, plan.h);
    assert!(w % 2 == 0 && h % 2 == 0 && dst.len() >= size(w, h));
    let (luma, chroma) = dst.split_at_mut(w * h);
    let pairs = h / 2;
    let threads = threads.clamp(1, 16).min(pairs.max(1));
    let per = pairs.div_ceil(threads);
    std::thread::scope(|scope| {
        let mut ys = luma.chunks_mut(w * 2 * per);
        let mut uvs = chroma.chunks_mut(w * per);
        for part in 0..threads {
            let (Some(y_rows), Some(uv_rows)) = (ys.next(), uvs.next()) else {
                break;
            };
            let first = part * per;
            scope.spawn(move || rows(src, plan, first, y_rows, uv_rows));
        }
    });
}

/// Row pairs from `first`: two luma rows and one chroma row each.
fn rows(src: &[u8], p: Plan, first: usize, y_rows: &mut [u8], uv_rows: &mut [u8]) {
    let w = p.w;
    let s = p.scale;
    let pair_count = uv_rows.len() / w;
    // a source pixel (x, y) of the frame, or None outside the content
    let px = |x: usize, y: usize| -> Option<(i32, i32, i32)> {
        if s == 1 {
            if x >= p.cw || y >= p.ch {
                return None;
            }
            let o = y * p.pitch + x * 4;
            return Some((i32::from(src[o]), i32::from(src[o + 1]), i32::from(src[o + 2])));
        }
        let (sx, sy) = (x * s, y * s);
        if sx + 1 >= p.cw || sy + 1 >= p.ch {
            return None;
        }
        let (mut b, mut g, mut r) = (0, 0, 0);
        for dy in 0..2 {
            let o = (sy + dy) * p.pitch + sx * 4;
            b += i32::from(src[o]) + i32::from(src[o + 4]);
            g += i32::from(src[o + 1]) + i32::from(src[o + 5]);
            r += i32::from(src[o + 2]) + i32::from(src[o + 6]);
        }
        Some(((b + 2) >> 2, (g + 2) >> 2, (r + 2) >> 2))
    };
    for i in 0..pair_count {
        let y0 = (first + i) * 2;
        let (top, bottom) = y_rows[i * 2 * w..(i * 2 + 2) * w].split_at_mut(w);
        let uv = &mut uv_rows[i * w..(i + 1) * w];
        for x in (0..w).step_by(2) {
            let mut us = 0;
            let mut vs = 0;
            let mut n = 0;
            for (dy, row) in [(0usize, &mut *top), (1, &mut *bottom)] {
                for dx in 0..2 {
                    match px(x + dx, y0 + dy) {
                        Some((b, g, r)) => {
                            let (y, u, v) = yuv(b, g, r);
                            row[x + dx] = y;
                            us += u;
                            vs += v;
                            n += 1;
                        }
                        None => row[x + dx] = 16,
                    }
                }
            }
            let (u, v) = if n == 0 { (0, 0) } else { (us / n, vs / n) };
            uv[x] = (u + 128).clamp(16, 240) as u8;
            uv[x + 1] = (v + 128).clamp(16, 240) as u8;
        }
    }
}

/// A small RGBA picture (`tw` wide, the height in proportion) of an NV12 frame, for the thumbnail.
pub fn thumb(nv12: &[u8], w: usize, h: usize, tw: usize) -> (Vec<u8>, usize, usize) {
    let tw = tw.min(w).max(1);
    let th = (h * tw / w.max(1)).max(1);
    let mut out = vec![0u8; tw * th * 4];
    let chroma = &nv12[w * h..];
    for y in 0..th {
        let sy = y * h / th;
        for x in 0..tw {
            let sx = x * w / tw;
            let yy = 1.164 * (f32::from(nv12[sy * w + sx]) - 16.0);
            let c = (sy / 2) * w + (sx / 2) * 2;
            let (u, v) = (f32::from(chroma[c]) - 128.0, f32::from(chroma[c + 1]) - 128.0);
            let d = (y * tw + x) * 4;
            out[d] = (yy + 1.793 * v).round().clamp(0.0, 255.0) as u8;
            out[d + 1] = (yy - 0.213 * u - 0.533 * v).round().clamp(0.0, 255.0) as u8;
            out[d + 2] = (yy + 2.112 * u).round().clamp(0.0, 255.0) as u8;
            out[d + 3] = 255;
        }
    }
    (out, tw, th)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(w: usize, h: usize, bgra: [u8; 4]) -> Vec<u8> {
        bgra.iter().copied().cycle().take(w * h * 4).collect()
    }

    #[test]
    fn known_colours() {
        assert_eq!(yuv(0, 0, 0), (16, 0, 0));
        assert_eq!(yuv(255, 255, 255).0, 235);
        let (y, u, v) = yuv(0, 0, 255); // red
        assert!((y as i32 - 63).abs() <= 1 && (u + 128 - 102).abs() <= 2 && (v + 128 - 240).abs() <= 1, "{y} {u} {v}");
    }

    #[test]
    fn white_frame_with_black_outside_the_content() {
        let (cw, ch) = (6, 4);
        let src = picture(cw, ch, [255, 255, 255, 255]);
        let plan = Plan { pitch: cw * 4, cw, ch, w: 8, h: 6, scale: 1 };
        let mut dst = vec![0u8; size(8, 6)];
        convert(&src, plan, &mut dst, 3);
        // the content is white, the right two columns and the bottom two rows black
        assert_eq!(dst[0], 235);
        assert_eq!(dst[5], 235);
        assert_eq!(dst[6], 16);
        assert_eq!(dst[4 * 8], 16);
        let uv = &dst[8 * 6..];
        assert!(uv.iter().all(|&c| (127..=129).contains(&c)), "grey has no colour: {uv:?}");
    }

    #[test]
    fn threads_change_nothing() {
        let (w, h) = (64, 38);
        let src: Vec<u8> = (0..w * h * 4).map(|i| (i * 37 % 251) as u8).collect();
        let plan = Plan { pitch: w * 4, cw: w, ch: h, w, h, scale: 1 };
        let mut one = vec![0u8; size(w, h)];
        let mut many = vec![1u8; size(w, h)];
        convert(&src, plan, &mut one, 1);
        convert(&src, plan, &mut many, 7);
        assert_eq!(one, many);
    }

    #[test]
    fn halving_averages() {
        let (cw, ch) = (8, 8);
        let mut src = picture(cw, ch, [0, 0, 0, 255]);
        // the top-left 2 × 2 white: the first halved pixel is white
        for (x, y) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            let o = y * cw * 4 + x * 4;
            src[o..o + 3].copy_from_slice(&[255, 255, 255]);
        }
        let plan = Plan { pitch: cw * 4, cw, ch, w: 4, h: 4, scale: 2 };
        let mut dst = vec![0u8; size(4, 4)];
        convert(&src, plan, &mut dst, 2);
        assert_eq!(dst[0], 235);
        assert_eq!(dst[1], 16);
    }

    #[test]
    fn thumbnails_keep_the_proportion_and_the_colour() {
        let src = picture(640, 360, [40, 80, 200, 255]);
        let plan = Plan { pitch: 640 * 4, cw: 640, ch: 360, w: 640, h: 360, scale: 1 };
        let mut frame = vec![0u8; size(640, 360)];
        convert(&src, plan, &mut frame, 4);
        let (rgba, w, h) = thumb(&frame, 640, 360, 320);
        assert_eq!((w, h), (320, 180));
        for (got, want) in rgba[..3].iter().zip([200u8, 80, 40]) {
            assert!((i32::from(*got) - i32::from(want)).abs() <= 3, "{:?}", &rgba[..4]);
        }
        assert_eq!(rgba[3], 255);
    }
}
