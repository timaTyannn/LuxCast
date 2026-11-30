/**
 * The editor's model, without the DOM or the GPU: the project (what `project.json` holds), the
 * timeline with its cuts (recording time ↔ video time), the auto-zoom planner, the camera at any
 * moment, the cursor's smoothed path, its shape and its clicks. The preview and the export both ask
 * these functions, so the file is what the preview shows.
 *
 * The auto-zoom planner and the zoom's and cursor's motion follow OpenScreen
 * (src/lib/ai-edition/timeline/zoom-suggestions.ts, crates/compositor/src/regions.rs and cursor.rs,
 * MIT; see THIRD-PARTY-NOTICES.md), written anew here.
 */

// ---------------------------------------------------------------- the recording's files

export interface Meta {
  id: string;
  name: string;
  created: number;
  source: string;
  w: number;
  h: number;
  fps: number;
  duration_ms: number;
  system_audio: boolean;
  mic: boolean;
  /** The camera recorded beside it (`camera.mp4`), its picture starting at this recording time. */
  camera?: boolean;
  camera_start_ms?: number;
}

export interface CursorShape {
  kind: string;
  file: string;
  w: number;
  h: number;
  hx: number;
  hy: number;
}

/** `cursor.json` (src-tauri/src/capture/cursor.rs). */
export interface CursorLog {
  version: number;
  w: number;
  h: number;
  /** [ms, x, y] */
  moves: Array<[number, number, number]>;
  /** [ms, x, y, button 0 left / 1 right / 2 middle, held ms] */
  clicks: Array<[number, number, number, number, number]>;
  /** [ms, shape index or -1 hidden] */
  shapes: Array<[number, number]>;
  kinds: CursorShape[];
  /** Shortcuts and special keys: [ms, virtual key, modifiers (1 Ctrl, 2 Alt, 4 Shift, 8 Win)]. */
  keys?: Array<[number, number, number]>;
}

// ---------------------------------------------------------------- the project

/** A zoom on the timeline: recording seconds, its depth and where it looks. */
export interface Zoom {
  id: number;
  t0: number;
  t1: number;
  /** 1.25 … 3 */
  z: number;
  /** The centre (recording px), or follow the cursor. */
  cx: number;
  cy: number;
  follow: boolean;
  /** Made by the planner (and redone when it runs again) or by hand. */
  auto: boolean;
}

/** A piece cut out of the recording (recording seconds). */
export interface Cut {
  id: number;
  t0: number;
  t1: number;
  /** The transition at this join, when not the look's own. */
  trans?: TransKind;
}

/** How one piece goes into the next where something was cut out (the order is the shader's). */
export type TransKind = "none" | "fade" | "slide" | "zoom" | "card" | "wipe";
export const TRANS_KINDS: TransKind[] = ["none", "fade", "slide", "zoom", "card", "wipe"];

/** A transition's name from anything saved: 0.7's «blur» and «flash» became a push and a dissolve. */
export function transKindOf(v: unknown): TransKind | null {
  if (v === "blur") return "slide";
  if (v === "flash") return "fade";
  return TRANS_KINDS.includes(v as TransKind) ? (v as TransKind) : null;
}

/** A stretch of the recording played faster or slower (recording seconds). */
export interface Speed {
  id: number;
  t0: number;
  t1: number;
  /** One of [`SPEEDS`]. */
  rate: number;
}

export const SPEEDS = [0.25, 0.5, 0.75, 1.5, 2, 3, 4];

export type NoteKind = "text" | "arrow" | "box" | "blur";
export const NOTE_COLORS = { paper: "#EDE8E1", apricot: "#E09D69", red: "#E2574C", ink: "#0B0B0B" } as const;
export type NoteColor = keyof typeof NOTE_COLORS;

/**
 * A note on the picture for a while (recording seconds), placed in recording px so it stays on what it
 * points at when the camera zooms: a text (centred on x, y), an arrow (from x, y to x2, y2) or a box
 * (x, y to x2, y2).
 */
export interface Note {
  id: number;
  t0: number;
  t1: number;
  kind: NoteKind;
  x: number;
  y: number;
  x2: number;
  y2: number;
  text: string;
  color: NoteColor;
  /** The text's height, recording px. */
  size: number;
}

export type CamCorner = "tl" | "tr" | "bl" | "br";

/** A title card before or after the recording: a title, a line under it, how long (s). */
export interface Card {
  title: string;
  sub: string;
  dur: number;
}

/** A subtitle line: from, to (recording seconds), what is said. */
export interface Sub {
  id: number;
  t0: number;
  t1: number;
  text: string;
}

/**
 * Narration recorded in the editor: `voice-<n>.wav`, starting with the recording's moment `t0` and
 * playing at its own pace (as long as it was spoken: `t1` − `t0` of the recording when it was made).
 */
export interface Voice {
  id: number;
  t0: number;
  t1: number;
  file: string;
}

/** Looks that come with LuxCast (a preset is a part of the look, laid over the current one). */
export const BUILTIN_PRESETS: Array<{ id: string; ru: string; en: string; style: Partial<Look> }> = [
  { id: "lux", ru: "Lux", en: "Lux", style: { bg: "mesh:aurora", padding: 0.08, radius: 16, shadow: 0.6, cursorSize: 1.4, cursorSmooth: 0.5, motionBlur: 0.5, aspect: "auto" } },
  { id: "clean", ru: "Без рамки", en: "No frame", style: { bg: "color:black", padding: 0, radius: 0, shadow: 0, motionBlur: 0.3 } },
  { id: "talk", ru: "Презентация", en: "Presentation", style: { bg: "gradient:dusk", padding: 0.1, radius: 20, shadow: 0.8, aspect: "16:9", zoomDepth: 1.5, tilt: 0.45 } },
  { id: "reels", ru: "Соцсети 9:16", en: "Social 9:16", style: { bg: "mesh:neon", padding: 0.05, radius: 24, aspect: "9:16", zoomDepth: 2.2, cursorSize: 1.8, motionBlur: 0.6 } },
];

export type Aspect = "auto" | "16:9" | "9:16" | "1:1" | "4:3";

/** A part of the recording, recording px: the crop, or all of it. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Look {
  /** `color:<id>` | `gradient:<id>` | `mesh:<id>` | `live:<id>` | `image:<library name>` */
  bg: string;
  /** Which way the 3D tilt turns the frame (TILT_MODES); «follow»: toward the cursor. */
  tiltMode: TiltMode;
  /** How fast a live background moves: 0 (still) … 1. */
  bgMotion: number;
  /** The transition at every join (a cut's own one wins) and how long it takes, s. */
  trans: TransKind;
  transDur: number;
  /** The background's colours changed by hand: hex without «#», comma-separated, in the order
   *  colorsOf gives (a live one: base and four; a mesh: base and four; a gradient: two; a colour: one);
   *  empty: the background's own. */
  bgColors: string;
  /** The recording's colour filter (FILTERS) and how much of it: 0 … 1. */
  filter: string;
  filterAmount: number;
  /** Around the recording, a share of the frame's shorter side: 0 … 0.2. */
  padding: number;
  /** Corner radius, px at 1080 p. */
  radius: number;
  /** 0 … 1 */
  shadow: number;
  /** × the real cursor's size: 0.5 … 3. */
  cursorSize: number;
  /** 0 (as recorded) … 1 (very smooth). */
  cursorSmooth: number;
  cursorShow: boolean;
  /** Hidden after 1.5 s without moving. */
  cursorHide: boolean;
  clickRing: boolean;
  clickBounce: boolean;
  /** The planner's depth for new auto zooms. */
  zoomDepth: number;
  aspect: Aspect;
  /** Motion blur while the camera moves: the shutter, a share of a frame (0 … 1; 0 is none). */
  motionBlur: number;
  /** The camera (webcam) recorded with it: shown, in which corner, how big (a share of the frame's height), round or not. */
  camShow: boolean;
  camCorner: CamCorner;
  camSize: number;
  camRound: boolean;
  /** The frame turned in 3D, as if seen from the side: 0 (flat) … 1. */
  tilt: number;
  /** The subtitles drawn into the video, their height (a share of the frame's), at the bottom or the top. */
  subShow: boolean;
  subSize: number;
  subPos: "bottom" | "top";
  /** The shortcuts pressed shown as keycaps for a moment. */
  keysShow: boolean;
  /** A soft apricot circle under the cursor. */
  cursorHalo: boolean;
}

