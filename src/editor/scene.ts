/**
 * The frame at recording time `t` as the renderer wants it (render.ts `Scene`): where the recording
 * sits, what the camera sees, the cursor and the click rings. The preview and the export both build
 * their frames here.
 */
import { apply3, areaOf, bounce, camera, frameRect, idleFade, invert3, NOTE_COLORS, noteAlpha, pathAt, rateAt, shapeAt, squareToQuad, tiltQuad, type CursorLog, type Meta, type Note, type Project } from "./model.ts";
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
  /** The camera's (webcam's) picture at a recording moment, when it was recorded and is ready. */
  camFrame?: (t: number) => CanvasImageSource | null;
}

/** The size of a camera picture (a video element's or a decoded frame's). */
function sizeOf(src: CanvasImageSource): [number, number] {
  if (typeof HTMLVideoElement !== "undefined" && src instanceof HTMLVideoElement) return [src.videoWidth, src.videoHeight];
  if (typeof VideoFrame !== "undefined" && src instanceof VideoFrame) return [src.displayWidth, src.displayHeight];
  const s = src as { width: number; height: number };
  return [Number(s.width) || 0, Number(s.height) || 0];
}

/** The subtitle line, wrapped to 84 % of the width, on a dark plate at the bottom (or the top). */
function drawSubs(g: OffscreenCanvasRenderingContext2D, text: string, W: number, H: number, share: number, pos: "bottom" | "top"): void {
  const size = share * H;
  g.save();
  g.font = `500 ${size}px "LM Text", "Segoe UI", sans-serif`;
  const max = W * 0.84;
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  const shown = lines.slice(-3);
  const lh = size * 1.28;
  const padX = size * 0.6;
  const padY = size * 0.38;
  const bw = Math.min(W * 0.92, Math.max(...shown.map((l) => g.measureText(l).width)) + 2 * padX);
  const bh = shown.length * lh + 2 * padY - (lh - size * 1.1);
  const x = (W - bw) / 2;
  const y = pos === "top" ? H * 0.05 : H - H * 0.06 - bh;
  g.fillStyle = "rgba(11, 11, 11, 0.78)";
  g.beginPath();
  g.roundRect(x, y, bw, bh, size * 0.3);
  g.fill();
  g.fillStyle = "#EDE8E1";
  g.textAlign = "center";
  g.textBaseline = "top";
  shown.forEach((l, i) => g.fillText(l, W / 2, y + padY + i * lh + size * 0.04));
  g.restore();
}

