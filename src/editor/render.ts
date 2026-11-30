/**
 * One frame on the GPU (WebGPU, WGSL): the background (a colour, a gradient or a picture), the
 * recording's soft shadow, the recording itself inside a rounded frame (seen through the camera:
 * zoomed and moved), then the cursor and the click rings as sprites on top. The preview draws into
 * the page's canvas, the export into its own canvas of the video's size: the same code, so the file is
 * what the preview shows.
 *
 * The video comes as an external texture (no copy: the decoder's own frame), so the recording's
 * colours (BT.709) become the screen's on the GPU.
 */

type Rgb = [number, number, number];

/** A soft patch of colour on a mesh background: its centre (0 … 1 of the frame), radius, colour. */
export interface Blob {
  x: number;
  y: number;
  r: number;
  c: Rgb;
}

/**
 * The background. A mesh: up to four soft patches of colour over a base, as modern wallpapers. Live: a
 * pattern drawn by the shader (`style`, see LIVE in the WGSL) in a base and four colours, moving with
 * the scene's `bgT`.
 */
export type Bg = { kind: "color"; c: Rgb } | { kind: "gradient"; a: Rgb; b: Rgb } | { kind: "image"; bitmap: ImageBitmap } | { kind: "mesh"; base: Rgb; blobs: Blob[] } | { kind: "live"; style: number; base: Rgb; pal: Rgb[] };

/** A sprite: a picture from the atlas (a cursor) or a click ring, in the frame's px. */
export interface Sprite {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Atlas cell (u0, v0, u1, v1), for a picture. */
  uv?: [number, number, number, number];
  alpha: number;
  ring?: boolean;
  /** The cursor's halo (drawn by the shader). */
  halo?: boolean;
}

export interface Scene {
  W: number;
  H: number;
  /** The recording's place in the frame (px) and its corner radius. */
  frame: { x: number; y: number; w: number; h: number; r: number };
  /** 0 … 1 */
  shadow: number;
  /** The part of the recording seen (0 … 1 of its size): the camera. */
  crop: { x: number; y: number; w: number; h: number };
  /** The same a moment before (the motion blur's shutter), and in how many steps to smear between. */
  cropBefore: { x: number; y: number; w: number; h: number };
  blurSteps: number;
  /** Screen px → the frame's own place (0 … 1), row by row: the 3D tilt's inverse homography. */
  hinv: number[];
  /** Parts of the recording hidden under a mosaic (0 … 1 of its size: x0, y0, x1, y1), at most 8. */
  blurs: Array<[number, number, number, number]>;
  /** A live background's time (s, already × its motion). */
  bgT: number;
  /** The recording's colour filter: a 3 × 4 matrix, row by row. */
  filter: number[];
  /** A transition at a join: its kind (TRANS_KINDS' index), 0 … 1 through it, the camera on the held frame. */
  trans: { kind: number; p: number; fa: number; crop: { x: number; y: number; w: number; h: number } } | null;
  sprites: Sprite[];
  /** Drawn with Canvas 2D over everything (the notes, the camera), W × H; none when nothing is there. */
  layer: ((g: OffscreenCanvasRenderingContext2D) => void) | null;
}