export interface Project {
  version: 1;
  name: string;
  look: Look;
  zooms: Zoom[];
  cuts: Cut[];
  /** The planner ran on this recording (it runs once by itself; later only on «Auto-zoom again»). */
  autoDone: boolean;
  volume: { system: number; mic: number; voice: number };
  /** The part of the recording kept (recording px), or none: all of it. */
  crop: Area | null;
  speeds: Speed[];
  notes: Note[];
  voices: Voice[];
  subtitles: Sub[];
  intro: Card | null;
  outro: Card | null;
  /** The microphone and the narration played from their cleaned (denoised) files. */
  clean: boolean;
  /** Where the spotlight dims the rest of the picture around the cursor (recording time). */
  spots: Spot[];
  /** Music under the whole video (title cards too). */
  music: Music | null;
}

/** The music: a file in the recording's folder and how it plays under the video. */
export interface Music {
  file: string;
  name: string;
  /** Its length, s. */
  dur: number;
  /** 0 … 1 */
  volume: number;
  /** How much quieter while someone speaks: 0 … 0.9. */
  duck: number;
  fadeIn: number;
  fadeOut: number;
  /** Seconds into the music where the video starts. */
  offset: number;
  /** The music list's track it was made from (none for a file of one's own). */
  src?: string;
}

export function musicOf(raw: unknown): Music | null {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  if (!r || typeof r.file !== "string" || !/^music-\d{1,20}\.wav$/.test(r.file)) return null;
  return {
    file: r.file,
    name: typeof r.name === "string" ? r.name.slice(0, 80) : "",
    dur: num(r.dur, 0, 0, 36_000),
    volume: num(r.volume, 0.35, 0, 1),
    duck: num(r.duck, 0.6, 0, 0.9),
    fadeIn: num(r.fadeIn, 1, 0, 10),
    fadeOut: num(r.fadeOut, 2.5, 0, 15),
    offset: num(r.offset, 0, 0, 36_000),
    ...(typeof r.src === "string" && /^[\w-]{1,40}$/.test(r.src) ? { src: r.src } : {}),
  };
}

/** The music's loudness at video moment `vt` of `total` s, before ducking: its volume through the fades. */
export function musicGain(m: Music, vt: number, total: number): number {
  let g = m.volume;
  if (m.fadeIn > 0) g *= Math.min(1, Math.max(0, vt / m.fadeIn));
  if (m.fadeOut > 0) g *= Math.min(1, Math.max(0, (total - vt) / m.fadeOut));
  return g;
}

/** A stretch with the spotlight on: the rest of the picture dimmed by `amount` (0.1 … 1). */
export interface Spot {
  id: number;
  t0: number;
  t1: number;
  amount: number;
}

/** The spotlight's strength at `t` (recording s): its stretch's, faded in and out over 0.25 s. */
export function spotAt(spots: Spot[], t: number): number {
  let a = 0;
  for (const s of spots) {
    if (t < s.t0 || t > s.t1) continue;
    a = Math.max(a, s.amount * Math.min(1, (t - s.t0) / 0.25, (s.t1 - t) / 0.25));
  }
  return a;
}

/** Spots from anything saved; an old look's spotlight (a slider for the whole video) becomes one spot. */
export function spotsOf(raw: unknown, oldLook: unknown, dur: number): Spot[] {
  if (Array.isArray(raw)) {
    return (raw as Spot[])
      .filter((s) => s && Number.isFinite(s.t0) && Number.isFinite(s.t1) && s.t1 > s.t0)
      .map((s, i) => ({ id: Number.isFinite(s.id) ? s.id : i + 1, t0: clamp(s.t0, 0, dur), t1: clamp(s.t1, 0, dur), amount: num(s.amount, 0.6, 0.1, 1) }))
      .filter((s) => s.t1 - s.t0 >= 0.2)
      .sort((a, b) => a.t0 - b.t0);
  }
  const old = (oldLook && typeof oldLook === "object" ? (oldLook as Record<string, unknown>).spotlight : 0) as number;
  return typeof old === "number" && old > 0.01 ? [{ id: 1, t0: 0, t1: dur, amount: clamp(old, 0.1, 1) }] : [];
}

/** The subtitles' usual size: a share of the frame's height (100 % in the editor). */
export const SUB_BASE = 0.042;

export const DEFAULT_LOOK: Look = {
  bg: "mesh:aurora",
  bgMotion: 0.4,
  trans: "none",
  transDur: 0.5,
  bgColors: "",
  tiltMode: "right",
  filter: "none",
  filterAmount: 1,
  padding: 0.08,
  radius: 16,
  shadow: 0.6,
  cursorSize: 1.4,
  cursorSmooth: 0.5,
  cursorShow: true,
  cursorHide: false,
  clickRing: true,
  clickBounce: true,
  zoomDepth: 1.5,
  aspect: "auto",
  motionBlur: 0.5,
  camShow: true,
  camCorner: "br",
  camSize: 0.26,
  camRound: true,
  tilt: 0,
  subShow: true,
  subSize: 0.042,
  subPos: "bottom",
  keysShow: true,
  cursorHalo: false,
};

/** The look's keys the settings keep as «the last style» (simple values only). */
export const STYLE_KEYS: Array<keyof Look> = ["bg", "padding", "radius", "shadow", "cursorSize", "cursorSmooth", "cursorShow", "cursorHide", "clickRing", "clickBounce", "zoomDepth", "aspect", "motionBlur", "camShow", "camCorner", "camSize", "camRound", "tilt", "subShow", "subSize", "subPos", "keysShow", "cursorHalo", "bgMotion", "bgColors", "filter", "filterAmount", "tiltMode", "trans", "transDur"];

const clamp = (v: number, a: number, b: number): number => Math.min(Math.max(v, a), b);
const num = (v: unknown, d: number, a: number, b: number): number => (typeof v === "number" && Number.isFinite(v) ? clamp(v, a, b) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);