/** A note on the 2D layer: `map` takes recording px to frame px, `k` frame px per recording px. */
function drawNote(g: OffscreenCanvasRenderingContext2D, n: Note, alpha: number, map: (x: number, y: number) => [number, number], kAt: (x: number, y: number) => number, unit: number): void {
  const k = kAt(n.x, n.y);
  const col = NOTE_COLORS[n.color];
  g.save();
  g.globalAlpha = alpha;
  g.shadowColor = "rgba(0, 0, 0, 0.35)";
  g.shadowBlur = 10 * unit;
  g.shadowOffsetY = 3 * unit;
  const size = n.size * k;
  if (n.kind === "text") {
    const [x, y] = map(n.x, n.y);
    const text = n.text.trim() || "…";
    g.font = `600 ${size}px "LM Text", "Segoe UI", sans-serif`;
    const w = g.measureText(text).width;
    const padX = size * 0.55;
    const padY = size * 0.34;
    const bw = w + 2 * padX;
    const bh = size * 1.2 + 2 * padY;
    g.fillStyle = col;
    g.beginPath();
    g.roundRect(x - bw / 2, y - bh / 2, bw, bh, size * 0.32);
    g.fill();
    g.shadowColor = "transparent";
    g.fillStyle = n.color === "paper" || n.color === "apricot" ? NOTE_COLORS.ink : NOTE_COLORS.paper;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, x, y + size * 0.04);
  } else if (n.kind === "arrow") {
    const [x1, y1] = map(n.x, n.y);
    const [x2, y2] = map(n.x2, n.y2);
    const lw = Math.max(2 * unit, size * 0.16);
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len > 1) {
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      const head = Math.min(len * 0.6, lw * 4.2);
      const half = lw * 1.9;
      const bx = x2 - ux * head;
      const by = y2 - uy * head;
      g.strokeStyle = col;
      g.fillStyle = col;
      g.lineWidth = lw;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(bx + ux * lw * 0.5, by + uy * lw * 0.5);
      g.stroke();
      g.beginPath();
      g.moveTo(x2, y2);
      g.lineTo(bx - uy * half, by + ux * half);
      g.lineTo(bx + uy * half, by - ux * half);
      g.closePath();
      g.lineJoin = "round";
      g.lineWidth = lw * 0.5;
      g.fill();
      g.stroke();
    }
  } else {
    const [x1, y1] = map(Math.min(n.x, n.x2), Math.min(n.y, n.y2));
    const [x2, y2] = map(Math.max(n.x, n.x2), Math.max(n.y, n.y2));
    g.strokeStyle = col;
    g.lineWidth = Math.max(2 * unit, size * 0.14);
    g.beginPath();
    g.roundRect(x1, y1, x2 - x1, y2 - y1, size * 0.3);
    g.stroke();
  }
  g.restore();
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
  // the shutter is a share of a video frame; in a sped-up piece that is more of the recording
  fps = fps / rateAt(t, c.project.speeds);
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
  // recording px → frame px → the screen, through the 3D tilt (plain when there is none)
  const k0 = fr.w / vw;
  const quad = tiltQuad(fr, look.tilt);
  const hm = squareToQuad(quad);
  const map = (x: number, y: number): [number, number] => apply3(hm, ((x - vx) * k0) / fr.w, ((y - vy) * k0) / fr.h);
  // screen px per recording px at a point (smaller where the tilted frame goes away)
  const kAt = (x: number, y: number): number => {
    const [ax, ay] = map(x, y);
    const [bx, by] = map(x + 8, y);
    const [cx2, cy2] = map(x, y + 8);
    return Math.sqrt(Math.abs((bx - ax) * (cy2 - ay) - (by - ay) * (cx2 - ax))) / 8;
  };
  const inView = (x: number, y: number): boolean => x >= vx && x <= vx + vw && y >= vy && y <= vy + vh;
  const sprites: Sprite[] = [];
  const ms = t * 1000;
  if (look.clickRing) {
    for (const cl of log.clicks) {
      const age = ms - cl[0];
      if (age < 0 || age > RING_MS || cl[3] > 1 || !inView(cl[1], cl[2])) continue;
      const q = age / RING_MS;
      const r = RING * kAt(cl[1], cl[2]) * (0.5 + 0.5 * q) * Math.max(0.7, look.cursorSize / 1.4);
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
      const k = kAt(at[0], at[1]);
      const w = cell.w * k * s;
      const h = cell.h * k * s;
      if (alpha > 0.01) sprites.push({ x: x - cell.hx * k * s, y: y - cell.hy * k * s, w, h, uv: cell.uv, alpha });
    }
  }
  // the notes (inside the recording's frame) and the camera's picture (in its corner), on the 2D layer
  const notes = p.notes.map((n) => [n, noteAlpha(n, t)] as const).filter(([, a]) => a > 0.01);
  const camSrc = look.camShow && c.camFrame ? c.camFrame(t) : null;
  const unit = H / 1080;
  const subs = look.subShow ? p.subtitles.filter((s) => t >= s.t0 && t < s.t1 && s.text.trim()) : [];
  const layer =
    notes.length || camSrc || subs.length
      ? (g: OffscreenCanvasRenderingContext2D): void => {
          if (notes.length) {
            g.save();
            g.beginPath();
            if (look.tilt > 0.001) {
              g.moveTo(...quad[0]);
              for (const p of quad.slice(1)) g.lineTo(...p);
              g.closePath();
            } else g.roundRect(fr.x, fr.y, fr.w, fr.h, fr.r);
            g.clip();
            for (const [n, a] of notes) drawNote(g, n, a, map, kAt, unit);
            g.restore();
          }
          if (camSrc) {
            const [sw, sh] = sizeOf(camSrc);
            if (sw > 0 && sh > 0) {
              const d = look.camSize * H;
              const m = Math.min(W, H) * 0.035;
              const x = look.camCorner.endsWith("l") ? m : W - m - d;
              const y = look.camCorner.startsWith("t") ? m : H - m - d;
              const r = look.camRound ? d / 2 : d * 0.18;
              g.save();
              g.shadowColor = "rgba(0, 0, 0, 0.45)";
              g.shadowBlur = 24 * unit;
              g.shadowOffsetY = 8 * unit;
              g.fillStyle = "#111111";
              g.beginPath();
              g.roundRect(x, y, d, d, r);
              g.fill();
              g.restore();
              g.save();
              g.beginPath();
              g.roundRect(x, y, d, d, r);
              g.clip();
              // the middle square of the picture, mirrored (as a mirror shows you)
              const s = Math.min(sw, sh);
              g.translate(x + d, y);
              g.scale(-1, 1);
              g.drawImage(camSrc, (sw - s) / 2, (sh - s) / 2, s, s, 0, 0, d, d);
              g.restore();
              g.strokeStyle = "rgba(237, 232, 225, 0.85)";
              g.lineWidth = 3 * unit;
              g.beginPath();
              g.roundRect(x, y, d, d, r);
              g.stroke();
            }
          }
          if (subs.length) drawSubs(g, subs.map((s) => s.text.trim()).join(" "), W, H, look.subSize, look.subPos);
        }
      : null;
  return {
    W,
    H,
    layer,
    hinv: invert3(hm),
    frame: fr,
    shadow: look.shadow,
    crop: view,
    cropBefore: steps > 1 ? before : view,
    blurSteps: steps,
    sprites,
  };
}
