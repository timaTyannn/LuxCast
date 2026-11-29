/**
 * The picker (src-tauri/src/record.rs, label `pick`), after Lux's И-06: a transparent window over the
 * monitor under the cursor. The live desktop under a 55 % shade, clear inside the choice:
 * - «Area»: drag a rectangle (the last one is offered again), move it, pull its handles;
 * - «Window»: the window under the cursor lights up, a click takes it (it is recorded itself, followed
 *   wherever it goes and seen when covered);
 * - «Screen»: the whole monitor.
 * The panel: the mode, «PC sound», «Microphone», «Start» (Enter); Esc leaves. Then 3-2-1 in the
 * choice's centre and, while an area records, only its four corners (the shell makes the window
 * click-through and keeps it out of the video).
 */
import "./overlay.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { setLang, t } from "../common/i18n.ts";
import { svg } from "../common/icons.ts";

interface Win {
  hwnd: number;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
}
type Mode = "area" | "window" | "screen";
interface PickInfo {
  mode: Mode;
  w: number;
  h: number;
  scale: number;
  windows: Win[];
  last: [number, number, number, number] | null;
  system_audio: boolean;
  mic: boolean;
  countdown: boolean;
  lang: string;
}
interface RecordState {
  state: string;
  mode: string;
  error: string | null;
}
/** A rectangle in CSS px. */
interface Sel {
  x: number;
  y: number;
  w: number;
  h: number;
  hwnd?: number;
}

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d")!;
const bar = document.createElement("div");
const chip = document.createElement("div");
const hint = document.createElement("div");
const count = document.createElement("div");
const corners = document.createElement("div");
const toast = document.createElement("div");

let info: PickInfo | null = null;
let mode: Mode = "area";
let sel: Sel | null = null;
let hoverWin: Sel | null = null;
let opts = { system_audio: true, mic: false };
let phase: "pick" | "count" | "rec" = "pick";
let drag: { kind: "new" | "move" | "resize"; x0: number; y0: number; start: Sel | null; edge?: string } | null = null;
let timer = 0;

function boot(): void {
  document.body.className = "ov";
  canvas.className = "pk-canvas";
  bar.className = "pk-bar";
  chip.className = "pk-chip";
  hint.className = "pk-hint";
  count.className = "pk-count";
  corners.className = "pk-corners";
  corners.innerHTML = "<i></i><i></i><i></i><i></i>";
  toast.className = "pk-toast";
  document.body.append(canvas, chip, hint, bar, count, corners, toast);
  window.addEventListener("resize", () => {
    fit();
    draw();
  });
  canvas.addEventListener("pointerdown", down);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    if (phase === "pick") void close();
  });
  window.addEventListener("keydown", key);
  if (!isTauri()) return demo();
  void listen<PickInfo>("luxcast://pick", (e) => load(e.payload));
  void listen<RecordState>("luxcast://record", (e) => onState(e.payload));
  invoke<PickInfo | null>("pick_info").then((s) => s && load(s), () => undefined);
}

/** The page in a plain browser (`bun run dev`, /pick.html): a stand-in desktop to look at. */
function demo(): void {
  document.body.style.background = "linear-gradient(135deg, #2f3a52, #6b5240)";
  load({ mode: "area", w: innerWidth, h: innerHeight, scale: 1, windows: [{ hwnd: 1, x: 120, y: 90, w: 640, h: 400, title: "Demo" }], last: [160, 120, 760, 430], system_audio: true, mic: false, countdown: true, lang: navigator.language.startsWith("ru") ? "ru" : "en" });
}

function load(p: PickInfo): void {
  info = p;
  setLang(p.lang);
  mode = p.mode;
  opts = { system_audio: p.system_audio, mic: p.mic };
  phase = "pick";
  window.clearInterval(timer);
  count.classList.remove("on");
  corners.classList.remove("on");
  toast.classList.remove("on");
  const z = k();
  sel = mode === "screen" ? full() : mode === "area" && p.last ? { x: p.last[0] * z, y: p.last[1] * z, w: p.last[2] * z, h: p.last[3] * z } : null;
  fit();
  buildBar();
  draw();
}

/** The shell's state: a failed start brings the picker back with the reason; a stop ends the corners. */
function onState(s: RecordState): void {
  if (s.state === "error" && phase !== "pick") {
    phase = "pick";
    corners.classList.remove("on");
    buildBar();
    draw();
    say(t("pkFailed"), s.error ?? "", true);
  } else if (!["rec", "paused", "countdown", "starting"].includes(s.state) && phase === "rec") {
    phase = "pick";
    corners.classList.remove("on");
  }
}