/** A look from anything (a saved project, the settings' style): unknown values fall back. */
export function lookOf(raw: unknown): Look {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_LOOK;
  const bg = typeof r.bg === "string" && /^(color|gradient|image|mesh|live):[\w.-]{1,40}$/.test(r.bg) ? r.bg : d.bg;
  const aspect = (["auto", "16:9", "9:16", "1:1", "4:3"] as Aspect[]).includes(r.aspect as Aspect) ? (r.aspect as Aspect) : d.aspect;
  return {
    bg,
    bgMotion: num(r.bgMotion, d.bgMotion, 0, 1),
    trans: transKindOf(r.trans) ?? d.trans,
    transDur: num(r.transDur, d.transDur, 0.2, 1.5),
    tiltMode: TILT_MODES.includes(r.tiltMode as TiltMode) ? (r.tiltMode as TiltMode) : d.tiltMode,
    bgColors: typeof r.bgColors === "string" && /^[0-9a-f]{6}(,[0-9a-f]{6}){0,4}$/i.test(r.bgColors) ? r.bgColors.toLowerCase() : "",
    filter: typeof r.filter === "string" && FILTERS.some((f) => f.id === r.filter) ? r.filter : d.filter,
    filterAmount: num(r.filterAmount, d.filterAmount, 0, 1),
    padding: num(r.padding, d.padding, 0, 0.2),
    radius: num(r.radius, d.radius, 0, 48),
    shadow: num(r.shadow, d.shadow, 0, 1),
    cursorSize: num(r.cursorSize, d.cursorSize, 0.5, 3),
    cursorSmooth: num(r.cursorSmooth, d.cursorSmooth, 0, 1),
    cursorShow: bool(r.cursorShow, d.cursorShow),
    cursorHide: bool(r.cursorHide, d.cursorHide),
    clickRing: bool(r.clickRing, d.clickRing),
    clickBounce: bool(r.clickBounce, d.clickBounce),
    zoomDepth: num(r.zoomDepth, d.zoomDepth, 1.1, 3),
    aspect,
    motionBlur: num(r.motionBlur, d.motionBlur, 0, 1),
    camShow: bool(r.camShow, d.camShow),
    camCorner: (["tl", "tr", "bl", "br"] as CamCorner[]).includes(r.camCorner as CamCorner) ? (r.camCorner as CamCorner) : d.camCorner,
    camSize: num(r.camSize, d.camSize, 0.12, 0.5),
    camRound: bool(r.camRound, d.camRound),
    tilt: num(r.tilt, d.tilt, 0, 1),
    subShow: bool(r.subShow, d.subShow),
    subSize: num(r.subSize, d.subSize, SUB_BASE * 0.4, SUB_BASE * 2.6),
    subPos: r.subPos === "top" ? "top" : "bottom",
    keysShow: bool(r.keysShow, d.keysShow),
    cursorHalo: bool(r.cursorHalo, d.cursorHalo),
  };
}

/** A colour filter for the recording: saturation, contrast, a tint (× R, G, B) and a lift of the blacks. */
export interface Filter {
  id: string;
  ru: string;
  en: string;
  sat: number;
  con: number;
  tint: [number, number, number];
  lift: number;
}

export const FILTERS: Filter[] = [
  { id: "none", ru: "Без фильтра", en: "None", sat: 1, con: 1, tint: [1, 1, 1], lift: 0 },
  { id: "vivid", ru: "Сочный", en: "Vivid", sat: 1.35, con: 1.08, tint: [1, 1, 1], lift: 0 },
  { id: "warm", ru: "Тёплый", en: "Warm", sat: 1.05, con: 1.02, tint: [1.07, 1.01, 0.88], lift: 0 },
  { id: "cool", ru: "Холодный", en: "Cool", sat: 1, con: 1.02, tint: [0.9, 0.99, 1.1], lift: 0 },
  { id: "film", ru: "Плёнка", en: "Film", sat: 0.85, con: 1.06, tint: [1.04, 1, 0.92], lift: 0.035 },
  { id: "fade", ru: "Выцветший", en: "Faded", sat: 0.75, con: 0.84, tint: [1, 1, 1], lift: 0.06 },
  { id: "mono", ru: "Ч/б", en: "Mono", sat: 0, con: 1.05, tint: [1, 1, 1], lift: 0 },
  { id: "noir", ru: "Нуар", en: "Noir", sat: 0, con: 1.4, tint: [1, 1, 1], lift: -0.02 },
  { id: "night", ru: "Ночь", en: "Night", sat: 0.8, con: 1.15, tint: [0.82, 0.92, 1.12], lift: -0.03 },
];

/** A 3 × 4 colour matrix, row by row (r, g, b, offset): out = M · rgb + offset. */
export type ColorMatrix = number[];
export const IDENTITY_MATRIX: ColorMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** `a` after `b`. */
function after(a: ColorMatrix, b: ColorMatrix): ColorMatrix {
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out.push(a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j]);
    out.push(a[i * 4] * b[3] + a[i * 4 + 1] * b[7] + a[i * 4 + 2] * b[11] + a[i * 4 + 3]);
  }
  return out;
}

/** A filter at `amount` (0 … 1) as a colour matrix. */
export function filterMatrix(id: string, amount: number): ColorMatrix {
  const f = FILTERS.find((x) => x.id === id);
  if (!f || f.id === "none" || amount <= 0) return [...IDENTITY_MATRIX];
  const [lr, lg, lb] = [0.2126, 0.7152, 0.0722];
  const s = f.sat;
  const sat: ColorMatrix = [lr * (1 - s) + s, lg * (1 - s), lb * (1 - s), 0, lr * (1 - s), lg * (1 - s) + s, lb * (1 - s), 0, lr * (1 - s), lg * (1 - s), lb * (1 - s) + s, 0];
  const tint: ColorMatrix = [f.tint[0], 0, 0, 0, 0, f.tint[1], 0, 0, 0, 0, f.tint[2], 0];
  const c = f.con;
  const con: ColorMatrix = [c, 0, 0, (1 - c) * 0.5 + f.lift, 0, c, 0, (1 - c) * 0.5 + f.lift, 0, 0, c, (1 - c) * 0.5 + f.lift];
  const full = after(con, after(tint, sat));
  const a = Math.min(1, amount);
  return full.map((v, i) => IDENTITY_MATRIX[i] + (v - IDENTITY_MATRIX[i]) * a);
}

const KEY_NAMES: Record<number, string> = {
  0x08: "BACKSPACE", 0x09: "TAB", 0x0d: "ENTER", 0x1b: "ESC", 0x20: "SPACE", 0x21: "PGUP", 0x22: "PGDN", 0x23: "END", 0x24: "HOME",
  0x25: "←", 0x26: "↑", 0x27: "→", 0x28: "↓", 0x2c: "PRTSC", 0x2d: "INS", 0x2e: "DEL",
  0xba: ";", 0xbb: "=", 0xbc: ",", 0xbd: "-", 0xbe: ".", 0xbf: "/", 0xc0: "`", 0xdb: "[", 0xdc: "\\", 0xdd: "]", 0xde: "'",
};

/** A key press as the keycaps it shows: the modifiers, then the key. */
export function keyCaps(vk: number, mods: number): string[] {
  const caps: string[] = [];
  if (mods & 1) caps.push("CTRL");
  if (mods & 8) caps.push("WIN");
  if (mods & 2) caps.push("ALT");
  if (mods & 4) caps.push("SHIFT");
  let name = KEY_NAMES[vk];
  if (!name && ((vk >= 0x30 && vk <= 0x39) || (vk >= 0x41 && vk <= 0x5a))) name = String.fromCharCode(vk);
  if (!name && vk >= 0x70 && vk <= 0x87) name = `F${vk - 0x6f}`;
  if (!name && vk >= 0x60 && vk <= 0x69) name = `NUM${vk - 0x60}`;
  caps.push(name ?? `#${vk}`);
  return caps;
}

/** The key shown at recording ms `ms`: the last press within 1.4 s, and how it shows (fading out at the end). */
export function keyAt(log: CursorLog, ms: number): { caps: string[]; alpha: number } | null {
  const keys = log.keys ?? [];
  for (let i = keys.length - 1; i >= 0; i--) {
    const age = ms - keys[i][0];
    if (age < 0) continue;
    if (age > 1400) return null;
    return { caps: keyCaps(keys[i][1], keys[i][2]), alpha: Math.min(1, age / 80, (1400 - age) / 300) };
  }
  return null;
}

/** SubRip text of the subtitles on the video's time (the cuts left out, the speeds applied); lines inside a cut go. */
export function srtOf(p: { subtitles: Sub[]; cuts: Cut[]; speeds: Speed[] }, dur: number, lead = 0): string {
  const stamp = (s: number): string => {
    const ms = Math.max(0, Math.round(s * 1000));
    const p2 = (n: number, w = 2): string => String(n).padStart(w, "0");
    return `${p2(Math.floor(ms / 3_600_000))}:${p2(Math.floor(ms / 60_000) % 60)}:${p2(Math.floor(ms / 1000) % 60)},${p2(ms % 1000, 3)}`;
  };
  const lines = [...p.subtitles]
    .sort((a, b) => a.t0 - b.t0)
    .map((s) => ({ a: lead + toVideo(s.t0, p.cuts, dur, p.speeds), b: lead + toVideo(s.t1, p.cuts, dur, p.speeds), text: s.text.trim() }))
    .filter((l) => l.text && l.b - l.a >= 0.2);
  return lines.map((l, i) => `${i + 1}\n${stamp(l.a)} --> ${stamp(l.b)}\n${l.text}\n`).join("\n");
}

