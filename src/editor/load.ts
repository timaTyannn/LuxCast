/**
 * Opens a recording for the editor: what the shell knows (editor_info: meta, project, the last style,
 * the export folder, the backgrounds), the cursor's log, the cursors' atlas, the smoothed paths, the
 * project (a new one gets the planner's zooms).
 */
import { invoke, isTauri } from "@tauri-apps/api/core";
import { buildAtlas } from "./atlas.ts";
import { areaOf, planZooms, projectOf, smoothPath, type CursorLog, type Meta, type Project } from "./model.ts";
import { hex, type Bg, type Renderer } from "./render.ts";
import type { Ctx } from "./scene.ts";

export interface Info {
  id: string;
  meta: Meta;
  project: unknown;
  style: unknown;
  lang: string;
  out_label: string;
  out_path: string;
  backgrounds: string[];
  presets: Array<{ name: string; style: Record<string, unknown> }>;
}

/** In a plain browser (`bun run dev`): `editor.html?demo=<folder>` opens a recording's folder served by
 *  the dev server (meta.json, screen.mp4, cursor.json…), to look at the editor without Tauri. */
const demoBase = typeof location !== "undefined" && !isTauri() ? new URLSearchParams(location.search).get("demo") : null;
export const demo = !!demoBase;

/** A recording's file (`luxcast://`, served with ranges). */
export const fileUrl = (id: string, name: string): string => (demoBase ? `${demoBase}/${name}` : `http://luxcast.localhost/${id}/${name}`);
/** A library background. */
export const bgUrl = (name: string): string => `http://luxcast.localhost/bg/${name}`;

