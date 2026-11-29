/**
 * The frame at recording time `t` as the renderer wants it (render.ts `Scene`): where the recording
 * sits, what the camera sees, the cursor and the click rings. The preview and the export both build
 * their frames here.
 */
import { areaOf, bounce, camera, frameRect, idleFade, pathAt, shapeAt, type CursorLog, type Meta, type Project } from "./model.ts";
import type { Scene, Sprite } from "./render.ts";

/** A cursor shape's place in the atlas and its size and hot spot (recording px). */
export interface Cell {
  uv: [number, number, number, number];
  w: number;
  h: number;
  hx: number;
  hy: number;
}

export interface Ctx {
  meta: Meta;
  project: Project;
  log: CursorLog;
  /** The cursor's smoothed path (zooms that follow the cursor follow it too). */
  path: Array<[number, number, number]>;
  cells: Map<number, Cell>;
}

/** The ring's size in recording px (its radius at its widest) and how long it lasts. */
const RING = 28;
const RING_MS = 400;

/** The part of the recording the camera sees at `t` (0 … 1 of the recording's size). */
function viewAt(t: number, c: Ctx): { x: number; y: number; w: number; h: number } {
  const { meta, project: p } = c;
  const a = areaOf(meta, p.crop);
  const cam = camera(t, p.zooms, a.w, a.h, c.path, a.x, a.y);
  const vw = a.w / cam.z;
  const vh = a.h / cam.z;
  return { x: (cam.cx - vw / 2) / meta.w, y: (cam.cy - vh / 2) / meta.h, w: vw / meta.w, h: vh / meta.h };
}

/**
 * The frame at `t`. `fps`: the frames a second it is shown at; with motion blur on, the camera's view a
 * share of a frame earlier goes with it (the shutter), and the renderer smears the picture between the
 * two, in as many steps as the move is long in pixels (none when the camera stands).
 */
export function sceneAt(t: number, W: number, H: number, c: Ctx, fps = 60): Scene {
  const { meta, project: p, log } = c;
  const look = p.look;
  const area = areaOf(meta, p.crop);
  const fr = frameRect(W, H, look, area);
  const view = viewAt(t, c);
  const vw = view.w * meta.w;
  const vh = view.h * meta.h;
  const vx = view.x * meta.w;
  const vy = view.y * meta.h;
  let before = view;
  let steps = 1;
  if (look.motionBlur > 0) {
    before = viewAt(Math.max(0, t - look.motionBlur / fps), c);
    // how far the frame's corners move on the screen over the shutter
    const px = (v: { x: number; y: number; w: number; h: number }, qx: number, qy: number): [number, number] => [((v.x + qx * v.w - view.x) / view.w) * fr.w, ((v.y + qy * v.h - view.y) / view.h) * fr.h];
    let most = 0;
    for (const [qx, qy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const [ax, ay] = px(before, qx, qy);
      most = Math.max(most, Math.hypot(ax - qx * fr.w, ay - qy * fr.h));
    }
    steps = Math.max(1, Math.min(16, Math.ceil(most / 1.5)));
  }
  // recording px → frame px
  const k = fr.w / vw;
  const map = (x: number, y: number): [number, number] => [fr.x + (x - vx) * k, fr.y + (y - vy) * k];
  const inView = (x: number, y: number): boolean => x >= vx && x <= vx + vw && y >= vy && y <= vy + vh;
  const sprites: Sprite[] = [];
  const ms = t * 1000;
  if (look.clickRing) {
    for (const cl of log.clicks) {
      const age = ms - cl[0];
      if (age < 0 || age > RING_MS || cl[3] > 1 || !inView(cl[1], cl[2])) continue;
      const q = age / RING_MS;
      const r = RING * k * (0.5 + 0.5 * q) * Math.max(0.7, look.cursorSize / 1.4);
      const [x, y] = map(cl[1], cl[2]);
      sprites.push({ x: x - r, y: y - r, w: 2 * r, h: 2 * r, alpha: 1 - q, ring: true });
    }
  }
  if (look.cursorShow && log.moves.length) {
    const at = pathAt(c.path, ms);
    const shape = shapeAt(log, ms);
    const cell = c.cells.get(shape) ?? c.cells.get(0);
    if (at && shape >= 0 && cell && inView(at[0], at[1])) {
      let alpha = look.cursorHide ? idleFade(log.moves, ms) : 1;
      let s = look.cursorSize;
      if (look.clickBounce) {
        const last = [...log.clicks].reverse().find((cl) => cl[0] <= ms && cl[3] <= 1);
        if (last) s *= bounce(ms - last[0]);
      }
      // a click wakes a hidden cursor
      if (alpha < 1 && log.clicks.some((cl) => ms - cl[0] >= 0 && ms - cl[0] < 1500)) alpha = 1;
      const [x, y] = map(at[0], at[1]);
      const w = cell.w * k * s;
      const h = cell.h * k * s;
      if (alpha > 0.01) sprites.push({ x: x - cell.hx * k * s, y: y - cell.hy * k * s, w, h, uv: cell.uv, alpha });
    }
  }
  return {
    W,
    H,
    frame: fr,
    shadow: look.shadow,
    crop: view,
    cropBefore: steps > 1 ? before : view,
    blurSteps: steps,
    sprites,
  };
}