/**
 * The recording as it was captured, for «Without editing»: no background, frame, zoom, cuts, speed,
 * notes, subtitles, spotlight, music, title cards, narration, filter, transition or tilt; the cursor at
 * its own size, where it was, unsmoothed; the PC's sound and the microphone as recorded.
 */
export function plainProject(p: Project): Project {
  return {
    ...p,
    look: {
      ...DEFAULT_LOOK,
      bg: "color:black",
      padding: 0,
      radius: 0,
      shadow: 0,
      cursorSize: 1,
      cursorSmooth: 0,
      cursorShow: true,
      cursorHide: false,
      clickRing: false,
      clickBounce: false,
      cursorHalo: false,
      aspect: "auto",
      motionBlur: 0,
      camShow: false,
      tilt: 0,
      subShow: false,
      keysShow: false,
      filter: "none",
      trans: "none",
      bgMotion: 0,
    },
    zooms: [],
    cuts: [],
    speeds: [],
    notes: [],
    voices: [],
    subtitles: [],
    spots: [],
    intro: null,
    outro: null,
    music: null,
    crop: null,
    clean: false,
    volume: { system: 1, mic: 1, voice: 0 },
  };
}

// ---------------------------------------------------------------- the subtitles' layout

/** Short words that must not end a line (prepositions, conjunctions): they go with the next word. */
const GLUE_NEXT = new Set(["в", "во", "к", "ко", "с", "со", "у", "о", "об", "обо", "от", "до", "на", "по", "за", "из", "изо", "без", "для", "под", "над", "при", "про", "и", "а", "но", "да", "или", "не", "ни", "a", "an", "the", "to", "of", "in", "on", "at", "by", "and", "or", "for", "with"]);
/** Particles that stay with the word before them. */
const GLUE_PREV = new Set(["же", "ж", "ли", "ль", "бы", "б"]);

/**
 * A subtitle paragraph's words as they may be broken: short words joined (a no-break space) to the
 * next one, particles and a dash to the one before, so no line ends on «в» or starts with «—».
 */
export function subWords(par: string): string[] {
  const out: string[] = [];
  let carry = "";
  for (const w of par.split(/\s+/).filter(Boolean)) {
    const bare = w.toLowerCase().replace(/[«»"'„“”(),.!?:;…]/g, "");
    if (!carry && out.length && (GLUE_PREV.has(bare) || /^[—–-]+$/.test(w))) {
      out[out.length - 1] += `\u00a0${w}`;
      continue;
    }
    const word = carry ? `${carry}\u00a0${w}` : w;
    carry = "";
    if (GLUE_NEXT.has(bare)) carry = word;
    else out.push(word);
  }
  if (carry) {
    if (out.length) out[out.length - 1] += `\u00a0${carry}`;
    else out.push(carry);
  }
  return out;
}

/**
 * A subtitle's text as lines no wider than `max` (`measure` gives a string's width): line breaks typed
 * by hand kept, each paragraph in as few lines as it needs and those lines as even as they go.
 */
export function layoutSub(text: string, measure: (s: string) => number, max: number): string[] {
  const lines: string[] = [];
  for (const par of text.split("\n")) {
    const words = subWords(par);
    if (!words.length) continue;
    const wrap = (w: number): string[] => {
      const ls: string[] = [];
      let line = "";
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (line && measure(next) > w) {
          ls.push(line);
          line = word;
        } else line = next;
      }
      if (line) ls.push(line);
      return ls;
    };
    const n = wrap(max).length;
    // the narrowest width that still needs no more lines: the lines come out even
    let lo = Math.max(...words.map(measure));
    let hi = max;
    if (n > 1 && lo < hi) {
      for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        if (wrap(mid).length <= n) hi = mid;
        else lo = mid;
      }
    }
    lines.push(...wrap(n > 1 ? hi : max));
  }
  return lines;
}

/** A title card from anything: a title of at most 120 characters, 1 … 8 s; none when it cannot be one. */
export function cardOf(raw: unknown): Card | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.title !== "string") return null;
  return { title: r.title.slice(0, 120), sub: typeof r.sub === "string" ? r.sub.slice(0, 200) : "", dur: num(r.dur, 2.5, 1, 8) };
}

/**
 * The dead stretches of a recording: quiet (the sound under its floor + 8 dB, and under −30 dBFS) and
 * nothing done (no click, no key, the cursor moving less than 8 px in 50 ms), at least `min` s, each
 * kept `pad` s short at both ends, outside the cuts already made. `levels`: dBFS every 50 ms.
 */
export function findPauses(levels: number[], log: CursorLog, dur: number, cuts: Cut[] = [], min = 1.5, pad = 0.3): Array<[number, number]> {
  const n = Math.min(levels.length, Math.ceil(dur * 20));
  if (!n) return [];
  const sorted = levels.slice(0, n).sort((a, b) => a - b);
  const floor = sorted[Math.floor(n * 0.2)];
  const quietBelow = Math.min(-30, Math.max(floor + 8, -55));
  // what was done, frame by frame (50 ms)
  const busy = new Uint8Array(n);
  const mark = (ms: number, spread: number): void => {
    for (let f = Math.max(0, Math.floor((ms - spread) / 50)); f <= Math.min(n - 1, Math.floor((ms + spread) / 50)); f++) busy[f] = 1;
  };
  for (const c of log.clicks) mark(c[0] + c[4] / 2, 300 + c[4] / 2);
  for (const k of log.keys ?? []) mark(k[0], 300);
  const moves = log.moves;
  for (let i = 1; i < moves.length; i++) {
    const [t0, x0, y0] = moves[i - 1];
    const [t1, x1, y1] = moves[i];
    // fast enough to count as showing something: 8 px in 50 ms
    if (Math.hypot(x1 - x0, y1 - y0) / Math.max(1, t1 - t0) > 8 / 50) mark((t0 + t1) / 2, 100);
  }
  const out: Array<[number, number]> = [];
  let start = -1;
  for (let f = 0; f <= n; f++) {
    const dead = f < n && levels[f] < quietBelow && !busy[f];
    if (dead && start < 0) start = f;
    if (!dead && start >= 0) {
      const a = start * 0.05 + pad;
      const b = Math.min(dur, f * 0.05) - pad;
      if (b - a >= Math.max(0.3, min - 2 * pad)) out.push([a, b]);
      start = -1;
    }
  }
  // outside what is already cut
  const kept: Array<[number, number]> = [];
  for (const [a, b] of out) {
    let pieces: Array<[number, number]> = [[a, b]];
    for (const c of cuts) pieces = pieces.flatMap(([x, y]): Array<[number, number]> => (c.t1 <= x || c.t0 >= y ? [[x, y]] : ([[x, c.t0], [c.t1, y]] as Array<[number, number]>).filter(([p, q]) => q - p >= 0.3)));
    kept.push(...pieces);
  }
  return kept;
}

/** The nearest speed LuxCast offers. */
export function speedOf(r: unknown): number {
  const v = typeof r === "number" && Number.isFinite(r) ? r : 1;
  return SPEEDS.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
}