/** The shell, or the demo's stand-in for it. */
export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!demoBase) return invoke<T>(cmd, args);
  if (cmd === "editor_info") {
    const meta = (await fetch(`${demoBase}/meta.json`).then((r) => r.json())) as Meta;
    const project = await fetch(`${demoBase}/project.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const ru = navigator.language.startsWith("ru");
    return { id: meta.id, meta, project, style: {}, lang: ru ? "ru" : "en", out_label: ru ? "Видео\\LuxCast" : "Videos\\LuxCast", out_path: "", backgrounds: [], presets: [] } satisfies Info as T;
  }
  if (cmd === "app_view") return { lang: navigator.language.startsWith("ru") ? "ru" : "en" } as T;
  return null as T;
}

/** Lux's backgrounds (tools-spec §4.3): no accent colour (it is Lux's). Gradients top-left → bottom-right. */
export const GRADIENTS: Array<{ id: string; ru: string; en: string; a: string; b: string }> = [
  { id: "steel", ru: "Сталь", en: "Steel", a: "#2B3A48", b: "#7FA7C9" },
  { id: "moss", ru: "Мох", en: "Moss", a: "#26301F", b: "#9DBF8A" },
  { id: "ochre", ru: "Охра", en: "Ochre", a: "#3A3220", b: "#D9C26A" },
  { id: "night", ru: "Ночь", en: "Night", a: "#111111", b: "#2E2C29" },
  { id: "dusk", ru: "Сумерки", en: "Dusk", a: "#1A1A1A", b: "#4A4743" },
  { id: "dawn", ru: "Рассвет", en: "Dawn", a: "#3B2F4A", b: "#C7A3B8" },
];
/** Modern mesh backgrounds: soft patches of colour over a base (x, y, radius in parts of the frame). */
export const MESHES: Array<{ id: string; ru: string; en: string; base: string; blobs: Array<[number, number, number, string]> }> = [
  { id: "aurora", ru: "Аврора", en: "Aurora", base: "#0B1026", blobs: [[0.15, 0.2, 0.55, "#6D28D9"], [0.85, 0.15, 0.5, "#0EA5A5"], [0.8, 0.9, 0.55, "#DB2777"], [0.15, 0.9, 0.5, "#1D4ED8"]] },
  { id: "sunset", ru: "Закат", en: "Sunset", base: "#1F0A1A", blobs: [[0.1, 0.15, 0.6, "#F97316"], [0.9, 0.1, 0.5, "#FBBF24"], [0.85, 0.9, 0.6, "#BE185D"], [0.1, 0.85, 0.5, "#7C3AED"]] },
  { id: "ocean", ru: "Океан", en: "Ocean", base: "#04131F", blobs: [[0.2, 0.2, 0.6, "#0369A1"], [0.85, 0.25, 0.5, "#06B6D4"], [0.75, 0.9, 0.55, "#1E3A8A"], [0.1, 0.8, 0.5, "#0D9488"]] },
  { id: "neon", ru: "Неон", en: "Neon", base: "#07060B", blobs: [[0.15, 0.25, 0.45, "#FF2D95"], [0.85, 0.2, 0.45, "#00E5FF"], [0.8, 0.85, 0.5, "#7C3AED"], [0.2, 0.85, 0.45, "#22C55E"]] },
  { id: "lilac", ru: "Сирень", en: "Lilac", base: "#ECE9FF", blobs: [[0.15, 0.2, 0.6, "#C4B5FD"], [0.9, 0.15, 0.5, "#F5D0FE"], [0.8, 0.9, 0.6, "#A5B4FC"], [0.15, 0.9, 0.5, "#FBCFE8"]] },
  { id: "peach", ru: "Персик", en: "Peach", base: "#FFF1E8", blobs: [[0.1, 0.2, 0.6, "#FDBA74"], [0.9, 0.2, 0.5, "#FECDD3"], [0.8, 0.9, 0.6, "#F9A8D4"], [0.2, 0.85, 0.5, "#FDE68A"]] },
  { id: "mint", ru: "Мята", en: "Mint", base: "#ECFDF5", blobs: [[0.15, 0.2, 0.6, "#99F6E4"], [0.85, 0.15, 0.5, "#BAE6FD"], [0.85, 0.9, 0.55, "#A7F3D0"], [0.15, 0.9, 0.5, "#D9F99D"]] },
  { id: "graphite", ru: "Графит", en: "Graphite", base: "#121212", blobs: [[0.2, 0.2, 0.6, "#34343A"], [0.85, 0.2, 0.5, "#3B3A37"], [0.8, 0.9, 0.6, "#1F1F22"], [0.2, 0.9, 0.5, "#4A4743"]] },
];

/**
 * Live backgrounds: a pattern the shader draws (render.ts, LIVE) in a base and four colours, moving
 * with the video. Written for LuxCast; the looks are the kind modern product pages use.
 */
export const LIVES: Array<{ id: string; ru: string; en: string; style: number; base: string; pal: [string, string, string, string] }> = [
  { id: "aurora", ru: "Сияние", en: "Aurora", style: 0, base: "#04060F", pal: ["#2DD4BF", "#38BDF8", "#A78BFA", "#F472B6"] },
  { id: "aurora-warm", ru: "Тёплое сияние", en: "Warm aurora", style: 0, base: "#0C0506", pal: ["#FB923C", "#F43F5E", "#FBBF24", "#C084FC"] },
  { id: "silk", ru: "Шёлк", en: "Silk", style: 1, base: "#0E0718", pal: ["#7C3AED", "#F0ABFC", "#4F46E5", "#DB2777"] },
  { id: "silk-gold", ru: "Золотой шёлк", en: "Golden silk", style: 1, base: "#100A02", pal: ["#B45309", "#FDE68A", "#92400E", "#F59E0B"] },
  { id: "plasma", ru: "Плазма", en: "Plasma", style: 2, base: "#05050A", pal: ["#2563EB", "#7C3AED", "#DB2777", "#06B6D4"] },
  { id: "deep", ru: "Глубина", en: "Deep sea", style: 2, base: "#020B12", pal: ["#0E7490", "#22D3EE", "#1E3A8A", "#14B8A6"] },
  { id: "rays", ru: "Лучи", en: "Rays", style: 3, base: "#03060C", pal: ["#93C5FD", "#E0F2FE", "#60A5FA", "#C4B5FD"] },
  { id: "grain", ru: "Зерно", en: "Grain", style: 4, base: "#1A0F2E", pal: ["#FB7185", "#F59E0B", "#8B5CF6", "#06B6D4"] },
  { id: "grain-light", ru: "Светлое зерно", en: "Light grain", style: 4, base: "#F1ECFF", pal: ["#C4B5FD", "#FBCFE8", "#A5F3FC", "#FDE68A"] },
  { id: "threads", ru: "Нити", en: "Threads", style: 5, base: "#06060A", pal: ["#22D3EE", "#A78BFA", "#F472B6", "#FBBF24"] },
  { id: "dither", ru: "Растр", en: "Dither", style: 6, base: "#0B0B0B", pal: ["#EDE8E1", "#5A5752", "#EDE8E1", "#5A5752"] },
  { id: "iris", ru: "Перламутр", en: "Iridescent", style: 7, base: "#EEEAF8", pal: ["#C4B5FD", "#F9A8D4", "#99F6E4", "#FDE68A"] },
  { id: "grid", ru: "Сетка", en: "Grid", style: 8, base: "#05070B", pal: ["#60A5FA", "#8B5CF6", "#38BDF8", "#F472B6"] },
  { id: "hills", ru: "Холмы", en: "Hills", style: 9, base: "#0B1026", pal: ["#F97316", "#DB2777", "#7C3AED", "#1E3A8A"] },
];

/** A live background as CSS, until its real picture is drawn. */
export function liveCss(id: string): string {
  const l = LIVES.find((x) => x.id === id) ?? LIVES[0];
  return `linear-gradient(135deg, ${l.base} 10%, ${l.pal[0]} 45%, ${l.pal[1]} 75%, ${l.pal[2]})`;
}

/** A mesh as CSS (the swatch): radial gradients over the base. */
export function meshCss(id: string): string {
  const m = MESHES.find((x) => x.id === id) ?? MESHES[0];
  const layers = m.blobs.map(([x, y, r, c]) => `radial-gradient(circle at ${x * 100}% ${y * 100}%, ${c} 0, ${c}00 ${r * 130}%)`);
  return `${layers.join(", ")}, ${m.base}`;
}

export const COLORS: Array<{ id: string; ru: string; en: string; c: string }> = [
  { id: "black", ru: "Чёрный", en: "Black", c: "#0B0B0B" },
  { id: "graphite", ru: "Графит", en: "Graphite", c: "#242424" },
  { id: "paper", ru: "Бумага", en: "Paper", c: "#EDE8E1" },
  { id: "steel", ru: "Сталь", en: "Steel", c: "#7FA7C9" },
  { id: "moss", ru: "Мох", en: "Moss", c: "#9DBF8A" },
  { id: "ochre", ru: "Охра", en: "Ochre", c: "#D9C26A" },
];

export interface Opened {
  info: Info;
  ctx: Ctx;
  atlas: OffscreenCanvas;
}

export async function open(id: string | null): Promise<Opened> {
  const info = await call<Info>("editor_info", { id });
  const rid = info.id;
  const log = await fetch(fileUrl(rid, "cursor.json"))
    .then((r) => (r.ok ? (r.json() as Promise<CursorLog>) : null))
    .catch(() => null);
  const cursor: CursorLog = log ?? { version: 1, w: info.meta.w, h: info.meta.h, moves: [], clicks: [], shapes: [], kinds: [] };
  const project: Project = projectOf(info.project, info.meta, info.style);
  if (!info.project) {
    // a new project: the planner's zooms at the last style's depth
    const a = areaOf(info.meta, project.crop);
    project.zooms = planZooms(cursor, a.w, a.h, info.meta.duration_ms / 1000, project.look.zoomDepth, [], a.x, a.y);
    project.autoDone = true;
    if (!info.meta.system_audio) project.volume.system = 0;
    if (!info.meta.mic) project.volume.mic = 0;
  }
  const { canvas, cells } = await buildAtlas(cursor.kinds, (f) => fileUrl(rid, f));
  const ctx: Ctx = { meta: info.meta, project, log: cursor, path: smoothPath(cursor.moves, project.look.cursorSmooth, cursor.clicks), cells };
  return { info, ctx, atlas: canvas };
}

/** The colours a background is made of, «#rrggbb», in the order «Colours» shows them (none for a picture). */
export function presetColors(bg: string): string[] {
  const [kind, name] = bg.split(":");
  if (kind === "live") {
    const l = LIVES.find((x) => x.id === name) ?? LIVES[0];
    return [l.base, ...l.pal];
  }
  if (kind === "mesh") {
    const m = MESHES.find((x) => x.id === name) ?? MESHES[0];
    return [m.base, ...m.blobs.map((b) => b[3])];
  }
  if (kind === "color") return [COLORS.find((c) => c.id === name)?.c ?? "#0B0B0B"];
  if (kind === "gradient") {
    const g = GRADIENTS.find((x) => x.id === name) ?? GRADIENTS[0];
    return [g.a, g.b];
  }
  return [];
}

/** A background's colours with the ones changed by hand (`custom`: the look's bgColors) put over them. */
export function colorsOf(bg: string, custom: string): string[] {
  const own = custom ? custom.split(",") : [];
  return presetColors(bg).map((c, i) => (own[i] ? `#${own[i]}` : c));
}

/** The background a look names, for the renderer (a picture is loaded), in its colours. */
export async function background(bg: string, custom = ""): Promise<Bg> {
  const [kind, name] = bg.split(":");
  const cs = colorsOf(bg, custom).map(hex);
  if (kind === "color") return { kind: "color", c: cs[0] };
  if (kind === "live") {
    const l = LIVES.find((x) => x.id === name) ?? LIVES[0];
    return { kind: "live", style: l.style, base: cs[0], pal: cs.slice(1) };
  }
  if (kind === "mesh") {
    const m = MESHES.find((x) => x.id === name) ?? MESHES[0];
    return { kind: "mesh", base: cs[0], blobs: m.blobs.map(([x, y, r], i) => ({ x, y, r, c: cs[i + 1] })) };
  }
  if (kind === "image" && name) {
    try {
      const r = await fetch(bgUrl(name));
      if (r.ok) return { kind: "image", bitmap: await createImageBitmap(await r.blob()) };
    } catch {
      // gone: the default gradient below
    }
  }
  if (kind === "gradient") return { kind: "gradient", a: cs[0], b: cs[1] };
  const g = GRADIENTS[0];
  return { kind: "gradient", a: hex(g.a), b: hex(g.b) };
}

/** Puts a recording's look into the renderer (the background, the cursors). */
export async function prepare(r: Renderer, o: Opened): Promise<void> {
  r.setAtlas(o.atlas);
  r.setBackground(await background(o.ctx.project.look.bg, o.ctx.project.look.bgColors));
}