/** CSS px per physical px. */
const k = (): number => (info ? innerWidth / info.w : 1);
const full = (): Sel => ({ x: 0, y: 0, w: innerWidth, h: innerHeight });

function fit(): void {
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  canvas.style.width = `${innerWidth}px`;
  canvas.style.height = `${innerHeight}px`;
}

// ---------------------------------------------------------------- drawing

function draw(): void {
  const dpr = devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (phase !== "pick") {
    chip.classList.remove("on");
    hint.classList.remove("on");
    return;
  }
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.rect(0, 0, innerWidth, innerHeight);
  const hole = sel ?? (hoverWin && !drag ? hoverWin : null);
  if (hole) ctx.rect(hole.x + hole.w, hole.y, -hole.w, hole.h);
  ctx.fill("evenodd");
  if (hoverWin && !drag && (!sel || mode === "window") && hoverWin !== sel) {
    ctx.strokeStyle = "rgba(237, 232, 225, 0.6)";
    ctx.lineWidth = 2;
    ctx.strokeRect(hoverWin.x + 1, hoverWin.y + 1, hoverWin.w - 2, hoverWin.h - 2);
  }
  if (sel) {
    // a dashed paper 1.5 frame (8 / 5) and, for an area, 8 handles 8 × 8
    ctx.strokeStyle = "#ede8e1";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(sel.x + 0.75, sel.y + 0.75, sel.w - 1.5, sel.h - 1.5);
    ctx.setLineDash([]);
    if (mode === "area") {
      ctx.fillStyle = "#ede8e1";
      for (const [hx, hy] of handles(sel)) ctx.fillRect(Math.round(hx) - 4, Math.round(hy) - 4, 8, 8);
    }
  }
  paintChip();
  hint.innerHTML = `${mode === "window" ? t("pkHintWindow") : t("pkHint")}<br><span>${t("pkHintKeys")}</span>`;
  hint.classList.toggle("on", !sel && !drag && mode !== "screen");
}

function paintChip(): void {
  if (!sel || phase !== "pick" || !info) {
    chip.classList.remove("on");
    return;
  }
  chip.innerHTML = `<b>${Math.round(sel.w / k())}</b><i>×</i><b>${Math.round(sel.h / k())}</b>`;
  chip.style.left = `${Math.max(0, sel.x)}px`;
  chip.style.top = `${sel.y >= 34 ? sel.y - 34 : sel.y + 8}px`;
  chip.classList.add("on");
}

function handles(s: Sel): Array<[number, number, string]> {
  const { x, y, w, h } = s;
  return [
    [x, y, "nw"],
    [x + w / 2, y, "n"],
    [x + w, y, "ne"],
    [x + w, y + h / 2, "e"],
    [x + w, y + h, "se"],
    [x + w / 2, y + h, "s"],
    [x, y + h, "sw"],
    [x, y + h / 2, "w"],
  ];
}

// ---------------------------------------------------------------- the mouse

const clamp = (v: number, a: number, b: number): number => Math.min(Math.max(v, a), b);
function norm(x0: number, y0: number, x1: number, y1: number): Sel {
  const l = clamp(Math.min(x0, x1), 0, innerWidth);
  const tp = clamp(Math.min(y0, y1), 0, innerHeight);
  return { x: l, y: tp, w: clamp(Math.max(x0, x1), 0, innerWidth) - l, h: clamp(Math.max(y0, y1), 0, innerHeight) - tp };
}

/** The topmost window under a point (the list is topmost first). */
function windowAt(x: number, y: number): Sel | null {
  if (!info) return null;
  const z = k();
  const w = info.windows.find((r) => x >= r.x * z && x <= (r.x + r.w) * z && y >= r.y * z && y <= (r.y + r.h) * z);
  return w ? { x: w.x * z, y: w.y * z, w: w.w * z, h: w.h * z, hwnd: w.hwnd } : null;
}

function down(e: PointerEvent): void {
  if (e.button !== 0 || phase !== "pick") return;
  const x = e.clientX;
  const y = e.clientY;
  if (mode === "window") {
    const w = windowAt(x, y);
    if (w) sel = w;
    buildBar();
    return draw();
  }
  if (mode === "screen") {
    sel = full();
    buildBar();
    return draw();
  }
  if (sel) {
    const edge = handles(sel).find(([hx, hy]) => Math.abs(hx - x) < 8 && Math.abs(hy - y) < 8)?.[2];
    if (edge) {
      drag = { kind: "resize", x0: x, y0: y, start: { ...sel }, edge };
      return;
    }
    if (x >= sel.x && x <= sel.x + sel.w && y >= sel.y && y <= sel.y + sel.h) {
      drag = { kind: "move", x0: x, y0: y, start: { ...sel } };
      return;
    }
  }
  drag = { kind: "new", x0: x, y0: y, start: null };
}