/** Speeds sorted, inside the recording, none over another (a later one starts where the one before ends), at least 0.1 s. */
export function normalizeSpeeds(sp: Speed[], dur: number): Speed[] {
  const s = sp
    .filter((x) => x && Number.isFinite(x.t0) && Number.isFinite(x.t1))
    .map((x) => ({ id: x.id, t0: clamp(Math.min(x.t0, x.t1), 0, dur), t1: clamp(Math.max(x.t0, x.t1), 0, dur), rate: speedOf(x.rate) }))
    .sort((a, b) => a.t0 - b.t0);
  const out: Speed[] = [];
  let end = 0;
  for (const x of s) {
    const t0 = Math.max(x.t0, end);
    if (x.t1 - t0 >= 0.1) {
      out.push({ ...x, t0 });
      end = x.t1;
    }
  }
  return out;
}

/** The speed at a recording moment. */
export function rateAt(t: number, speeds: Speed[]): number {
  return speeds.find((s) => t >= s.t0 && t < s.t1)?.rate ?? 1;
}

/** A note from anything, inside the recording; none when it cannot be one. */
export function noteOf(raw: unknown, meta: { w: number; h: number }, dur: number): Note | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const t0 = num(r.t0, Number.NaN, 0, dur);
  const t1 = num(r.t1, Number.NaN, 0, dur);
  if (!(t1 - t0 >= 0.2)) return null;
  const kind = (["text", "arrow", "box", "blur"] as NoteKind[]).includes(r.kind as NoteKind) ? (r.kind as NoteKind) : "text";
  const color = (Object.keys(NOTE_COLORS) as NoteColor[]).includes(r.color as NoteColor) ? (r.color as NoteColor) : "paper";
  return {
    id: num(r.id, Date.now(), 0, Number.MAX_SAFE_INTEGER),
    t0,
    t1,
    kind,
    x: num(r.x, meta.w / 2, 0, meta.w),
    y: num(r.y, meta.h / 2, 0, meta.h),
    x2: num(r.x2, meta.w / 2, 0, meta.w),
    y2: num(r.y2, meta.h / 2, 0, meta.h),
    text: typeof r.text === "string" ? r.text.slice(0, 200) : "",
    color,
    size: num(r.size, Math.round(meta.h * 0.035), 8, 400),
  };
}

/** How a note shows at `t`: 0 … 1 (it fades in and out over 0.2 s). */
export function noteAlpha(n: Note, t: number): number {
  if (t < n.t0 || t > n.t1) return 0;
  return Math.min(1, (t - n.t0) / 0.2, (n.t1 - t) / 0.2);
}

/** What the editor shows of the recording: the crop, else all of it. */
export function areaOf(meta: { w: number; h: number }, crop: Area | null): Area {
  return crop ?? { x: 0, y: 0, w: meta.w, h: meta.h };
}

/** A crop from anything: inside the recording, at least 64 px a side, even sizes; none when it is all. */
export function cropOf(raw: unknown, meta: { w: number; h: number }): Area | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : Number.NaN);
  let [x, y, w, h] = [n(r.x), n(r.y), n(r.w), n(r.h)];
  if ([x, y, w, h].some(Number.isNaN)) return null;
  x = clamp(x, 0, meta.w - 64);
  y = clamp(y, 0, meta.h - 64);
  w = clamp(w, 64, meta.w - x);
  h = clamp(h, 64, meta.h - y);
  w -= w % 2;
  h -= h % 2;
  if (x === 0 && y === 0 && w >= meta.w - 1 && h >= meta.h - 1) return null;
  return { x, y, w, h };
}

/** The style the settings keep: the look's simple values. */
export function styleOf(l: Look): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const k of STYLE_KEYS) out[k] = l[k];
  return out;
}

/** A project from project.json (or a new one with the last style), kept inside the recording. */
export function projectOf(raw: unknown, meta: Meta, style: unknown): Project {
  const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
  const dur = meta.duration_ms / 1000;
  const zooms = Array.isArray(r?.zooms)
    ? (r!.zooms as Zoom[])
        .filter((z) => z && Number.isFinite(z.t0) && Number.isFinite(z.t1) && z.t1 > z.t0)
        .map((z, i) => ({ id: Number.isFinite(z.id) ? z.id : i + 1, t0: clamp(z.t0, 0, dur), t1: clamp(z.t1, 0, dur), z: num(z.z, 1.5, 1.1, 3), cx: num(z.cx, meta.w / 2, 0, meta.w), cy: num(z.cy, meta.h / 2, 0, meta.h), follow: !!z.follow || !!z.auto, auto: !!z.auto }))
        .filter((z) => z.t1 - z.t0 >= 0.2)
    : [];
  const cuts = Array.isArray(r?.cuts) ? normalizeCuts((r!.cuts as Cut[]).filter((c) => c && Number.isFinite(c.t0) && Number.isFinite(c.t1)), dur) : [];
  const vol = (r?.volume ?? {}) as Record<string, unknown>;
  return {
    version: 1,
    name: typeof r?.name === "string" && r.name.trim() ? r.name.trim().slice(0, 120) : meta.name,
    look: lookOf(r?.look ?? style),
    zooms: zooms.sort((a, b) => a.t0 - b.t0),
    cuts,
    autoDone: !!r?.autoDone,
    volume: { system: num(vol.system, 1, 0, 2), mic: num(vol.mic, 1, 0, 2), voice: num(vol.voice, 1, 0, 2) },
    crop: cropOf(r?.crop, meta),
    speeds: Array.isArray(r?.speeds) ? normalizeSpeeds(r!.speeds as Speed[], dur) : [],
    notes: Array.isArray(r?.notes) ? (r!.notes as unknown[]).map((n) => noteOf(n, meta, dur)).filter((n): n is Note => !!n) : [],
    voices: Array.isArray(r?.voices)
      ? (r!.voices as Voice[])
          .filter((v) => v && typeof v.file === "string" && /^voice-\d{1,20}\.wav$/.test(v.file) && Number.isFinite(v.t0) && Number.isFinite(v.t1) && v.t1 > v.t0)
          .map((v, i) => ({ id: Number.isFinite(v.id) ? v.id : i + 1, t0: clamp(v.t0, 0, dur), t1: clamp(v.t1, 0, dur + 3600), file: v.file }))
      : [],
    clean: !!r?.clean,
    spots: spotsOf(r?.spots, r?.look, dur),
    music: musicOf(r?.music),
    intro: cardOf(r?.intro),
    outro: cardOf(r?.outro),
    subtitles: Array.isArray(r?.subtitles)
      ? (r!.subtitles as Sub[])
          .filter((s) => s && typeof s.text === "string" && Number.isFinite(s.t0) && Number.isFinite(s.t1) && s.t1 > s.t0)
          .map((s, i) => ({ id: Number.isFinite(s.id) ? s.id : i + 1, t0: clamp(s.t0, 0, dur), t1: clamp(s.t1, 0, dur), text: s.text.slice(0, 500) }))
      : [],
  };
}

// ---------------------------------------------------------------- the timeline: cuts

/** Cuts sorted, inside the recording, joined where they touch; at least 0.05 s each. */
export function normalizeCuts(cuts: Cut[], dur: number): Cut[] {
  const s = cuts
    .map((c) => ({ id: c.id, t0: clamp(Math.min(c.t0, c.t1), 0, dur), t1: clamp(Math.max(c.t0, c.t1), 0, dur), ...(transKindOf(c.trans) ? { trans: transKindOf(c.trans)! } : {}) }))
    .filter((c) => c.t1 - c.t0 >= 0.05)
    .sort((a, b) => a.t0 - b.t0);
  const out: Cut[] = [];
  for (const c of s) {
    const last = out[out.length - 1];
    if (last && c.t0 <= last.t1 + 1e-6) last.t1 = Math.max(last.t1, c.t1);
    else out.push({ ...c });
  }
  return out;
}

/** The pieces kept: [start, end) in recording seconds, in order. */
export function keptRanges(cuts: Cut[], dur: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let at = 0;
  for (const c of normalizeCuts(cuts, dur)) {
    if (c.t0 > at) out.push([at, c.t0]);
    at = Math.max(at, c.t1);
  }
  if (dur > at) out.push([at, dur]);
  return out.filter(([a, b]) => b - a > 1e-6);
}

