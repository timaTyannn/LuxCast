/**
 * The frame at recording time `t` as the renderer wants it (render.ts `Scene`): where the recording
 * sits, what the camera sees, the cursor and the click rings. The preview and the export both build
 * their frames here.
 */
import { bounce, camera, frameRect, idleFade, pathAt, shapeAt, type CursorLog, type Meta, type Project } from "./model.ts";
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
  /** The cursor's smoothed path, and a calmer one for zooms that follow it. */
  path: Array<[number, number, number]>;
  followPath: Array<[number, number, number]>;
  cells: Map<number, Cell>;
}

/** The ring's size in recording px (its radius at its widest) and how long it lasts. */
const RING = 28;
const RING_MS = 400;

export function sceneAt(t: number, W: number, H: number, c: Ctx): Scene {
  const { meta, project: p, log } = c;
  const look = p.look;
  const fr = frameRect(W, H, look, meta);
  const cam = camera(t, p.zooms, meta.w, meta.h, (at) => pathAt(c.followPath, at * 1000));
  const vw = meta.w / cam.z;
  const vh = meta.h / cam.z;
  const vx = cam.cx - vw / 2;
  const vy = cam.cy - vh / 2;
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
    crop: { x: vx / meta.w, y: vy / meta.h, w: vw / meta.w, h: vh / meta.h },
    sprites,
  };
}