const MAIN = /* wgsl */ `
struct U {
  size: vec2f,
  mode: f32,
  shadow: f32,
  c0: vec4f,
  c1: vec4f,
  frame: vec4f,
  crop: vec4f,
  cover: vec4f,
  radius: f32,
  scale: f32,
  steps: f32,
  blurCount: f32,
  blobPos: array<vec4f, 4>,
  blobCol: array<vec4f, 4>,
  cropBefore: vec4f,
  hinv0: vec4f,
  hinv1: vec4f,
  hinv2: vec4f,
  blurs: array<vec4f, 8>,
  live: vec4f,
  fm0: vec4f,
  fm1: vec4f,
  fm2: vec4f,
  trans: vec4f,
  cropA: vec4f,
};

// a hidden part: its point moved to the middle of its mosaic block (about 12 blocks across the part)
fn hide(rec: vec2f) -> vec2f {
  var p = rec;
  let n = i32(u.blurCount);
  for (var i = 0; i < 8; i++) {
    if (i >= n) { break; }
    let b = u.blurs[i];
    if (p.x >= b.x && p.x <= b.z && p.y >= b.y && p.y <= b.w) {
      let blk = max(b.zw - b.xy, vec2f(0.0001)) / 12.0;
      let s = max(blk.x, blk.y);
      p = b.xy + (floor((p - b.xy) / s) + 0.5) * s;
    }
  }
  return p;
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var bgTex: texture_2d<f32>;
@group(0) @binding(3) var vid: texture_external;
@group(0) @binding(4) var heldTex: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// a little noise (±1.5 levels) so wide soft gradients show no bands
fn grain(p: vec2f) -> f32 {
  return (fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5) * (3.0 / 255.0);
}

// ---- live backgrounds: value noise and its octaves, the palette as one cycle of four colours
fn h21(p: vec2f) -> f32 {
  var q = fract(p * vec2f(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = h21(i);
  let b = h21(i + vec2f(1.0, 0.0));
  let c = h21(i + vec2f(0.0, 1.0));
  let d = h21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
fn fbm(p0: vec2f) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = vec2f(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + vec2f(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}
fn fbm3(p0: vec2f) -> f32 {
  var p = p0;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = vec2f(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + vec2f(1.7, 9.2);
    a *= 0.5;
  }
  return s / 0.875;
}
fn pal(t: f32) -> vec3f {
  let x = fract(t) * 4.0;
  let i = u32(floor(x)) % 4u;
  let f = smoothstep(0.0, 1.0, fract(x));
  return mix(u.blobCol[i].rgb, u.blobCol[(i + 1u) % 4u].rgb, f);
}

// LIVE: 0 aurora, 1 silk, 2 plasma, 3 rays, 4 grain, 5 threads, 6 dither, 7 iridescent, 8 grid, 9 hills
fn live(p: vec2f, t: f32) -> vec3f {
  let q = p / u.size;
  let aspect = u.size.x / u.size.y;
  let st = vec2f(q.x * aspect, q.y);
  let base = u.c0.rgb;
  let s = u.live.x;
  var col = base;
  if (s < 0.5) {
    // curtains of light: bright at their lower edge, fading upward, streaked, not across the whole width
    col = mix(base + u.blobCol[2].rgb * 0.06, base * 0.5, q.y);
    for (var k = 0; k < 4; k++) {
      let kf = f32(k);
      let x = st.x * 0.9 + kf * 1.9;
      let edge = 0.18 + kf * 0.1 + 0.24 * (fbm3(vec2f(x * 0.7 + t * 0.04 * (kf + 1.0), kf * 3.1 + t * 0.02)) - 0.5);
      let d = q.y - edge;
      let up = select(exp(-d * d * 1400.0), exp(d * 3.2), d < 0.0);
      let streak = 0.4 + 0.6 * pow(vnoise(vec2f(x * 14.0, t * 0.15 + kf * 7.0)), 1.4);
      let there = smoothstep(0.25, 0.7, fbm3(vec2f(x * 0.5 + t * 0.03, kf * 7.0)));
      col += pal(kf * 0.25 + 0.08 * sin(t * 0.05 + x)) * up * streak * there * 0.6;
    }
  } else if (s < 1.5) {
    // silk: two waves bending each other, a satin sheen on the folds
    let tt = t * 0.35;
    let pp = st * 2.2;
    let w1 = sin(pp.x * 1.1 + sin(pp.y * 1.6 + tt) * 1.4 + tt * 0.6);
    let w2 = sin(pp.y * 1.9 + sin(pp.x * 1.3 - tt * 0.5) * 1.2 - tt * 0.4);
    let w = w1 + w2;
    let fold = 0.5 + 0.5 * sin(w * 2.0 + pp.x * 0.5);
    let sheen = pow(fold, 8.0);
    let shade = smoothstep(-2.0, 2.0, w);
    col = mix(base, pal(0.03 + shade * 0.3), 0.3 + 0.55 * fold) + pal(0.5) * sheen * 0.3;
  } else if (s < 2.5) {
    // plasma: noise bent by noise bent by noise
    let pp = st * 1.1;
    let a = vec2f(fbm3(pp + vec2f(0.0, t * 0.05)), fbm3(pp + vec2f(5.2, 1.3) - vec2f(t * 0.04, 0.0)));
    let b = vec2f(fbm3(pp + 2.6 * a + vec2f(1.7, 9.2) + vec2f(t * 0.03)), fbm3(pp + 2.6 * a + vec2f(8.3, 2.8)));
    let f = fbm(pp + 2.4 * b);
    col = mix(base, pal(f * 1.1 + b.x * 0.5), smoothstep(0.2, 0.8, f));
    col += pal(b.y + 0.5) * smoothstep(0.55, 0.9, f) * 0.35;
  } else if (s < 3.5) {
    // rays: beams from above the top edge, flickering slowly, a glow where they come from
    let src = vec2f(aspect * (0.5 + 0.15 * sin(t * 0.07)), -0.25);
    let d = st - src;
    let ang = atan2(d.x, d.y);
    let dist = length(d);
    let r1 = vnoise(vec2f(ang * 9.0 + 3.0, t * 0.2));
    let r2 = vnoise(vec2f(ang * 23.0 - 5.0, -t * 0.13));
    let rays = pow(r1 * 0.65 + r2 * 0.35, 2.2);
    let fall = exp(-dist * 1.3) * (1.0 - smoothstep(0.2, 1.4, abs(ang)));
    col = base + pal(0.1 + ang * 0.15) * rays * fall * 1.6 + pal(0.25) * exp(-dist * 3.0) * 0.4;
  } else if (s < 4.5) {
    // grain: four soft patches wandering, film grain over them
    for (var k = 0u; k < 4u; k++) {
      let kf = f32(k);
      let c = vec2f(aspect * (0.5 + 0.38 * sin(t * (0.11 + kf * 0.03) + kf * 1.7)), 0.5 + 0.38 * cos(t * (0.09 + kf * 0.02) + kf * 2.3));
      let dd = st - c;
      let w = exp(-dot(dd, dd) / 0.22);
      col = mix(col, u.blobCol[k].rgb, clamp(w, 0.0, 1.0) * 0.9);
    }
    col += (h21(floor(p / max(1.0, u.scale)) * 0.37 + vec2f(fract(t * 7.0) * 13.0)) - 0.5) * 0.1;
  } else if (s < 5.5) {
    // threads: thin lines flowing across, each its colour, a faint glow around
    for (var k = 0; k < 14; k++) {
      let kf = f32(k);
      let y = 0.12 + kf * 0.058 + 0.07 * sin(st.x * (1.3 + kf * 0.07) + t * 0.35 + kf * 0.6) + 0.04 * (vnoise(vec2f(st.x * 1.2 + kf * 4.0, t * 0.12)) - 0.5);
      let dpx = (q.y - y) * u.size.y;
      let wpx = 1.1 * u.scale;
      let line = exp(-dpx * dpx / (wpx * wpx));
      let glow = exp(-abs(dpx) / (28.0 * u.scale)) * 0.05;
      col += pal(kf / 14.0) * (line * 0.85 + glow);
    }
  } else if (s < 6.5) {
    // dither: a slow noise field in three tones through a 4 × 4 ordered (Bayer) screen of 3 px cells
    let cellpx = 3.0 * max(1.0, u.scale);
    let cellp = floor(p / cellpx);
    let sq = cellp * cellpx / u.size;
    let sst = vec2f(sq.x * aspect, sq.y);
    let f = fbm(sst * 2.2 + vec2f(t * 0.05, -t * 0.03) + vec2f(fbm(sst * 1.3 - vec2f(t * 0.02))));
    var m = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    let ix = u32(cellp.x) % 4u;
    let iy = u32(cellp.y) % 4u;
    let th = (m[iy * 4u + ix] + 0.5) / 16.0;
    let lv = clamp((f - 0.28) * 2.6, 0.0, 1.0) * 2.0;
    let level = floor(lv) + select(0.0, 1.0, fract(lv) > th);
    col = select(select(u.blobCol[1].rgb, u.blobCol[0].rgb, level > 1.5), base, level < 0.5);
  } else if (s < 7.5) {
    // iridescent: a rainbow sheen on bent bands, tinted by the palette, pale
    let pp = st * 1.3;
    let n = fbm(pp * 1.4 + vec2f(t * 0.05, -t * 0.04));
    let v = sin((pp.x * 1.2 + pp.y * 0.8) * 2.5 + n * 5.0 + t * 0.25);
    let rb = 0.5 + 0.5 * cos(6.2831 * (vec3f(v * 0.12 + n * 0.5) + vec3f(0.0, 0.33, 0.67)));
    col = mix(base, mix(rb, pal(n + v * 0.1), 0.55), 0.75);
    col = mix(col, vec3f(1.0), 0.18 * (0.5 + 0.5 * v));
  } else if (s < 8.5) {
    // grid: thin lines every 44 px, lit by a light that wanders, darker at the edges
    let cellpx = max(24.0, 44.0 * u.scale);
    let fr = fract(p / cellpx);
    let dl = min(min(fr.x, 1.0 - fr.x), min(fr.y, 1.0 - fr.y)) * cellpx;
    let line = 1.0 - smoothstep(0.0, max(1.0, 1.3 * u.scale), dl);
    let lc = vec2f(aspect * (0.5 + 0.35 * sin(t * 0.13)), 0.35 + 0.25 * cos(t * 0.1));
    let dd = st - lc;
    let glow = exp(-dot(dd, dd) * 2.5);
    let vig = 1.0 - 0.5 * length(q - vec2f(0.5));
    col = base * vig + u.blobCol[0].rgb * line * (0.06 + 0.55 * glow) + u.blobCol[1].rgb * glow * 0.22;
  } else {
    // hills: five layers of slow waves, the nearer ones lower and darker
    let sky = mix(mix(base, u.blobCol[3].rgb, 0.5), base, smoothstep(0.0, 0.75, q.y));
    col = sky;
    for (var k = 0; k < 5; k++) {
      let kf = f32(k);
      let h = 0.42 + kf * 0.11 + 0.06 * sin(st.x * (1.2 + kf * 0.35) + t * 0.12 * (1.0 + kf * 0.3) + kf * 1.3) + 0.04 * (vnoise(vec2f(st.x * 2.0 + kf * 5.0, t * 0.05)) - 0.5);
      let edge = (q.y - h) * u.size.y;
      let a = smoothstep(-1.0, 1.0, edge);
      var layer = mix(pal(kf * 0.18 + 0.02), sky, (1.0 - kf / 4.0) * 0.35);
      layer *= 1.0 - 0.6 * clamp((q.y - h) * 2.5, 0.0, 1.0);
      col = mix(col, layer, a);
    }
  }
  return col;
}
fn rounded(p: vec2f, c: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p - c) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = pos.xy;
  var col: vec3f;
  if (u.mode < 0.5) {
    col = u.c0.rgb;
  } else if (u.mode < 1.5) {
    // top-left to bottom-right, as the swatches
    let t = clamp(dot(p / u.size, vec2f(0.5, 0.5)), 0.0, 1.0);
    col = mix(u.c0.rgb, u.c1.rgb, t) + grain(p);
  } else if (u.mode < 2.5) {
    col = textureSampleLevel(bgTex, samp, p / u.size * u.cover.xy + u.cover.zw, 0.0).rgb;
  } else if (u.mode > 3.5) {
    col = live(p, u.live.y);
    if (u.live.x < 5.5 || u.live.x > 6.5) { col += grain(p); }
  } else {
    // a mesh: soft patches of colour over the base, round whatever the frame's proportion
    let q = p / u.size;
    let aspect = u.size.x / u.size.y;
    col = u.c0.rgb;
    for (var i = 0; i < 4; i++) {
      let b = u.blobPos[i];
      if (b.z <= 0.0) { continue; }
      let d = (q - b.xy) * vec2f(aspect, 1.0);
      let w = exp(-dot(d, d) / (b.z * b.z));
      col = mix(col, u.blobCol[i].rgb, clamp(w, 0.0, 1.0));
    }
    col += grain(p);
  }
  let c = u.frame.xy + u.frame.zw * 0.5;
  let half = u.frame.zw * 0.5;
  // the screen point in the frame's own flat place (through the 3D tilt; plain when there is none)
  let pp = vec3f(p, 1.0);
  let hq = vec3f(dot(u.hinv0.xyz, pp), dot(u.hinv1.xyz, pp), dot(u.hinv2.xyz, pp));
  let raw = hq.xy / hq.z;
  let local = u.frame.xy + raw * u.frame.zw;
  let d = rounded(local, c, half, u.radius);
  let fw = max(fwidth(d), 0.001);
  // how much of the frame is seen (a «card» transition fades it; 1 otherwise)
  let frameAlpha = select(1.0, u.trans.z, u.trans.x > 0.5);
  // the shadow: the frame's rounded box, 18 px lower at 1080 p, blurred over 48 px
  if (u.shadow > 0.0) {
    let blur = 48.0 * u.scale;
    let ds = rounded(local - vec2f(0.0, 18.0 * u.scale), c, half, u.radius);
    let a = u.shadow * 0.75 * (1.0 - smoothstep(-blur * 0.4, blur, ds)) * frameAlpha;
    col = mix(col, vec3f(0.0), a);
  }
  // the recording, through the camera, with a one-pixel soft edge
  let inside = clamp(0.5 - d / fw, 0.0, 1.0) * frameAlpha;
  let uv = clamp(raw, vec2f(0.0), vec2f(1.0));
  // a transition at a join: the frame held from before the cut (A) and this one (B), as its kind says
  // (TRANS_KINDS: 1 dissolve, 2 push, 3 zoom through, 4 card, 5 wipe)
  let tk = u.trans.x;
  let tl = u.trans.y;
  let tp = smoothstep(0.0, 1.0, tl);
  var uvA = uv;
  var uvB = uv;
  var useA = 0.0;
  // the content smeared over the shutter: along a direction (push) or toward the middle (zoom)
  var smear = vec2f(0.0);
  var radial = 0.0;
  if (tk > 0.5) {
    useA = 1.0 - tp;
    if (tk > 1.5 && tk < 2.5) {
      // push: B pushes A out to the left, eased, smeared by its own speed (6t(1 − t) of smoothstep)
      let speed = 6.0 * tl * (1.0 - tl);
      if (uv.x < 1.0 - tp) {
        uvA = vec2f(uv.x + tp, uv.y);
        useA = 1.0;
      } else {
        uvB = vec2f(uv.x - (1.0 - tp), uv.y);
        useA = 0.0;
      }
      smear = vec2f(speed * 0.05, 0.0);
    } else if (tk > 2.5 && tk < 3.5) {
      // zoom through: A rushes into its middle, B comes out of its own; the change in the middle
      let za = 1.0 + 1.6 * tl * tl;
      let zb = 1.0 + 1.6 * (1.0 - tl) * (1.0 - tl);
      uvA = vec2f(0.5) + (uv - vec2f(0.5)) / za;
      uvB = vec2f(0.5) + (uv - vec2f(0.5)) / zb;
      useA = 1.0 - smoothstep(0.42, 0.58, tl);
      radial = 0.3 * sin(3.14159 * tl);
    } else if (tk > 3.5 && tk < 4.5) {
      // card: the frame itself moves (the scene); A on the first half, B on the second
      useA = select(0.0, 1.0, tl < 0.5);
    } else if (tk > 4.5) {
      // wipe: a soft edge sweeping across from the left, a little slanted
      let edge = uv.x * 0.86 + uv.y * 0.14;
      let front = mix(-0.12, 1.12, tp);
      useA = smoothstep(front - 0.07, front + 0.07, edge);
    }
  }
  // the motion blur: the picture taken along the camera's way over the shutter (one step when it stands)
  let moving = length(smear) > 0.001 || radial > 0.001;
  let n = max(select(1, 11, moving), i32(u.steps));
  var v = vec3f(0.0);
  var va = vec3f(0.0);
  for (var i = 0; i < n; i++) {
    let k = (f32(i) + 0.5) / f32(n);
    let cr = mix(u.cropBefore, u.crop, k);
    let o = k - 0.5;
    let pb = clamp(vec2f(0.5) + (uvB - vec2f(0.5)) * (1.0 + radial * o) + smear * o, vec2f(0.0), vec2f(1.0));
    let pa = clamp(vec2f(0.5) + (uvA - vec2f(0.5)) * (1.0 + radial * o) + smear * o, vec2f(0.0), vec2f(1.0));
    v += textureSampleBaseClampToEdge(vid, samp, hide(cr.xy + pb * cr.zw)).rgb;
    va += textureSampleLevel(heldTex, samp, u.cropA.xy + pa * u.cropA.zw, 0.0).rgb;
  }
  v = mix(v / f32(n), va / f32(n), select(0.0, useA, tk > 0.5));
  // the colour filter (an identity matrix when there is none)
  v = clamp(vec3f(dot(u.fm0.xyz, v) + u.fm0.w, dot(u.fm1.xyz, v) + u.fm1.w, dot(u.fm2.xyz, v) + u.fm2.w), vec3f(0.0), vec3f(1.0));
  col = mix(col, v, inside);
  return vec4f(col, 1.0);
}
`;