/** What the video is made of: the kept pieces, split where the speed changes: [start, end, rate], recording seconds. */
export function pieces(cuts: Cut[], dur: number, speeds: Speed[] = []): Array<[number, number, number]> {
  const sp = normalizeSpeeds(speeds, dur);
  const out: Array<[number, number, number]> = [];
  for (const [a, b] of keptRanges(cuts, dur)) {
    let at = a;
    for (const s of sp) {
      if (s.t1 <= at || s.t0 >= b) continue;
      if (s.t0 > at) out.push([at, s.t0, 1]);
      const x1 = Math.min(b, s.t1);
      out.push([Math.max(at, s.t0), x1, s.rate]);
      at = x1;
    }
    if (b > at) out.push([at, b, 1]);
  }
  return out.filter(([x, y]) => y - x > 1e-6);
}

/** The video's length with the cuts left out and the speeds applied. */
export function outDuration(cuts: Cut[], dur: number, speeds: Speed[] = []): number {
  return pieces(cuts, dur, speeds).reduce((s, [a, b, r]) => s + (b - a) / r, 0);
}

/** Video time → recording time. */
export function toRecording(t: number, cuts: Cut[], dur: number, speeds: Speed[] = []): number {
  let left = Math.max(0, t);
  const ps = pieces(cuts, dur, speeds);
  for (const [a, b, r] of ps) {
    const len = (b - a) / r;
    if (left <= len) return a + left * r;
    left -= len;
  }
  return ps.length ? ps[ps.length - 1][1] : 0;
}

/** Recording time → video time (a moment inside a cut lands where the cut ends). */
export function toVideo(t: number, cuts: Cut[], dur: number, speeds: Speed[] = []): number {
  let out = 0;
  for (const [a, b, r] of pieces(cuts, dur, speeds)) {
    if (t < a) return out;
    if (t <= b) return out + (t - a) / r;
    out += (b - a) / r;
  }
  return out;
}

/** The cut a recording moment is in, if any. */
export function cutAt(t: number, cuts: Cut[]): Cut | null {
  return cuts.find((c) => t >= c.t0 && t < c.t1) ?? null;
}

/**
 * The transition playing at recording moment `t`: the piece after a cut comes in over `look.transDur`
 * from the last frame before the cut (`aT`, held). `kind` is its index in TRANS_KINDS; `p` 0 … 1.
 */
export function transAt(t: number, p: { cuts: Cut[]; speeds: Speed[]; look: Look }, dur: number): { kind: number; p: number; aT: number } | null {
  const d = p.look.transDur;
  for (const c of p.cuts) {
    // a cut at the very start or end joins nothing
    if (c.t0 <= 0.001 || c.t1 >= dur - 0.001 || t < c.t1 || t > c.t1 + d * 4) continue;
    const kind = TRANS_KINDS.indexOf(c.trans ?? p.look.trans);
    if (kind <= 0) continue;
    const local = toVideo(t, p.cuts, dur, p.speeds) - toVideo(c.t1, p.cuts, dur, p.speeds);
    if (local >= 0 && local < d) return { kind, p: local / d, aT: Math.max(0, c.t0 - 0.02) };
  }
  return null;
}

// ---------------------------------------------------------------- auto-zoom (after OpenScreen)

export const ZOOM_DEPTHS = [1.25, 1.5, 1.8, 2.2, 3];

/** How long a zoom takes to go in or out: 0.9 + 0.5·ln(z) s (a 1.5× zoom: 1.1 s). */
export function rampOf(z: number): number {
  return 0.9 + 0.5 * Math.log(Math.max(1, z));
}

interface Click {
  t: number;
  x: number;
  y: number;
}

/**
 * Zooms from the clicks (left button, quick ones: a held drag is not a click), after OpenScreen's
 * planner. Clicks join while each gap is at most 3 s and their box with a 12 % margin still fits the
 * zoomed view (with room to spare: the camera follows the cursor inside a zoom, so a group may be up to
 * 1.4 views wide); a zoom starts 0.5 s before its first click and ends 1.5 s after its last, lasting at
 * least 1.8 s. The first 2.5 s and the last second stay wide (the last click is usually «Stop»). Zooms
 * closer than 2.5 s join when they fit together (the camera pans instead of going out and in), else the
 * one with fewer clicks goes. The centre is the box's middle; auto zooms follow the cursor.
 */
export function planZooms(log: CursorLog, w: number, h: number, dur: number, depth: number, cuts: Cut[] = [], ox = 0, oy = 0): Zoom[] {
  const clicks: Click[] = log.clicks
    .filter((c) => c[3] === 0 && c[4] < 600)
    .map((c) => ({ t: c[0] / 1000, x: c[1], y: c[2] }))
    .filter((c) => c.x >= ox && c.y >= oy && c.x <= ox + w && c.y <= oy + h)
    .filter((c) => c.t >= 0.5 && c.t <= dur - 1 && !cutAt(c.t, cuts))
    .sort((a, b) => a.t - b.t);
  const fits = (g: Click[]): boolean => {
    const xs = g.map((c) => c.x);
    const ys = g.map((c) => c.y);
    const bw = (Math.max(...xs) - Math.min(...xs)) * 1.12;
    const bh = (Math.max(...ys) - Math.min(...ys)) * 1.12;
    return bw <= (1.4 * w) / depth && bh <= (1.4 * h) / depth;
  };
  const groups: Click[][] = [];
  for (const c of clicks) {
    const g = groups[groups.length - 1];
    if (g && c.t - g[g.length - 1].t <= 3 && fits([...g, c])) g.push(c);
    else groups.push([c]);
  }
  type Plan = { t0: number; t1: number; g: Click[] };
  // in early enough that the view is nearly still at the first click (85 % of the way in)
  const lead = rampOf(depth) * 0.85;
  let plans: Plan[] = groups.map((g) => {
    let t0 = Math.max(0, g[0].t - lead);
    let t1 = Math.min(dur - 1, g[g.length - 1].t + 1.5);
    if (t1 - t0 < 1.8) t1 = Math.min(dur - 1, t0 + 1.8);
    if (t1 - t0 < 1.8) t0 = Math.max(0, t1 - 1.8);
    return { t0, t1, g };
  });
  plans = plans.filter((p) => p.t1 - p.t0 >= 1);
  // too close: join when they fit, else keep the busier one
  const out: Plan[] = [];
  for (const p of plans) {
    const last = out[out.length - 1];
    if (last && p.t0 - last.t1 < 2.5) {
      const both = [...last.g, ...p.g];
      if (fits(both)) {
        last.t1 = Math.max(last.t1, p.t1);
        last.g = both;
      } else if (p.t0 - last.t1 < 1.2) {
        if (p.g.length > last.g.length) out[out.length - 1] = p;
      } else out.push(p);
      continue;
    }
    out.push(p);
  }
  return out.map((p, i) => {
    const xs = p.g.map((c) => c.x);
    const ys = p.g.map((c) => c.y);
    return { id: i + 1, t0: +p.t0.toFixed(3), t1: +p.t1.toFixed(3), z: depth, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2, follow: true, auto: true };
  });
}

// ---------------------------------------------------------------- the camera

/** A critically damped spring from 0 to 1 over `x` ∈ [0, 1] (ωT = 7), reaching exactly 1. */
export function spring(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const w = 7;
  const f = (u: number): number => 1 - (1 + w * u) * Math.exp(-w * u);
  return f(x) / f(1);
}

/** A cubic Bézier easing (x1, y1, x2, y2) at `x`. */
function bezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bx = (u: number): number => 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3;
  const by = (u: number): number => 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3;
  // the curve's parameter for x, by bisection (monotonic in x), then its y
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}

