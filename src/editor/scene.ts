/**
 * The frame at recording time `t` as the renderer wants it (render.ts `Scene`): where the recording
 * sits, what the camera sees, the cursor and the click rings. The preview and the export both build
 * their frames here.
 */
import { apply3, areaOf, bounce, camera, filterMatrix, spotAt, tiltAngles, TRANS_KINDS, transAt, frameRect, IDENTITY_MATRIX, idleFade, invert3, keyAt, NOTE_COLORS, noteAlpha, pathAt, rateAt, shapeAt, squareToQuad, tiltQuad, toVideo, type CursorLog, type Meta, type Note, type Project } from "./model.ts";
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

/**
 * A title card at `local` seconds into it: the look's background, no recording, the title and the line
 * under it on a dark plate, fading in and out (0.4 s).
 */
export function cardScene(W: number, H: number, card: { title: string; sub: string; dur: number }, local: number, bgT = 0): Scene {
  const alpha = Math.max(0, Math.min(1, local / 0.4, (card.dur - local) / 0.4));
  const off = { x: -10, y: -10, w: 1, h: 1, r: 0 };
  return {
    W,
    H,
    frame: off,
    shadow: 0,
    crop: { x: 0, y: 0, w: 1, h: 1 },
    cropBefore: { x: 0, y: 0, w: 1, h: 1 },
    blurSteps: 1,
    hinv: invert3(squareToQuad([[-10, -10], [-9, -10], [-9, -9], [-10, -9]])),
    blurs: [],
    bgT,
    filter: [...IDENTITY_MATRIX],
    trans: null,
    sprites: [],
    layer: (g) => {
      const u = H / 1080;
      g.save();
      g.globalAlpha = alpha;
      const ts = 78 * u;
      const ss = 34 * u;
      g.font = `600 ${ts}px "LM Text", "Segoe UI", sans-serif`;
      const tw = Math.min(W * 0.86, g.measureText(card.title).width);
      g.font = `400 ${ss}px "LM Text", "Segoe UI", sans-serif`;
      const sw = card.sub ? Math.min(W * 0.86, g.measureText(card.sub).width) : 0;
      const pw = Math.max(tw, sw) + 120 * u;
      const ph = ts * 1.25 + (card.sub ? ss * 1.6 : 0) + 90 * u;
      const x = (W - pw) / 2;
      const y = (H - ph) / 2;
      g.fillStyle = "rgba(11, 11, 11, 0.55)";
      g.beginPath();
      g.roundRect(x, y, pw, ph, 28 * u);
      g.fill();
      g.textAlign = "center";
      g.textBaseline = "top";
      g.fillStyle = "#EDE8E1";
      g.font = `600 ${ts}px "LM Text", "Segoe UI", sans-serif`;
      g.fillText(card.title, W / 2, y + 45 * u, W * 0.86);
      if (card.sub) {
        g.fillStyle = "rgba(237, 232, 225, 0.72)";
        g.font = `400 ${ss}px "LM Text", "Segoe UI", sans-serif`;
        g.fillText(card.sub, W / 2, y + 45 * u + ts * 1.25 + ss * 0.3, W * 0.86);
      }
      g.restore();
    },
  };
}