function move(e: PointerEvent): void {
  if (phase !== "pick") return;
  if (!drag) {
    if (mode === "window" || (mode === "area" && !sel)) {
      const w = windowAt(e.clientX, e.clientY);
      if (w?.hwnd !== hoverWin?.hwnd) {
        hoverWin = w;
        draw();
      }
    }
    canvas.style.cursor = cursorAt(e.clientX, e.clientY);
    return;
  }
  const dx = e.clientX - drag.x0;
  const dy = e.clientY - drag.y0;
  if (drag.kind === "new") {
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
    sel = norm(drag.x0, drag.y0, e.clientX, e.clientY);
  } else if (drag.kind === "move" && drag.start) {
    const s = drag.start;
    sel = { ...s, x: clamp(s.x + dx, 0, innerWidth - s.w), y: clamp(s.y + dy, 0, innerHeight - s.h) };
  } else if (drag.kind === "resize" && drag.start) {
    const s = drag.start;
    let [x0, y0, x1, y1] = [s.x, s.y, s.x + s.w, s.y + s.h];
    if (drag.edge!.includes("w")) x0 += dx;
    if (drag.edge!.includes("e")) x1 += dx;
    if (drag.edge!.includes("n")) y0 += dy;
    if (drag.edge!.includes("s")) y1 += dy;
    sel = norm(x0, y0, x1, y1);
  }
  placeBar();
  draw();
}

function up(e: PointerEvent): void {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === "new" && (!sel || sel.w < 16 || sel.h < 16)) {
    // a click: the window under it is the area, else the whole monitor
    const w = windowAt(e.clientX, e.clientY);
    sel = w ? { x: w.x, y: w.y, w: w.w, h: w.h } : full();
  }
  buildBar();
  draw();
}

function cursorAt(x: number, y: number): string {
  if (mode === "window") return "pointer";
  if (mode !== "area" || !sel) return "crosshair";
  const edge = handles(sel).find(([hx, hy]) => Math.abs(hx - x) < 8 && Math.abs(hy - y) < 8)?.[2];
  if (edge) return `${edge}-resize`;
  return x >= sel.x && x <= sel.x + sel.w && y >= sel.y && y <= sel.y + sel.h ? "move" : "crosshair";
}

// ---------------------------------------------------------------- the panel