const SPRITES = /* wgsl */ `
struct S { size: vec2f, pad: vec2f };
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var atlas: texture_2d<f32>;

struct In {
  @location(0) rect: vec4f,
  @location(1) uv: vec4f,
  @location(2) misc: vec4f,
};
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) local: vec2f,
  @location(2) misc: vec4f,
};

@vertex fn vs(@builtin(vertex_index) i: u32, inst: In) -> Out {
  var corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let k = corners[i];
  let px = inst.rect.xy + k * inst.rect.zw;
  var o: Out;
  o.pos = vec4f(px / s.size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  o.uv = mix(inst.uv.xy, inst.uv.zw, k);
  o.local = k * 2.0 - 1.0;
  o.misc = inst.misc;
  return o;
}

@fragment fn fs(o: Out) -> @location(0) vec4f {
  let alpha = o.misc.x;
  // sampled and measured before the branch (both need uniform control flow)
  let t = textureSample(atlas, samp, o.uv);
  let r = length(o.local);
  let aa = max(fwidth(r), 0.001);
  if (o.misc.y > 1.5) {
    // the cursor's halo: a soft apricot disc, 38 % at its middle (premultiplied)
    let a = (1.0 - smoothstep(0.35, 1.0, r)) * 0.38 * alpha;
    return vec4f(vec3f(0.878, 0.616, 0.412) * a, a);
  }
  if (o.misc.y > 0.5) {
    // a click ring: paper 18 % inside, a paper line at the edge (premultiplied)
    let fill = (1.0 - smoothstep(1.0 - aa, 1.0, r)) * 0.18;
    let line = smoothstep(0.86 - aa, 0.86, r) * (1.0 - smoothstep(1.0 - aa, 1.0, r)) * 0.9;
    let a = max(fill, line) * alpha;
    return vec4f(vec3f(0.929, 0.91, 0.882) * a, a);
  }
  return vec4f(t.rgb * t.a, t.a) * alpha;
}
`;

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
export { hex };