/** Keycaps as Lux draws them (LUX/Button key): a paper face, ink letters in the mono face, the lip under it. */
function drawKeys(g: OffscreenCanvasRenderingContext2D, caps: string[], alpha: number, W: number, H: number, lift: number): void {
  const u = H / 1080;
  const h = 46 * u;
  const lip = 6 * u;
  const gap = 10 * u;
  g.save();
  g.globalAlpha = alpha;
  g.font = `700 ${20 * u}px "LM Mono", "Cascadia Mono", Consolas, monospace`;
  const widths = caps.map((c) => Math.max(h, g.measureText(c).width + 30 * u));
  const total = widths.reduce((a, b) => a + b, 0) + gap * (caps.length - 1);
  let x = (W - total) / 2;
  const y = H - H * 0.06 - h - lip - lift;
  g.textAlign = "center";
  g.textBaseline = "middle";
  caps.forEach((c, i) => {
    const w = widths[i];
    g.shadowColor = "rgba(0, 0, 0, 0.4)";
    g.shadowBlur = 14 * u;
    g.shadowOffsetY = 4 * u;
    g.fillStyle = "#B9B3AA";
    g.beginPath();
    g.roundRect(x, y + lip, w, h, 8 * u);
    g.fill();
    g.shadowColor = "transparent";
    g.fillStyle = "#EDE8E1";
    g.beginPath();
    g.roundRect(x, y, w, h, 8 * u);
    g.fill();
    g.fillStyle = "#0B0B0B";
    g.fillText(c, x + w / 2, y + h / 2 + u);
    x += w + gap;
  });
  g.restore();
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
/** The frame's place and how much of it is seen during a «card» transition (as it is otherwise). */
function cardMove(fr: { x: number; y: number; w: number; h: number; r: number }, tr: { kind: number; p: number } | null, H: number): { fr: { x: number; y: number; w: number; h: number; r: number }; fa: number } {
  if (!tr || TRANS_KINDS[tr.kind] !== "card") return { fr, fa: 1 };
  const out = tr.p < 0.5;
  // 0 where it rests, 1 off: cubic in going out, cubic out coming in
  const q = out ? (tr.p * 2) ** 3 : (1 - (tr.p - 0.5) * 2) ** 3;
  const s = 1 - 0.1 * q;
  const cx = fr.x + fr.w / 2;
  const cy = fr.y + fr.h / 2 + (out ? -1 : 1) * q * H * 0.3;
  return { fr: { x: cx - (fr.w * s) / 2, y: cy - (fr.h * s) / 2, w: fr.w * s, h: fr.h * s, r: fr.r * s }, fa: 1 - q };
}

export function sceneAt(t: number, W: number, H: number, c: Ctx, fps = 60): Scene {
  // the shutter is a share of a video frame; in a sped-up piece that is more of the recording
  fps = fps / rateAt(t, c.project.speeds);
  const { meta, project: p, log } = c;
  const look = p.look;
  const area = areaOf(meta, p.crop);
  const tr = transAt(t, p, meta.duration_ms / 1000);
  // «card»: the frame leaves upward, faster and faster (the first half), the next one rises and settles
  const { fr, fa } = cardMove(frameRect(W, H, look, area), tr, H);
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
  // «follow»: the cursor's place over the last 0.8 s, the later moments weighing more (a slow turn)
  let followAt: [number, number] | null = null;
  if (look.tiltMode === "follow" && look.tilt > 0.001 && log.moves.length) {
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let k = 0; k <= 8; k++) {
      const pt = pathAt(c.path, t * 1000 - k * 100);
      if (!pt) continue;
      sx += pt[0] * (9 - k);
      sy += pt[1] * (9 - k);
      sw += 9 - k;
    }
    if (sw) followAt = [Math.min(1, Math.max(0, (sx / sw - area.x) / area.w)), Math.min(1, Math.max(0, (sy / sw - area.y) / area.h))];
  }
  const quad = tiltQuad(fr, look.tilt, ...tiltAngles(look.tiltMode, followAt));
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
      if (look.cursorHalo && alpha > 0.01) {
        const hr = 34 * k * Math.max(0.8, s / 1.4);
        sprites.push({ x: x - hr, y: y - hr, w: 2 * hr, h: 2 * hr, alpha, halo: true });
      }
      if (alpha > 0.01) sprites.push({ x: x - cell.hx * k * s, y: y - cell.hy * k * s, w, h, uv: cell.uv, alpha });
    }
  }
  // the notes (inside the recording's frame) and the camera's picture (in its corner), on the 2D layer
  const all = p.notes.map((n) => [n, noteAlpha(n, t)] as const).filter(([, a]) => a > 0.01);
  // the hidden parts go to the shader (a mosaic under the picture), the rest to the 2D layer
  const notes = all.filter(([n]) => n.kind !== "blur");
  const blurs = all
    .filter(([n]) => n.kind === "blur")
    .map(([n]): [number, number, number, number] => [Math.min(n.x, n.x2) / meta.w, Math.min(n.y, n.y2) / meta.h, Math.max(n.x, n.x2) / meta.w, Math.max(n.y, n.y2) / meta.h]);
  const camSrc = look.camShow && c.camFrame ? c.camFrame(t) : null;
  const unit = H / 1080;
  const subs = look.subShow ? p.subtitles.filter((s) => t >= s.t0 && t < s.t1 && s.text.trim()) : [];
  if (fa < 1) for (const sp of sprites) sp.alpha *= fa;
  const key = look.keysShow ? keyAt(log, ms) : null;
  // the spotlight: where the cursor is (none when it is hidden or out of the view)
  const spotA = log.moves.length ? spotAt(p.spots, t) : 0;
  const spotP = spotA > 0.01 ? pathAt(c.path, ms) : null;
  const spot = spotP && inView(spotP[0], spotP[1]) ? { p: map(spotP[0], spotP[1]), r: 170 * kAt(spotP[0], spotP[1]), a: spotA } : null;
  const layer =
    notes.length || camSrc || subs.length || key || spot
      ? (g: OffscreenCanvasRenderingContext2D): void => {
          if (spot) {
            // the frame darkened, a soft round hole where the cursor is
            g.save();
            g.beginPath();
            g.roundRect(fr.x, fr.y, fr.w, fr.h, fr.r);
            g.clip();
            g.fillStyle = `rgba(0, 0, 0, ${0.62 * spot.a})`;
            g.fillRect(fr.x, fr.y, fr.w, fr.h);
            g.globalCompositeOperation = "destination-out";
            const grad = g.createRadialGradient(spot.p[0], spot.p[1], spot.r * 0.55, spot.p[0], spot.p[1], spot.r);
            grad.addColorStop(0, "rgba(0, 0, 0, 1)");
            grad.addColorStop(1, "rgba(0, 0, 0, 0)");
            g.fillStyle = grad;
            g.fillRect(spot.p[0] - spot.r, spot.p[1] - spot.r, 2 * spot.r, 2 * spot.r);
            g.restore();
          }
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
          // the keys above the subtitles when both are at the bottom
          if (key) drawKeys(g, key.caps, key.alpha, W, H, subs.length && look.subPos === "bottom" ? look.subSize * H * 2.6 : 0);
        }
      : null;
  return {
    W,
    H,
    layer,
    hinv: invert3(hm),
    blurs,
    frame: fr,
    shadow: look.shadow,
    crop: view,
    cropBefore: steps > 1 ? before : view,
    blurSteps: steps,
    // the background moves with the video's own time (no jump at a cut), after the title card
    bgT: ((p.intro?.dur ?? 0) + toVideo(t, p.cuts, meta.duration_ms / 1000, p.speeds)) * look.bgMotion,
    filter: filterMatrix(look.filter, look.filterAmount),
    trans: tr ? { kind: tr.kind, p: tr.p, fa, crop: viewAt(tr.aT, c) } : null,
    sprites,
  };
}