function buildBar(): void {
  bar.innerHTML = "";
  const seg = (id: Mode, ic: string, text: string, n: string): void => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pk-seg${mode === id ? " on" : ""}`;
    b.innerHTML = `${svg(ic, 14)}<span>${text}</span><kbd>${n}</kbd>`;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      setMode(id);
    });
    bar.append(b);
  };
  const line = (): void => void bar.append(Object.assign(document.createElement("i"), { className: "pk-line" }));
  const toggle = (key: keyof typeof opts, on: string, off: string, text: string): void => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `pk-toggle${opts[key] ? " on" : ""}`;
    b.innerHTML = `${svg(opts[key] ? on : off, 14)}<span>${text}</span>`;
    b.setAttribute("aria-pressed", String(opts[key]));
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      opts[key] = !opts[key];
      buildBar();
    });
    bar.append(b);
  };
  seg("area", "area", t("modeArea"), "1");
  seg("window", "window", t("modeWindow"), "2");
  seg("screen", "screen", t("modeScreen"), "3");
  line();
  toggle("system_audio", "vol", "volOff", t("systemAudio"));
  toggle("mic", "mic", "micOff", t("mic"));
  line();
  const go = document.createElement("button");
  go.type = "button";
  go.className = "pk-go";
  go.innerHTML = `<i></i><span>${t("pkStart")}</span>`;
  go.disabled = !sel;
  go.addEventListener("click", (e) => {
    e.stopPropagation();
    start();
  });
  bar.append(go);
  const x = document.createElement("button");
  x.type = "button";
  x.className = "pk-x";
  x.innerHTML = svg("x", 12);
  x.title = t("pkClose");
  x.addEventListener("click", (e) => {
    e.stopPropagation();
    void close();
  });
  bar.append(x);
  bar.classList.toggle("on", phase === "pick");
  placeBar();
}

/** Under the choice by its right edge, 14 below; else above it, else inside its bottom; centred low with nothing chosen. */
function placeBar(): void {
  const go = bar.querySelector<HTMLButtonElement>(".pk-go");
  if (go) go.disabled = !sel;
  const w = bar.offsetWidth || 720;
  const h = bar.offsetHeight || 52;
  if (!sel || mode === "screen") {
    bar.style.transform = `translate(${(innerWidth - w) / 2}px, ${innerHeight - h - 120}px)`;
    return;
  }
  const x = clamp(sel.x + sel.w - w, 8, innerWidth - w - 8);
  let y = sel.y + sel.h + 14;
  if (y + h > innerHeight - 8) y = sel.y - h - 14;
  if (y < 8) y = sel.y + sel.h - h - 24;
  bar.style.transform = `translate(${x}px, ${y}px)`;
}

function setMode(m: Mode): void {
  mode = m;
  if (m === "screen") sel = full();
  else if (m === "window") sel = null;
  else if (info?.last && (!sel || sel.hwnd !== undefined)) {
    const z = k();
    sel = { x: info.last[0] * z, y: info.last[1] * z, w: info.last[2] * z, h: info.last[3] * z };
  } else if (sel?.hwnd !== undefined) sel = { x: sel.x, y: sel.y, w: sel.w, h: sel.h };
  buildBar();
  draw();
}

// ---------------------------------------------------------------- start, countdown, corners

/** The choice in physical px of the monitor. */
function rectPx(): [number, number, number, number] | null {
  if (!sel || !info) return null;
  const f = 1 / k();
  return [Math.round(sel.x * f), Math.round(sel.y * f), Math.round(sel.w * f), Math.round(sel.h * f)];
}

async function start(): Promise<void> {
  const r = rectPx();
  if (!r || phase !== "pick") return;
  const hwnd = mode === "window" ? sel?.hwnd : undefined;
  if (mode === "window" && hwnd === undefined) return;
  phase = "count";
  bar.classList.remove("on");
  draw();
  if (!isTauri()) return countdown(true);
  try {
    const st = await invoke<RecordState>("pick_start", { mode, rect: mode === "area" ? r : null, hwnd: hwnd ?? null, systemAudio: opts.system_audio, mic: opts.mic });
    if (st.state === "countdown") countdown(false);
    else showCorners();
  } catch (e) {
    phase = "pick";
    buildBar();
    draw();
    say(t("pkFailed"), String(e), true);
  }
}

/** 3, 2, 1 in the choice's centre, one a second; then the shell starts. */
function countdown(demo: boolean): void {
  let n = 3;
  count.textContent = String(n);
  const c = sel ?? full();
  count.style.left = `${c.x + c.w / 2 - 48}px`;
  count.style.top = `${c.y + c.h / 2 - 48}px`;
  count.classList.add("on");
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    n -= 1;
    if (n > 0) {
      count.textContent = String(n);
      return;
    }
    window.clearInterval(timer);
    count.classList.remove("on");
    showCorners();
    if (!demo) void invoke("pick_go").catch(() => undefined);
  }, 1000);
}

/** While an area records: 4 corners of 28, 5 outside it (none for a window or the whole screen). */
function showCorners(): void {
  phase = "rec";
  draw();
  if (!sel || mode !== "area") return;
  corners.style.left = `${sel.x - 5}px`;
  corners.style.top = `${sel.y - 5}px`;
  corners.style.width = `${sel.w + 10}px`;
  corners.style.height = `${sel.h + 10}px`;
  corners.classList.add("on");
}

async function close(): Promise<void> {
  window.clearInterval(timer);
  count.classList.remove("on");
  phase = "pick";
  if (isTauri()) await invoke("pick_cancel").catch(() => undefined);
}

function key(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    e.preventDefault();
    // during the countdown too: nothing records
    return void close();
  }
  if (phase !== "pick") return;
  if (e.key === "Enter") return void start();
  // 1, 2, 3: «Area», «Window», «Screen»; F: the whole monitor
  if (e.code === "Digit1") return setMode("area");
  if (e.code === "Digit2") return setMode("window");
  if (e.code === "Digit3" || e.code === "KeyF") return setMode("screen");
}

function say(title: string, line: string, err = false): void {
  toast.className = `pk-toast on${err ? " err" : ""}`;
  toast.innerHTML = "";
  const b = document.createElement("b");
  b.textContent = title;
  const s = document.createElement("span");
  s.textContent = line;
  toast.append(b, s);
  window.clearTimeout(Number(toast.dataset.t));
  toast.dataset.t = String(window.setTimeout(() => toast.classList.remove("on"), 5000));
}

boot();