/** The zoom's ease in and out: a soft start and a long, soft landing (no jolt at either end). */
export function zoomEase(x: number): number {
  return bezier(0.45, 0, 0.2, 1, x);
}

/** cubic-bezier(0.1, 0, 0.2, 1): the pan from one zoom to the next. */
export function panEase(x: number): number {
  return bezier(0.1, 0, 0.2, 1, x);
}

export interface Cam {
  z: number;
  /** The view's centre, recording px. */
  cx: number;
  cy: number;
}

/** The view's centre kept so the zoomed view stays inside the area (w × h at ox, oy: the crop). */
export function clampCam(c: Cam, w: number, h: number, ox = 0, oy = 0): Cam {
  const hw = w / (2 * c.z);
  const hh = h / (2 * c.z);
  return { z: c.z, cx: clamp(c.cx, ox + hw, ox + w - hw), cy: clamp(c.cy, oy + hh, oy + h - hh) };
}

type Path = Array<[number, number, number]>;

/** The centres a following zoom looks at, per path (the cursor's) and per zoom. */
const followCache = new WeakMap<Path, Map<string, Path>>();

/**
 * Where a zoom that follows the cursor looks, over its life: the camera stays still while the cursor
 * moves inside the middle 60 % of the zoomed view, and glides after it (a soft spring) when it goes
 * further, so the cursor never leaves the picture and small moves do not shake it.
 */
export function followCentres(k: Zoom, w: number, h: number, path: Path, ox = 0, oy = 0): Path {
  let byPath = followCache.get(path);
  if (!byPath) {
    byPath = new Map();
    followCache.set(path, byPath);
  }
  const key = `${k.t0}|${k.t1}|${k.z}|${k.cx}|${k.cy}|${w}|${h}|${ox}|${oy}`;
  const hit = byPath.get(key);
  if (hit) return hit;
  const ramp = rampOf(k.z);
  const from = (k.t0 - 0.1) * 1000;
  const to = (k.t1 + ramp + 0.1) * 1000;
  const zone = 0.6;
  const hw = (w / (2 * k.z)) * zone;
  const hh = (h / (2 * k.z)) * zone;
  const start = clampCam({ z: k.z, cx: k.cx, cy: k.cy }, w, h, ox, oy);
  let cx = start.cx;
  let cy = start.cy;
  let vx = 0;
  let vy = 0;
  const om = 5;
  const dt = 1 / 60;
  const out: Path = [];
  for (let ms = from; ms <= to; ms += 1000 * dt) {
    const p = pathAt(path, ms);
    let tx = cx;
    let ty = cy;
    if (p) {
      if (p[0] > cx + hw) tx = p[0] - hw;
      else if (p[0] < cx - hw) tx = p[0] + hw;
      if (p[1] > cy + hh) ty = p[1] - hh;
      else if (p[1] < cy - hh) ty = p[1] + hh;
    }
    vx += (om * om * (tx - cx) - 2 * om * vx) * dt;
    vy += (om * om * (ty - cy) - 2 * om * vy) * dt;
    cx += vx * dt;
    cy += vy * dt;
    const c = clampCam({ z: k.z, cx, cy }, w, h, ox, oy);
    out.push([ms, c.cx, c.cy]);
  }
  if (byPath.size > 200) byPath.clear();
  byPath.set(key, out);
  return out;
}

/**
 * The camera at recording time `t`: 1× outside the zooms. A zoom eases in from its start and out
 * from its end, keeping the spot it zooms to still on the screen (the view moves toward it as it
 * grows, so nothing slides sideways); when the next zoom starts within a ramp of this one's end, the
 * view pans straight to it instead of going out and in. A zoom that follows the cursor looks where
 * [`followCentres`] says; `path` is the cursor's.
 */
export function camera(t: number, zooms: Zoom[], w: number, h: number, path: Path, ox = 0, oy = 0): Cam {
  const wide: Cam = { z: 1, cx: ox + w / 2, cy: oy + h / 2 };
  const fit = (c: Cam): Cam => clampCam(c, w, h, ox, oy);
  const target = (k: Zoom, at: number): Cam => {
    if (k.follow && path.length) {
      const c = pathAt(followCentres(k, w, h, path, ox, oy), at * 1000);
      if (c) return { z: k.z, cx: c[0], cy: c[1] };
    }
    return fit({ z: k.z, cx: k.cx, cy: k.cy });
  };
  const ks = zooms;
  for (let i = 0; i < ks.length; i++) {
    const k = ks[i];
    const ramp = rampOf(k.z);
    const next = ks[i + 1];
    const chained = !!next && next.t0 - k.t1 <= ramp;
    const prev = ks[i - 1];
    const fromPrev = !!prev && k.t0 - prev.t1 <= rampOf(prev.z);
    const end = chained ? next.t0 : k.t1 + ramp;
    if (t < k.t0 || t >= end) continue;
    if (chained && t >= k.t1) {
      // pan to the next zoom over the gap (at least 0.4 s)
      const a = target(k, t);
      const b = target(next, t);
      const x = panEase((t - k.t1) / Math.max(0.4, next.t0 - k.t1));
      return fit(mix(a, b, x));
    }
    const tgt = target(k, t);
    if (t < k.t1) {
      if (fromPrev) return tgt;
      return fit(mix(wide, tgt, zoomEase((t - k.t0) / ramp)));
    }
    return fit(mix(tgt, wide, zoomEase((t - k.t1) / ramp)));
  }
  return wide;
}

/**
 * Between two views. The scale moves in log space (it feels even); when it changes, the centre moves
 * so the point both views share stays where it is on the screen (a zoom «into» that point); with the
 * same scale, the view pans straight.
 */
export function mix(a: Cam, b: Cam, x: number): Cam {
  if (x <= 0) return a;
  if (x >= 1) return b;
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * x);
  if (Math.abs(b.z - a.z) < 1e-6) return { z, cx: a.cx + (b.cx - a.cx) * x, cy: a.cy + (b.cy - a.cy) * x };
  const fx = (b.cx * b.z - a.cx * a.z) / (b.z - a.z);
  const fy = (b.cy * b.z - a.cy * a.z) / (b.z - a.z);
  return { z, cx: fx + ((a.cx - fx) * a.z) / z, cy: fy + ((a.cy - fy) * a.z) / z };
}

// ---------------------------------------------------------------- the cursor

/**
 * The cursor's path at 120 Hz, smoothed without lag: a critically damped spring run forward and then
 * back over the moves (so the drawn cursor is never behind the real one), `smooth` 0 … 1 (ω 60 … 9).
 * Around each click the path is pulled onto the real cursor, so the cursor is exactly where the click
 * is when it happens.
 */
export function smoothPath(moves: Path, smooth: number, clicks: CursorLog["clicks"] = []): Path {
  if (!moves.length) return [];
  if (smooth <= 0.001) return moves.slice();
  const w = 60 - 51 * Math.sqrt(clamp(smooth, 0, 1));
  const dt = 1 / 120;
  // the real cursor, held between its moves
  const times: number[] = [];
  const raw: Array<[number, number]> = [];
  let i = 0;
  const end = moves[moves.length - 1][0] + 600;
  for (let t = moves[0][0]; t <= end; t += 1000 * dt) {
    while (i + 1 < moves.length && moves[i + 1][0] <= t) i++;
    times.push(t);
    raw.push([moves[i][1], moves[i][2]]);
  }
  const run = (src: Array<[number, number]>): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    let [x, y] = src[0];
    let vx = 0;
    let vy = 0;
    for (const [tx, ty] of src) {
      // semi-implicit Euler, a few sub-steps so a fast spring stays stable
      for (let s = 0; s < 4; s++) {
        const h = dt / 4;
        vx += (w * w * (tx - x) - 2 * w * vx) * h;
        vy += (w * w * (ty - y) - 2 * w * vy) * h;
        x += vx * h;
        y += vy * h;
      }
      out.push([x, y]);
    }
    return out;
  };
  // forward, then back over the result: the spring's lag cancels out
  const fwd = run(raw);
  const both = run(fwd.slice().reverse()).reverse();
  // on the clicks: the real cursor (a bell 90 ms wide around each)
  const ks = clicks.map((c) => c[0]).sort((a, b) => a - b);
  let k = 0;
  return times.map((t, n) => {
    while (k + 1 < ks.length && ks[k + 1] <= t) k++;
    let pull = 0;
    for (const c of [ks[k], ks[k + 1]]) {
      if (c === undefined) continue;
      const d = (t - c) / 90;
      if (Math.abs(d) < 3) pull = Math.max(pull, Math.exp(-d * d));
    }
    const [sx, sy] = both[n];
    const [rx, ry] = raw[n];
    return [t, sx + (rx - sx) * pull, sy + (ry - sy) * pull];
  });
}

