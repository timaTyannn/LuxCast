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

/** The background a look names, for the renderer (a picture is loaded). */
export async function background(bg: string): Promise<Bg> {
  const [kind, name] = bg.split(":");
  if (kind === "color") return { kind: "color", c: hex(COLORS.find((c) => c.id === name)?.c ?? "#0B0B0B") };
  if (kind === "mesh") {
    const m = MESHES.find((x) => x.id === name) ?? MESHES[0];
    return { kind: "mesh", base: hex(m.base), blobs: m.blobs.map(([x, y, r, c]) => ({ x, y, r, c: hex(c) })) };
  }
  if (kind === "image" && name) {
    try {
      const r = await fetch(bgUrl(name));
      if (r.ok) return { kind: "image", bitmap: await createImageBitmap(await r.blob()) };
    } catch {
      // gone: the default gradient below
    }
  }
  const g = GRADIENTS.find((x) => x.id === name) ?? GRADIENTS[0];
  return { kind: "gradient", a: hex(g.a), b: hex(g.b) };
}

/** Puts a recording's look into the renderer (the background, the cursors). */
export async function prepare(r: Renderer, o: Opened): Promise<void> {
  r.setAtlas(o.atlas);
  r.setBackground(await background(o.ctx.project.look.bg));
}