/** The atlas: 1024 × 1024, cells of 128. */
export const ATLAS = 1024;
export const CELL = 128;

interface Parts {
  device: GPUDevice;
  format: GPUTextureFormat;
  main: GPURenderPipeline;
  sprites: GPURenderPipeline;
  sampler: GPUSampler;
  ubo: GPUBuffer;
  subo: GPUBuffer;
  inst: GPUBuffer;
  atlas: GPUTexture;
  bgTex: GPUTexture;
}

export class Renderer {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  private main: GPURenderPipeline;
  private sprites: GPURenderPipeline;
  private sampler: GPUSampler;
  private ubo: GPUBuffer;
  private subo: GPUBuffer;
  private inst: GPUBuffer;
  private atlas: GPUTexture;
  private bgTex: GPUTexture;
  /** The 2D layer (scene.layer): its canvas, its texture, its one sprite. */
  private layerCanvas: OffscreenCanvas | null = null;
  private layerTex: GPUTexture | null = null;
  private layerInst: GPUBuffer;

  private constructor(p: Parts) {
    this.device = p.device;
    this.format = p.format;
    this.main = p.main;
    this.sprites = p.sprites;
    this.sampler = p.sampler;
    this.ubo = p.ubo;
    this.subo = p.subo;
    this.inst = p.inst;
    this.atlas = p.atlas;
    this.bgTex = p.bgTex;
    this.layerInst = p.device.createBuffer({ size: 48, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  }

  /** The 2D layer drawn and copied to its texture (made again when the size changes). */
  private paintLayer(sc: Scene): GPUTexture | null {
    if (!sc.layer) return null;
    const W = Math.max(1, Math.round(sc.W));
    const H = Math.max(1, Math.round(sc.H));
    if (!this.layerCanvas || this.layerCanvas.width !== W || this.layerCanvas.height !== H) {
      this.layerCanvas = new OffscreenCanvas(W, H);
      this.layerTex?.destroy();
      this.layerTex = this.device.createTexture({ size: [W, H], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    }
    const g = this.layerCanvas.getContext("2d");
    if (!g || !this.layerTex) return null;
    g.clearRect(0, 0, W, H);
    g.save();
    sc.layer(g);
    g.restore();
    this.device.queue.copyExternalImageToTexture({ source: this.layerCanvas }, { texture: this.layerTex, premultipliedAlpha: false }, [W, H]);
    return this.layerTex;
  }

  /** The GPU, or null when WebGPU is not here (an old video card or driver). */
  static async create(): Promise<Renderer | null> {
    const gpu = navigator.gpu;
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const format = gpu.getPreferredCanvasFormat();
    const blend = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };
    const mainMod = device.createShaderModule({ code: MAIN });
    const main = device.createRenderPipeline({ layout: "auto", vertex: { module: mainMod, entryPoint: "vs" }, fragment: { module: mainMod, entryPoint: "fs", targets: [{ format }] }, primitive: { topology: "triangle-list" } });
    const spMod = device.createShaderModule({ code: SPRITES });
    const sprites = device.createRenderPipeline({
      layout: "auto",
      vertex: {
        module: spMod,
        entryPoint: "vs",
        buffers: [
          {
            arrayStride: 48,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x4" },
              { shaderLocation: 1, offset: 16, format: "float32x4" },
              { shaderLocation: 2, offset: 32, format: "float32x4" },
            ],
          },
        ],
      },
      fragment: { module: spMod, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-list" },
    });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const ubo = device.createBuffer({ size: 528, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const subo = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const inst = device.createBuffer({ size: 48 * 64, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const atlas = device.createTexture({ size: [ATLAS, ATLAS], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const bgTex = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    return new Renderer({ device, format, main, sprites, sampler, ubo, subo, inst, atlas, bgTex });
  }

  /** A canvas to draw into (the preview's, or the export's offscreen one). */
  attach(canvas: HTMLCanvasElement | OffscreenCanvas): GPUCanvasContext {
    const ctx = canvas.getContext("webgpu");
    if (!ctx) throw new Error("no WebGPU context");
    ctx.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    return ctx;
  }

  /** The cursors' atlas (a 1024 × 1024 picture with cells of 128). */
  setAtlas(source: ImageBitmap | OffscreenCanvas | HTMLCanvasElement): void {
    this.device.queue.copyExternalImageToTexture({ source }, { texture: this.atlas, premultipliedAlpha: false }, [Math.min(ATLAS, source.width), Math.min(ATLAS, source.height)]);
  }

  private bg: Bg = { kind: "color", c: [0.04, 0.04, 0.04] };
  /** The frame before a cut, held for a transition (1 × 1 until one is). */
  private heldTex: GPUTexture | null = null;
  /** The recording moment of the held frame (s), or none. */
  heldAt: number | null = null;

  /** Keeps `src` (the last frame before a cut) for the transition after it. */
  holdFrame(src: VideoFrame | HTMLVideoElement, at: number): void {
    const w = src instanceof VideoFrame ? src.displayWidth : src.videoWidth;
    const h = src instanceof VideoFrame ? src.displayHeight : src.videoHeight;
    if (!w || !h) return;
    if (!this.heldTex || this.heldTex.width !== w || this.heldTex.height !== h) {
      this.heldTex?.destroy();
      this.heldTex = this.device.createTexture({ size: [w, h], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    }
    this.device.queue.copyExternalImageToTexture({ source: src }, { texture: this.heldTex }, [w, h]);
    this.heldAt = at;
  }

  setBackground(bg: Bg): void {
    this.bg = bg;
    if (bg.kind === "image") {
      this.bgTex.destroy();
      this.bgTex = this.device.createTexture({ size: [bg.bitmap.width, bg.bitmap.height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.device.queue.copyExternalImageToTexture({ source: bg.bitmap }, { texture: this.bgTex }, [bg.bitmap.width, bg.bitmap.height]);
    }
  }

  /** `bg` alone (no recording) at `bgT`, as a W × H picture: a swatch. */
  async picture(bg: Bg, W: number, H: number, bgT: number): Promise<globalThis.Blob> {
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("webgpu") as GPUCanvasContext;
    ctx.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    const src = new OffscreenCanvas(2, 2);
    src.getContext("2d")!.fillRect(0, 0, 2, 2);
    const frame = new VideoFrame(src, { timestamp: 0 });
    const keep = this.bg;
    this.bg = bg;
    try {
      // the recording's frame off the picture (as the title cards do)
      this.draw(ctx, frame, {
        W,
        H,
        frame: { x: -10, y: -10, w: 1, h: 1, r: 0 },
        shadow: 0,
        crop: { x: 0, y: 0, w: 1, h: 1 },
        cropBefore: { x: 0, y: 0, w: 1, h: 1 },
        blurSteps: 1,
        hinv: [1, 0, 10, 0, 1, 10, 0, 0, 1],
        blurs: [],
        bgT,
        filter: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
        trans: null,
        sprites: [],
        layer: null,
      });
    } finally {
      this.bg = keep;
      frame.close();
    }
    await this.device.queue.onSubmittedWorkDone();
    return canvas.convertToBlob({ type: "image/png" });
  }

  /** Draws `scene` with the frame `video` into `ctx`. */
  draw(ctx: GPUCanvasContext, video: HTMLVideoElement | VideoFrame, sc: Scene): void {
    const d = this.device;
    const bg = this.bg;
    const u = new Float32Array(132);
    u.set([sc.W, sc.H, bg.kind === "color" ? 0 : bg.kind === "gradient" ? 1 : bg.kind === "image" ? 2 : bg.kind === "live" ? 4 : 3, sc.shadow], 0);
    const c0 = bg.kind === "color" ? bg.c : bg.kind === "gradient" ? bg.a : bg.kind === "mesh" || bg.kind === "live" ? bg.base : [0, 0, 0];
    const c1 = bg.kind === "gradient" ? bg.b : c0;
    u.set([...c0, 1], 4);
    u.set([...c1, 1], 8);
    u.set([sc.frame.x, sc.frame.y, sc.frame.w, sc.frame.h], 12);
    u.set([sc.crop.x, sc.crop.y, sc.crop.w, sc.crop.h], 16);
    if (bg.kind === "image") {
      // cover: the picture fills the frame, centred, cut where it is longer
      const s = Math.max(sc.W / bg.bitmap.width, sc.H / bg.bitmap.height);
      const sx = sc.W / (bg.bitmap.width * s);
      const sy = sc.H / (bg.bitmap.height * s);
      u.set([sx, sy, (1 - sx) / 2, (1 - sy) / 2], 20);
    } else u.set([1, 1, 0, 0], 20);
    u.set([sc.frame.r, sc.H / 1080, sc.blurSteps, Math.min(8, sc.blurs.length)], 24);
    sc.blurs.slice(0, 8).forEach((b, i) => u.set(b, 76 + i * 4));
    u.set([sc.cropBefore.x, sc.cropBefore.y, sc.cropBefore.w, sc.cropBefore.h], 60);
    const hi = sc.hinv;
    u.set([hi[0], hi[1], hi[2], 0], 64);
    u.set([hi[3], hi[4], hi[5], 0], 68);
    u.set([hi[6], hi[7], hi[8], 0], 72);
    if (bg.kind === "mesh") {
      bg.blobs.slice(0, 4).forEach((b, i) => {
        u.set([b.x, b.y, b.r, 0], 28 + i * 4);
        u.set([...b.c, 1], 44 + i * 4);
      });
    }
    if (bg.kind === "live") {
      for (let i = 0; i < 4; i++) u.set([...(bg.pal[i] ?? bg.base), 1], 44 + i * 4);
      u.set([bg.style, sc.bgT, 0, 0], 108);
    }
    const fm = sc.filter.length === 12 ? sc.filter : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    u.set(fm, 112);
    if (sc.trans) {
      u.set([sc.trans.kind, sc.trans.p, sc.trans.fa, 0], 124);
      u.set([sc.trans.crop.x, sc.trans.crop.y, sc.trans.crop.w, sc.trans.crop.h], 128);
    }
    d.queue.writeBuffer(this.ubo, 0, u);
    if (!this.heldTex) this.heldTex = d.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const ext = d.importExternalTexture({ source: video });
    const group = d.createBindGroup({
      layout: this.main.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ubo } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.bgTex.createView() },
        { binding: 3, resource: ext },
        { binding: 4, resource: this.heldTex.createView() },
      ],
    });
    const layerTex = this.paintLayer(sc);
    d.queue.writeBuffer(this.subo, 0, new Float32Array([sc.W, sc.H, 0, 0]));
    const enc = d.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    pass.setPipeline(this.main);
    pass.setBindGroup(0, group);
    pass.draw(3);
    const n = Math.min(64, sc.sprites.length);
    if (n) {
      const data = new Float32Array(n * 12);
      sc.sprites.slice(0, n).forEach((sp, i) => {
        data.set([sp.x, sp.y, sp.w, sp.h, ...(sp.uv ?? [0, 0, 0, 0]), sp.alpha, sp.halo ? 2 : sp.ring ? 1 : 0, 0, 0], i * 12);
      });
      d.queue.writeBuffer(this.inst, 0, data);
      const sg = d.createBindGroup({
        layout: this.sprites.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.subo } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.atlas.createView() },
        ],
      });
      pass.setPipeline(this.sprites);
      pass.setBindGroup(0, sg);
      pass.setVertexBuffer(0, this.inst);
      pass.draw(6, n);
    }
    if (layerTex) {
      // the layer: one sprite over the whole frame
      d.queue.writeBuffer(this.layerInst, 0, new Float32Array([0, 0, sc.W, sc.H, 0, 0, 1, 1, 1, 0, 0, 0]));
      const lg = d.createBindGroup({
        layout: this.sprites.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.subo } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: layerTex.createView() },
        ],
      });
      pass.setPipeline(this.sprites);
      pass.setBindGroup(0, lg);
      pass.setVertexBuffer(0, this.layerInst);
      pass.draw(6, 1);
    }
    pass.end();
    d.queue.submit([enc.finish()]);
  }
}