/** Where a path is at `ms` (linear between its points). */
export function pathAt(path: Array<[number, number, number]>, ms: number): [number, number] | null {
  if (!path.length) return null;
  if (ms <= path[0][0]) return [path[0][1], path[0][2]];
  let lo = 0;
  let hi = path.length - 1;
  if (ms >= path[hi][0]) return [path[hi][1], path[hi][2]];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (path[mid][0] <= ms) lo = mid;
    else hi = mid - 1;
  }
  const a = path[lo];
  const b = path[lo + 1];
  const k = (ms - a[0]) / (b[0] - a[0] || 1);
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** The shape index at `ms` (-1 hidden). */
export function shapeAt(log: CursorLog, ms: number): number {
  let s = log.shapes.length ? log.shapes[0][1] : 0;
  for (const [t, i] of log.shapes) {
    if (t > ms) break;
    s = i;
  }
  return s;
}

/** The cursor's opacity when it hides after standing still: 1.5 s still, then out in 0.3 s. */
export function idleFade(moves: Array<[number, number, number]>, ms: number): number {
  let last = -Infinity;
  for (let i = moves.length - 1; i >= 0; i--) {
    if (moves[i][0] <= ms) {
      last = moves[i][0];
      break;
    }
  }
  const still = (ms - last) / 1000;
  if (still <= 1.5) return 1;
  return clamp(1 - (still - 1.5) / 0.3, 0, 1);
}

/** The press: down to 0.76 in the first 38 % of 260 ms, up to 1.16, back to 1. */
export function bounce(ageMs: number): number {
  if (ageMs < 0 || ageMs >= 260) return 1;
  const x = ageMs / 260;
  const ease = (u: number): number => (1 - Math.cos(Math.PI * u)) / 2;
  const keys: Array<[number, number]> = [
    [0, 1],
    [0.38, 0.76],
    [0.7, 1.16],
    [1, 1],
  ];
  for (let i = 1; i < keys.length; i++) {
    const [x1, v1] = keys[i];
    const [x0, v0] = keys[i - 1];
    if (x <= x1) return v0 + (v1 - v0) * ease((x - x0) / (x1 - x0));
  }
  return 1;
}

// ---------------------------------------------------------------- the frame's layout

/** The export's size for an aspect and a height (even). `auto` keeps the recording's proportion. */
export function outSize(aspect: Aspect, height: number, meta: { w: number; h: number }): [number, number] {
  const ratio = aspect === "auto" ? meta.w / meta.h : aspect === "16:9" ? 16 / 9 : aspect === "9:16" ? 9 / 16 : aspect === "1:1" ? 1 : 4 / 3;
  let h = height;
  let w = Math.round(h * ratio);
  if (aspect === "9:16") {
    // a tall video: the height is the long side
    w = Math.round((height * 9) / 16);
    h = height;
  }
  return [w - (w % 2), h - (h % 2)];
}

/** A 3 × 3 matrix, row by row. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
type Pt = [number, number];

/** The homography taking the unit square ((0,0), (1,0), (1,1), (0,1)) to the quad `q` (Heckbert). */
export function squareToQuad(q: [Pt, Pt, Pt, Pt]): Mat3 {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0, 0, 1];
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}

/** The inverse of a 3 × 3 matrix (row by row). */
export function invert3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** `m` applied to (u, v). */
export function apply3(m: Mat3, u: number, v: number): Pt {
  const w = m[6] * u + m[7] * v + m[8];
  return [(m[0] * u + m[1] * v + m[2]) / w, (m[3] * u + m[4] * v + m[5]) / w];
}

/**
 * The frame's corners turned in 3D by `tilt` (0 … 1: up to 22° about the upright axis, 9° about the
 * level one, the right side going away), in perspective, then fitted back inside the frame's place.
 * Order: top left, top right, bottom right, bottom left.
 */
export function tiltQuad(fr: { x: number; y: number; w: number; h: number }, tilt: number, yawDeg = 22, pitchDeg = 9): [Pt, Pt, Pt, Pt] {
  const corners: Array<[number, number]> = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  const cx = fr.x + fr.w / 2;
  const cy = fr.y + fr.h / 2;
  if (tilt <= 0.001 || (Math.abs(yawDeg) < 0.01 && Math.abs(pitchDeg) < 0.01)) return corners.map(([u, v]) => [cx + u * fr.w, cy + v * fr.h]) as [Pt, Pt, Pt, Pt];
  const ay = (yawDeg * Math.PI * tilt) / 180;
  const ax = (pitchDeg * Math.PI * tilt) / 180;
  const f = 2.2 * Math.max(fr.w, fr.h);
  const pts = corners.map(([u, v]): Pt => {
    const x = u * fr.w;
    const y = v * fr.h;
    // about the upright axis, then the level one
    const x1 = x * Math.cos(ay);
    const z1 = x * Math.sin(ay);
    const y2 = y * Math.cos(ax) - z1 * Math.sin(ax);
    const z2 = y * Math.sin(ax) + z1 * Math.cos(ax);
    const s = f / (f + z2);
    return [x1 * s, y2 * s];
  });
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const fit = Math.min(fr.w / (Math.max(...xs) - Math.min(...xs)), fr.h / (Math.max(...ys) - Math.min(...ys)), 1);
  const mx = (Math.max(...xs) + Math.min(...xs)) / 2;
  const my = (Math.max(...ys) + Math.min(...ys)) / 2;
  return pts.map(([x, y]) => [cx + (x - mx) * fit, cy + (y - my) * fit]) as [Pt, Pt, Pt, Pt];
}

export type TiltMode = "right" | "left" | "top" | "bottom" | "follow";
export const TILT_MODES: TiltMode[] = ["right", "left", "top", "bottom", "follow"];

/**
 * The tilt's turn at full strength, degrees (about the upright axis: + takes the right side away; about
 * the level one: + takes the bottom away). «follow»: the side the cursor is on comes nearer (`at`: the
 * cursor in the shown area, 0 … 1; flat without it).
 */
export function tiltAngles(mode: TiltMode, at: [number, number] | null = null): [number, number] {
  if (mode === "left") return [-22, 9];
  if (mode === "top") return [0, -16];
  if (mode === "bottom") return [0, 16];
  if (mode === "follow") return at ? [-(at[0] - 0.5) * 2 * 20, -(at[1] - 0.5) * 2 * 12] : [0, 0];
  return [22, 9];
}

/** Where the recording sits in a W × H frame: inside the padding, in proportion, centred. */
export function frameRect(W: number, H: number, look: Look, meta: { w: number; h: number }): { x: number; y: number; w: number; h: number; r: number } {
  const pad = Math.min(W, H) * look.padding;
  const fit = Math.min((W - 2 * pad) / meta.w, (H - 2 * pad) / meta.h);
  const w = meta.w * fit;
  const h = meta.h * fit;
  const r = Math.min(look.radius * (H / 1080), w / 2, h / 2);
  return { x: (W - w) / 2, y: (H - h) / 2, w, h, r };
}
