/**
 * The editor (editor.html; shell: src-tauri/src/editor.rs), after Lux's frames И-08 and И-09: the
 * preview drawn on the GPU (render.ts, the same drawing the export uses), the look on the right
 * (background, frame, cursor, zoom, sound, format), the transport, and the timeline with the picture,
 * the zooms (auto ones dashed) and the pieces cut out. Every change is saved by itself
 * (`project.json`), and the look becomes the style new recordings start with.
 *
 * With `?selftest=…` (LuxCast.exe --selftest, a hidden window) it runs src/editor/selftest.ts instead.
 */
import "./editor.css";
import { invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setLang, t, size as fmtSize } from "../common/i18n.ts";
import { svg } from "../common/icons.ts";
import { runExport, type Choice } from "./exporter.ts";
import { background, bgUrl, call as invoke, COLORS, colorsOf, demo, fileUrl, GRADIENTS, LIVES, liveCss, MESHES, meshCss, open, prepare, type Opened } from "./load.ts";
import { areaOf, BUILTIN_PRESETS, camera, cropOf, FILTERS, findPauses, musicGain, plainProject, SUB_BASE, TILT_MODES, TRANS_KINDS, transAt, lookOf, cutAt, keptRanges, NOTE_COLORS, normalizeCuts, normalizeSpeeds, outDuration, outSize, pathAt, planZooms, rateAt, smoothPath, SPEEDS, styleOf, toRecording, toVideo, ZOOM_DEPTHS, type Area, type Aspect, type Cut, type Note, type NoteColor, type NoteKind, type Project, type Music, type Speed, type Spot, type Sub, type TransKind, type Voice, type Zoom } from "./model.ts";
import { compose, MOODS, MUSIC_STYLES, TRACKS, type Mood } from "./musicgen.ts";
import { Renderer } from "./render.ts";
import { cardScene, sceneAt } from "./scene.ts";


// ---------------------------------------------------------------- state

let r: Renderer | null = null;
let o: Opened | null = null;
let viewCtx: GPUCanvasContext | null = null;
let dur = 0;
type Kind = "zoom" | "cut" | "speed" | "note" | "voice" | "spot" | "sub";
type Item = Zoom | Cut | Speed | Note | Voice;
/** A narration being recorded: where it starts (recording time). */
let voiceRec: { t0: number } | null = null;
/** The narration clips' players, by file. */
const voiceAudio = new Map<string, HTMLAudioElement>();
let sel: { kind: Kind; id: number } | null = null;
/** A note being placed on the preview (a press: a text's centre; a drag: an arrow or a box). */
let placing: Note | null = null;
let picking = false;
const undoStack: string[] = [];
const redoStack: string[] = [];
let saveTimer = 0;
let exporting = false;
let cancelExport = false;
let lastChoice: Choice = { format: "mp4", height: 1080, fps: 60, loudness: true, srt: true };
/** The recognizer's work going: its share done, or none. */
let sttRun: { pct: number } | null = null;
/** A title card shown on the preview (until playing or seeking), or none. */
let cardPreview: "intro" | "outro" | null = null;
/** The timeline's zoom (1: the whole recording fits). */
let tlZoom = 1;
/** The looks saved under a name (the settings' presets). */
let presets: Array<{ name: string; style: Record<string, unknown> }> = [];
let bgLib: string[] = [];
let outLabel = "";
let outPath = "";
/** While the crop is chosen on the preview: the rectangle so far (recording px). */
let cropDraft: Area | null = null;

const P = (): Project => o!.ctx.project;
const video = document.createElement("video");
video.crossOrigin = "anonymous";
video.preload = "auto";
video.muted = true;
video.playsInline = true;
const sounds: Record<"system" | "mic", HTMLAudioElement | null> = { system: null, mic: null };
/** The camera's picture (`camera.mp4`), kept with the recording's; its time = recording time − camStart. */
const camVideo = document.createElement("video");
camVideo.crossOrigin = "anonymous";
camVideo.preload = "auto";
camVideo.muted = true;
camVideo.playsInline = true;
let camStart = 0;
const hasCam = (): boolean => !!o?.info.meta.camera;

const $ = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const esc = (s: string): string => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

const app = $("div", "ed");
const head = $("header", "ed-head");
const stage = $("section", "ed-stage");
const view = $("canvas", "ed-view");
const tag = $("span", "ed-tag");
const side = $("aside", "ed-side");
const tr = $("div", "ed-tr");
const tl = $("section", "ed-tl");
const tlInner = $("div", "ed-tl-inner");
const popZoom = $("div", "ed-pop ed-pop-zoom");
const popExport = $("div", "ed-pop ed-pop-export");
const popMusic = $("div", "ed-pop ed-pop-music");
const toast = $("div", "ed-toast");
const cropUi = $("div", "ed-crop");

// ---------------------------------------------------------------- start

async function boot(): Promise<void> {
  document.body.className = "ed-body";
  stage.append(view, tag, cropUi);
  tl.append(tlInner);
  app.append(head, stage, side, tr, tl, popZoom, popExport, popMusic, toast);
  document.body.append(app);
  if (!isTauri() && !demo) {
    stage.innerHTML = `<p class="ed-empty">LuxCast</p>`;
    return;
  }
  const v = await invoke<{ lang: string }>("app_view").catch(() => null);
  setLang(v?.lang);
  // `--selftest editorlive` keeps the window hidden
  if (isTauri() && !new URLSearchParams(location.search).has("hidden")) void getCurrentWindow().show();
  r = await Renderer.create().catch(() => null);
  if (!r) {
    stage.innerHTML = `<p class="ed-empty">${esc(t("edNoGpu"))}</p>`;
    return;
  }
  viewCtx = r.attach(view);
  view.addEventListener("wheel", subtitlesWheel, { passive: false });
  // the demo (a plain browser) can draw any background alone, to look at them side by side
  if (demo) Object.assign(window, { luxBgPicture: async (bg: string, w: number, h: number, t: number) => URL.createObjectURL(await r!.picture(await background(bg), w, h, t)), luxCompose: compose, luxTracks: TRACKS, luxDemo: { P: () => P(), seek: (t: number) => seek(t), paint: () => paint() } });
  window.addEventListener("resize", () => {
    layout();
    paint();
    paintTimeline();
  });
  window.addEventListener("keydown", keys);
  window.addEventListener("pointerdown", (e) => {
    const target = e.target as Element;
    if (popZoom.classList.contains("on") && !popZoom.contains(target) && !target.closest?.(".ed-block") && !target.closest?.(".ed-view")) closePop();
    if (popExport.classList.contains("on") && !popExport.contains(target) && !target.closest?.(".ed-export") && !exporting) popExport.classList.remove("on");
    if (popMusic.classList.contains("on") && !popMusic.contains(target) && !target.closest?.(".ed-music-pick")) closeMusicList();
  });
  view.addEventListener("pointerdown", pickCentre);
  // the timeline: Ctrl + wheel zooms around the pointer, the wheel scrolls it when zoomed
  tl.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        setTlZoom(tlZoom * (e.deltaY < 0 ? 1.25 : 0.8), tOf(e.clientX), e.clientX);
      } else if (tlZoom > 1 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        tl.scrollLeft += e.deltaY;
      }
    },
    { passive: false },
  );
  view.addEventListener("pointerdown", placeNote);
  // a press on the title bar: logged with the windows' state (to find what keeps it from moving)
  head.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target as HTMLElement;
      uiLog(`titlebar press on ${el.tagName.toLowerCase()}.${String(el.className || "")} drag=${el.hasAttribute("data-tauri-drag-region")}`);
    },
    { capture: true },
  );
  video.addEventListener("seeked", paintAll);
  camVideo.addEventListener("seeked", () => paint());
  camVideo.addEventListener("loadeddata", () => paint());
  video.addEventListener("pause", () => {
    if (voiceRec) void toggleVoice();
    buildTransport();
    syncSounds(false);
  });
  if (isTauri()) void listen<string>("luxcast://editor", (e) => void load(e.payload));
  if (isTauri())
    void listen<{ stage: string; got: number; total: number | null }>("luxcast://stt", (e) => {
      if (!sttRun || e.payload.stage !== "run") return;
      sttRun.pct = e.payload.total ? Math.round((e.payload.got / e.payload.total) * 100) : 0;
      const el = side.querySelector(".ed-stt-run");
      if (el) el.textContent = t("edSubsRunning", `${sttRun.pct}%`);
    });
  await load(null);
}

async function load(id: string | null): Promise<void> {
  try {
    await flushSave();
    video.pause();
    o = await open(id);
  } catch (e) {
    stage.innerHTML = `<p class="ed-empty">${esc(t("edNoRecording"))}: ${esc(String(e))}</p>`;
    return;
  }
  setLang(o.info.lang);
  bgLib = o.info.backgrounds;
  presets = o.info.presets ?? [];
  outLabel = o.info.out_label;
  outPath = o.info.out_path;
  dur = o.info.meta.duration_ms / 1000;
  undoStack.length = 0;
  redoStack.length = 0;
  sel = null;
  cropDraft = null;
  pauses = null;
  cropUi.className = "ed-crop";
  cropUi.innerHTML = "";
  closePop();
  popExport.classList.remove("on");
  const rid = o.info.id;
  video.src = fileUrl(rid, "screen.mp4");
  for (const k of ["system", "mic"] as const) {
    sounds[k]?.pause();
    sounds[k] = o.info.meta[k === "system" ? "system_audio" : "mic"] ? new Audio(fileUrl(rid, soundFile(`${k}.wav`))) : null;
    if (sounds[k]) sounds[k]!.crossOrigin = "anonymous";
  }
  setVolumes();
  musicLevels = null;
  setMusic();
  camStart = (o.info.meta.camera_start_ms ?? 0) / 1000;
  if (o.info.meta.camera) {
    camVideo.src = fileUrl(rid, "camera.mp4");
    o.ctx.camFrame = () => (camVideo.readyState >= 2 ? camVideo : null);
  } else {
    camVideo.removeAttribute("src");
    camVideo.load();
  }
  await new Promise<void>((res) => {
    video.onloadeddata = () => res();
    video.onerror = () => res();
  });
  await prepare(r!, o);
  if (!stage.contains(view)) {
    stage.innerHTML = "";
    stage.append(view, tag, cropUi);
  }
  buildHead();
  buildSide();
  buildTransport();
  buildTimeline();
  layout();
  seek(keptRanges(P().cuts, dur)[0]?.[0] ?? 0);
  void thumbs();
  // a new project is saved at once (the planner's zooms are part of it)
  if (!o.info.project) saveSoon();
  // `--selftest flow`: once loaded, the window tries its title bar (dragging, closing), hidden
  if (new URLSearchParams(location.search).has("probe")) window.setTimeout(() => void import("../common/wintest.ts").then((m) => m.winTest()), 1500);
}

// ---------------------------------------------------------------- saving and undo

function snapshot(): void {
  undoStack.push(JSON.stringify(P()));
  if (undoStack.length > 80) undoStack.shift();
  redoStack.length = 0;
}

/** After a change: saved soon, the preview and the parts redrawn. `look`: the style too. */
function commit(look = false): void {
  saveSoon(look);
  paintAll();
}

function saveSoon(look = false): void {
  const s = head.querySelector(".ed-saved");
  if (s) s.textContent = t("edSaving");
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flushSave(look), 500);
}

async function flushSave(look = false): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  if (!o) return;
  await invoke("editor_save", { id: o.info.id, project: P() }).catch((e) => say(String(e), true));
  if (look) await invoke("editor_style", { style: styleOf(P().look) }).catch(() => undefined);
  const s = head.querySelector(".ed-saved");
  if (s) s.textContent = t("edSaved");
}

function undo(back: boolean): void {
  if (!o) return;
  const from = back ? undoStack : redoStack;
  const to = back ? redoStack : undoStack;
  const prev = from.pop();
  if (!prev) return;
  to.push(JSON.stringify(P()));
  o.ctx.project = JSON.parse(prev) as Project;
  o.ctx.path = smoothPath(o.ctx.log.moves, P().look.cursorSmooth, o.ctx.log.clicks);
  if (musicAudio?.src.split("/").pop() !== P().music?.file) setMusic();
  void background(P().look.bg, P().look.bgColors).then((b) => {
    r!.setBackground(b);
    paint();
  });
  sel = null;
  closePop();
  buildSide();
  buildTimeline();
  layout();
  commit(true);
}

// ---------------------------------------------------------------- the head

function buildHead(): void {
  const m = o!.info.meta;
  head.innerHTML = "";
  const left = $("div", "ed-head-left");
  left.innerHTML = `<svg class="logo" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5V3H9.5M21 14.5V21H14.5" fill="none" stroke="#ede8e1" stroke-width="2.2"/><path d="M12 7.2c.25 2.4 2.1 4.3 4.8 4.8-2.7.5-4.55 2.4-4.8 4.8-.25-2.4-2.1-4.3-4.8-4.8 2.7-.5 4.55-2.4 4.8-4.8Z" fill="#e09d69"/><circle cx="18" cy="6" r="2.3" fill="#e2574c"/></svg><b>LUXCAST</b>`;
  // back to the list of recordings (the main window); the editor closes, its project saved
  const back = $("button", "ed-back", `<span class="ed-back-arrow">${svg("arrow", 12)}</span><span>${esc(t("edRecordings"))}</span>`) as HTMLButtonElement;
  back.type = "button";
  back.title = t("edToHub");
  back.addEventListener("click", () => {
    if (exporting) return say(t("edBusyExport"), true);
    void flushSave().then(() => invoke("editor_hub"));
  });
  const name = $("button", "ed-name");
  name.type = "button";
  name.textContent = P().name;
  name.title = t("recRename");
  name.addEventListener("click", () => {
    const input = $("input", "ed-name-input") as HTMLInputElement;
    input.value = P().name;
    input.maxLength = 120;
    let closed = false;
    const done = (keep: boolean): void => {
      if (closed) return;
      closed = true;
      const v = input.value.trim();
      if (keep && v && v !== P().name) {
        snapshot();
        P().name = v;
        commit();
      }
      buildHead();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") done(true);
      if (e.key === "Escape") done(false);
    });
    input.addEventListener("blur", () => done(true));
    name.replaceWith(input);
    input.focus();
    input.select();
  });
  const meta = $("span", "ed-meta", `<b>${m.w}×${m.h}</b><span>${m.fps} fps</span>`);
  left.append(back, name, meta);
  const right = $("div", "ed-head-right");
  const saved = $("span", "ed-saved", t("edSaved"));
  const exp = $("button", "ed-btn paper ed-export", `${svg("export", 14)}<span>${t("edExport")}</span>`) as HTMLButtonElement;
  exp.type = "button";
  exp.addEventListener("click", () => {
    if (popExport.classList.contains("on") && !exporting) popExport.classList.remove("on");
    else if (!exporting) buildExport();
  });
  // the window's buttons; each press and a failed call go to the log (diag.rs)
  const win = (icon: string, title: string, name: string, f: () => Promise<unknown>): HTMLButtonElement => {
    const b = $("button", "ed-win", svg(icon, 10)) as HTMLButtonElement;
    b.type = "button";
    b.title = title;
    b.addEventListener("click", () => {
      uiLog(`window ${name}`);
      f().catch((e: unknown) => uiLog(`window ${name} failed: ${String(e)}`));
    });
    return b;
  };
  right.append(
    saved,
    exp,
    win("minus", t("minimize"), "minimize", () => getCurrentWindow().minimize()),
    win("area", t("edMaximize"), "maximize", () => getCurrentWindow().toggleMaximize()),
    win("close", t("edClose"), "close", () => flushSave().then(() => getCurrentWindow().close())),
  );
  head.append(left, right);
  head.setAttribute("data-tauri-drag-region", "");
  left.setAttribute("data-tauri-drag-region", "");
}

/** What «Find pauses» found, until applied or found again. */
let pauses: Array<[number, number]> | null = null;

/** The microphone's and the narration's players on their raw or cleaned files, as «Clean» says now. */
function setCleanSources(): void {
  if (!o) return;
  const at = video.currentTime;
  if (sounds.mic) {
    sounds.mic.pause();
    sounds.mic = new Audio(fileUrl(o.info.id, soundFile("mic.wav")));
    sounds.mic.crossOrigin = "anonymous";
    sounds.mic.currentTime = at;
    setVolumes();
  }
  for (const a of voiceAudio.values()) a.pause();
  voiceAudio.clear();
  syncSounds(!video.paused, true);
}

/** The live backgrounds' swatches: each drawn once by the renderer (a still at 6 s), kept for the session. */
const livePics = new Map<string, string>();
let livePicsBusy = false;
async function drawLivePics(done: () => void): Promise<void> {
  if (livePicsBusy || !r) return;
  livePicsBusy = true;
  try {
    for (const l of LIVES) {
      if (livePics.has(l.id)) continue;
      const blob = await r.picture(await background(`live:${l.id}`), 76, 76, 6);
      livePics.set(l.id, URL.createObjectURL(blob));
    }
  } catch (e) {
    uiLog(`live swatches: ${String(e)}`);
  } finally {
    livePicsBusy = false;
  }
  done();
}

/** The music's player for the preview, and the sound levels (recording time, 50 ms) it ducks under. */
let musicAudio: HTMLAudioElement | null = null;
let musicLevels: number[] | null = null;
let musicDuck = 1;

/** A length as m:ss. */
function fmtDur(s: number): string {
  const r = Math.round(s);
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
}

/** The video's full length with the title cards, s. */
function totalOut(): number {
  return (P().intro?.dur ?? 0) + outDuration(P().cuts, dur, P().speeds) + (P().outro?.dur ?? 0);
}

/** The side panel's «Music»: a file of one's own or a track composed here; its volume, ducking and fades. */
function buildMusic(): void {
  if (!o) return;
  const mu = section(t("edMusic"));
  const m = P().music;
  if (m) {
    const row = $("div", "ed-music-now", `${svg("audio", 13)}<span class="nm">${esc(m.name || m.file)}</span><span class="du">${fmtDur(m.dur)}</span>`);
    const off = $("button", "ed-link", esc(t("edMusicRemove"))) as HTMLButtonElement;
    off.type = "button";
    off.addEventListener("click", () => {
      snapshot();
      P().music = null;
      setMusic();
      buildSide();
      commit();
    });
    row.append(off);
    mu.append(row);
    const set = (f: (x: Music, v: number) => void) => (v: number): void => {
      f(P().music!, v);
      syncMusic(!video.paused);
    };
    const secs = (v: number): string => `${v.toFixed(1).replace(".", ",")} ${t("edSec")}`;
    slider(mu, t("edMusicVolume"), 0, 1, () => P().music!.volume, set((x, v) => (x.volume = v)), pct, { look: false });
    slider(mu, t("edMusicDuck"), 0, 0.9, () => P().music!.duck, set((x, v) => (x.duck = v)), pct, { look: false });
    slider(mu, t("edMusicFadeIn"), 0, 5, () => P().music!.fadeIn, set((x, v) => (x.fadeIn = v)), secs, { look: false, step: 0.1 });
    slider(mu, t("edMusicFadeOut"), 0, 8, () => P().music!.fadeOut, set((x, v) => (x.fadeOut = v)), secs, { look: false, step: 0.1 });
  }
  // the music list (tracks composed here, as long as the video) or a file of one's own
  const pick = $("button", `ed-btn ${m ? "line" : "paper"} ed-music-pick ed-gap-top`, `${svg("audio", 13)}<span>${esc(t("edMusicPick"))}</span>`) as HTMLButtonElement;
  pick.type = "button";
  pick.addEventListener("click", () => (popMusic.classList.contains("on") ? closeMusicList() : openMusicList(pick)));
  mu.append(pick);
  const own = $("button", "ed-btn line ed-gap-top", `${svg("plus", 13)}<span>${esc(t("edMusicOwn"))}</span>`) as HTMLButtonElement;
  own.type = "button";
  own.addEventListener("click", () => {
    if (!o) return;
    own.disabled = true;
    void invoke<{ file: string; name: string; dur_ms: number } | null>("music_import", { id: o.info.id })
      .then((c) => {
        if (c) useMusic(c.file, c.name, c.dur_ms / 1000);
      })
      .catch((e) => say(String(e), true))
      .finally(() => (own.disabled = false));
  });
  mu.append(own);
}
// ---------------------------------------------------------------- the music list

/** The list's filter, the track heard (its player), the openings already composed (blob URLs). */
let musicMood: Mood | "all" = "all";
let preview: { id: string; audio: HTMLAudioElement } | null = null;
const previews = new Map<string, string>();

/** 16-bit stereo samples as a WAV file. */
function wavOf(pcm: Int16Array): Blob {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o2: number, s2: string): void => {
    for (let i = 0; i < s2.length; i++) h.setUint8(o2 + i, s2.charCodeAt(i));
  };
  const bytes = pcm.byteLength;
  w(0, "RIFF");
  h.setUint32(4, 36 + bytes, true);
  w(8, "WAVEfmt ");
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true);
  h.setUint16(22, 2, true);
  h.setUint32(24, 48_000, true);
  h.setUint32(28, 48_000 * 4, true);
  h.setUint16(32, 4, true);
  h.setUint16(34, 16, true);
  w(36, "data");
  h.setUint32(40, bytes, true);
  return new Blob([h.buffer, pcm.buffer as ArrayBuffer], { type: "audio/wav" });
}

function stopPreview(): void {
  preview?.audio.pause();
  preview = null;
  popMusic.querySelectorAll(".ed-mplay.on").forEach((b) => {
    b.classList.remove("on");
    b.innerHTML = svg("play", 12);
  });
}

function closeMusicList(): void {
  stopPreview();
  popMusic.classList.remove("on");
}

/** The music list: the tracks by what they are for, each heard (its first 25 s) and put under the video. */
function openMusicList(anchor: HTMLElement): void {
  if (!o) return;
  stopPreview();
  popMusic.innerHTML = `<span class="micro">${esc(t("edMusicList"))}</span>`;
  const filters = $("div", "ed-chips ed-music-filters");
  for (const [id, label] of [["all", t("edMusicAll")], ...MOODS.map((m) => [m.id, m[lang()]])] as Array<[Mood | "all", string]>) {
    const b = $("button", `ed-chip${musicMood === id ? " on" : ""}`, `<span>${esc(label)}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => {
      musicMood = id;
      openMusicList(anchor);
    });
    filters.append(b);
  }
  const list = $("div", "ed-music-list");
  for (const tr of TRACKS.filter((x) => musicMood === "all" || x.mood === musicMood)) {
    const now = P().music?.src === tr.id;
    const row = $("div", `ed-mrow${now ? " now" : ""}`);
    const play = $("button", "ed-mplay", svg("play", 12)) as HTMLButtonElement;
    play.type = "button";
    play.title = t("edMusicListen");
    play.addEventListener("click", () => void hearTrack(tr, play));
    const style = MUSIC_STYLES.find((x) => x.id === tr.style)!;
    const mood = MOODS.find((x) => x.id === tr.mood)!;
    const txt = $("div", "ed-mtxt", `<b>${esc(tr[lang()])}</b><span>${esc(style[lang()])}, ${esc(mood[lang()].toLowerCase())}</span>`);
    const put = $("button", `ed-btn ${now ? "line" : "paper"} ed-mput`, `<span>${esc(now ? t("edMusicNow") : t("edMusicPut"))}</span>`) as HTMLButtonElement;
    put.type = "button";
    put.disabled = now;
    put.addEventListener("click", () => void putTrack(tr, put));
    row.append(play, txt, put);
    list.append(row);
  }
  popMusic.append(filters, list, $("p", "ed-note", esc(t("edMusicListNote"))));
  // beside the side panel, level with the button
  popMusic.classList.add("on");
  const a = anchor.getBoundingClientRect();
  const sr = side.getBoundingClientRect();
  const h = popMusic.offsetHeight;
  popMusic.style.left = `${Math.max(12, sr.left - popMusic.offsetWidth - 12)}px`;
  popMusic.style.top = `${Math.min(innerHeight - h - 12, Math.max(12, a.top - h / 2))}px`;
}

/** A track's opening heard (composed once, kept); a second click stops it. */
async function hearTrack(tr: (typeof TRACKS)[number], btn: HTMLButtonElement): Promise<void> {
  if (preview?.id === tr.id) {
    stopPreview();
    return;
  }
  stopPreview();
  if (!video.paused) video.pause();
  btn.classList.add("on", "busy");
  btn.innerHTML = "…";
  try {
    let url = previews.get(tr.id);
    if (!url) {
      url = URL.createObjectURL(wavOf(await compose(tr.style, 25, tr.seed)));
      previews.set(tr.id, url);
    }
    if (!btn.classList.contains("on")) return;
    const audio = new Audio(url);
    audio.volume = 0.8;
    audio.addEventListener("ended", stopPreview);
    preview = { id: tr.id, audio };
    btn.classList.remove("busy");
    btn.innerHTML = svg("stop", 12);
    await audio.play();
  } catch (e) {
    say(String(e), true);
    stopPreview();
  }
}

/** A track composed as long as the video, saved beside the recording and put under it. */
async function putTrack(tr: (typeof TRACKS)[number], btn: HTMLButtonElement): Promise<void> {
  if (!o) return;
  const id = o.info.id;
  stopPreview();
  btn.disabled = true;
  btn.innerHTML = `<span>${esc(t("edMusicComposingShort"))}</span>`;
  say(t("edMusicComposing"));
  try {
    const pcm = await compose(tr.style, totalOut() + 1, tr.seed);
    const name = tr[lang()];
    const c = await tauriInvoke<{ file: string; name: string; dur_ms: number }>("music_save", new Uint8Array(pcm.buffer), { headers: { "x-id": id, "x-name": encodeURIComponent(name) } });
    useMusic(c.file, name, c.dur_ms / 1000, tr.id);
    say(t("edMusicDone"));
    closeMusicList();
  } catch (e) {
    say(String(e), true);
    btn.disabled = false;
    btn.innerHTML = `<span>${esc(t("edMusicPut"))}</span>`;
  }
}

/** The music file put under the video, keeping the settings of the one before. */
function useMusic(file: string, name: string, len: number, src?: string): void {
  snapshot();
  const was = P().music;
  P().music = { file, name, dur: len, volume: was?.volume ?? 0.35, duck: was?.duck ?? 0.6, fadeIn: was?.fadeIn ?? 1, fadeOut: was?.fadeOut ?? 2.5, offset: 0, ...(src ? { src } : {}) };
  setMusic();
  buildSide();
  commit();
}

/** The preview's music player on the current file; the sound levels it ducks under, once. */
function setMusic(): void {
  musicAudio?.pause();
  musicAudio = null;
  const m = P().music;
  if (!o || !m) return;
  musicAudio = new Audio(fileUrl(o.info.id, m.file));
  musicAudio.crossOrigin = "anonymous";
  musicAudio.loop = true;
  if (!musicLevels) {
    void invoke<number[]>("audio_levels", { id: o.info.id, voices: P().voices.map((v) => [v.file, v.t0]) })
      .then((l) => (musicLevels = l ?? []))
      .catch(() => (musicLevels = []));
  }
  syncMusic(!video.paused);
}

/** The music at the playhead: its place in the video (title cards too), its volume through fades and ducking. */
function syncMusic(playing: boolean): void {
  const m = P().music;
  const a = musicAudio;
  if (!o || !m || !a) return;
  const lead = P().intro?.dur ?? 0;
  const vt = cardPreview === "outro" ? lead + outDuration(P().cuts, dur, P().speeds) : lead + toVideo(video.currentTime, P().cuts, dur, P().speeds);
  // under speech (or any sound, as the export does without a voice) a little quieter, eased
  const idx = Math.floor((video.currentTime * 1000) / 50);
  const loud = !!musicLevels && (musicLevels[idx] ?? -120) > -42;
  musicDuck += ((loud ? 1 - m.duck : 1) - musicDuck) * (loud ? 0.35 : 0.08);
  a.volume = Math.min(1, Math.max(0, musicGain(m, vt, totalOut()) * musicDuck));
  if (!playing || voiceRec) {
    if (!a.paused) a.pause();
    return;
  }
  const want = m.dur > 0 ? (m.offset + vt) % m.dur : m.offset + vt;
  if (a.paused || Math.abs(a.currentTime - want) > 0.25) a.currentTime = want;
  if (a.paused) void a.play().catch(() => undefined);
}

/** The side panel's «Pauses»: the dead stretches found, cut out or played at 4× in one go. */
function buildPauses(): void {
  if (!o) return;
  const pa = section(t("edPauses"));
  const find = $("button", `ed-btn ${pauses ? "line" : "paper"}`, `${svg("timer", 13)}<span>${esc(t("edPausesFind"))}</span>`) as HTMLButtonElement;
  find.type = "button";
  find.addEventListener("click", () => {
    if (!o) return;
    find.disabled = true;
    void invoke<number[]>("audio_levels", { id: o.info.id, voices: P().voices.map((v) => [v.file, v.t0]) })
      .then((levels) => {
        pauses = findPauses(levels ?? [], o!.ctx.log, dur, P().cuts);
        if (!pauses.length) say(t("edPausesNone"));
        buildSide();
      })
      .catch((e) => say(String(e), true))
      .finally(() => (find.disabled = false));
  });
  pa.append(find, $("p", "ed-note", esc(t("edPausesLine"))));
  if (!pauses?.length) return;
  const total = pauses.reduce((s, [a, b]) => s + (b - a), 0);
  pa.append($("p", "ed-note ed-strong", esc(t("edPausesFound", pauses.length, total.toFixed(1).replace(".", ",")))));
  const row = $("div", "ed-pop-actions");
  const apply = (how: "cut" | "speed"): void => {
    if (!pauses) return;
    snapshot();
    const base = Date.now();
    if (how === "cut") P().cuts = normalizeCuts([...P().cuts, ...pauses.map(([a, b], i) => ({ id: base + i, t0: a, t1: b }))], dur);
    else P().speeds = normalizeSpeeds([...P().speeds, ...pauses.map(([a, b], i) => ({ id: base + i, t0: a, t1: b, rate: 4 }))], dur);
    say(t(how === "cut" ? "edPausesCut" : "edPausesSped", pauses.length));
    pauses = null;
    buildSide();
    buildTimeline();
    commit();
  };
  const cut = $("button", "ed-btn line", `${svg("cut", 13)}<span>${esc(t("edPausesDoCut"))}</span>`) as HTMLButtonElement;
  cut.type = "button";
  cut.addEventListener("click", () => apply("cut"));
  const fast = $("button", "ed-btn line", `${svg("timer", 13)}<span>${esc(t("edPausesDoSpeed"))}</span>`) as HTMLButtonElement;
  fast.type = "button";
  fast.addEventListener("click", () => apply("speed"));
  row.append(cut, fast);
  pa.append(row);
}

/** The side panel's «Title cards»: one at the start, one at the end; their words and length; shown on the preview. */
function buildCards(): void {
  if (!o) return;
  const ca = section(t("edCards"));
  for (const which of ["intro", "outro"] as const) {
    toggle(ca, t(which === "intro" ? "edCardIntro" : "edCardOutro"), () => !!P()[which], (v) => {
      P()[which] = v ? { title: which === "intro" ? P().name : t("edCardThanks"), sub: "", dur: 2.5 } : null;
      cardPreview = v ? which : null;
    }, () => buildSide());
    const c = P()[which];
    if (!c) continue;
    const box = $("div", "ed-card");
    let first = true;
    const text = (value: string, placeholder: string, set: (v: string) => void): void => {
      const input = $("input", "ed-input") as HTMLInputElement;
      input.value = value;
      input.placeholder = placeholder;
      input.maxLength = 120;
      input.addEventListener("focus", () => {
        cardPreview = which;
        paint();
      });
      input.addEventListener("input", () => {
        if (first) snapshot();
        first = false;
        set(input.value);
        cardPreview = which;
        commit();
      });
      input.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Escape") input.blur();
      });
      box.append(input);
    };
    text(c.title, t("edCardTitle"), (v) => (c.title = v));
    text(c.sub, t("edCardSub"), (v) => (c.sub = v));
    ca.append(box);
    slider(ca, t("edCardDur"), 1, 8, () => c.dur, (v) => (c.dur = Math.round(v * 2) / 2), (v) => `${(Math.round(v * 2) / 2).toFixed(1).replace(".", ",")} ${t("edSeconds")}`, { look: false, step: 0.5 });
    const look = $("button", "ed-link", esc(t("edCardLook"))) as HTMLButtonElement;
    look.type = "button";
    look.addEventListener("click", () => {
      video.pause();
      cardPreview = which;
      paint();
    });
    ca.append(look);
  }
}

/** The side panel's «Subtitles»: recognize speech (the settings' way), then the lines to correct, how they show. */
function buildSubs(): void {
  if (!o) return;
  const look = (): Project["look"] => P().look;
  const su = section(t("edSubs"));
  if (sttRun) {
    su.append($("p", "ed-note ed-stt-run", esc(t("edSubsRunning", `${sttRun.pct}%`))));
    return;
  }
  const recognize = $("button", `ed-btn ${P().subtitles.length ? "line" : "paper"}`, `${svg("edit", 13)}<span>${esc(P().subtitles.length ? t("edSubsAgain") : t("edSubsMake"))}</span>`) as HTMLButtonElement;
  recognize.type = "button";
  const how = $("p", "ed-note", "");
  void invoke<{ mode: string; model: string; local_bin: boolean; local_models: string[]; keys: Record<string, boolean> }>("stt_status")
    .then((st) => {
      if (!st) return;
      const ready = st.mode === "local" ? st.local_bin && st.local_models.includes(st.model) : st.mode === "custom" || !!st.keys[st.mode];
      const name = st.mode === "local" ? t("edSubsLocal", st.model) : st.mode === "openai" ? "OpenAI" : st.mode === "groq" ? "Groq" : t("sttCustom");
      how.innerHTML = `${esc(ready ? t("edSubsHow", name) : t("edSubsNotReady", name))} <button type="button" class="ed-link inline">${esc(t("edSubsSetup"))}</button>`;
      how.querySelector("button")!.addEventListener("click", () => void invoke("editor_settings").catch(() => undefined));
      recognize.disabled = !ready;
    })
    .catch(() => undefined);
  recognize.addEventListener("click", () => {
    if (!o || sttRun) return;
    sttRun = { pct: 0 };
    buildSide();
    void invoke<Array<{ t0: number; t1: number; text: string }>>("stt_run", { id: o.info.id, voices: P().voices.map((v) => [v.file, v.t0]) })
      .then((segs) => {
        snapshot();
        P().subtitles = segs.map((s, i) => ({ id: Date.now() + i, t0: s.t0, t1: s.t1, text: s.text }));
        if (!segs.length) say(t("edSubsNone"));
        buildTimeline();
        commit();
      })
      .catch((e) => say(String(e), true))
      .finally(() => {
        sttRun = null;
        buildSide();
      });
  });
  su.append(recognize, how);
  if (!P().subtitles.length) return;
  // the lines: a click on the time goes there, the text is corrected in place
  const list = $("div", "ed-subs");
  let first = true;
  for (const s of [...P().subtitles].sort((a, b) => a.t0 - b.t0)) {
    const row = $("div", "ed-sub");
    const at = $("button", "ed-sub-t", fmt(s.t0)) as HTMLButtonElement;
    at.type = "button";
    at.addEventListener("click", () => seek(s.t0 + 0.01));
    const input = $("textarea", "ed-input ed-sub-text") as HTMLTextAreaElement;
    input.value = s.text;
    input.rows = Math.max(1, Math.min(3, s.text.split("\n").length));
    input.maxLength = 500;
    input.addEventListener("input", () => {
      if (first) snapshot();
      first = false;
      s.text = input.value;
      input.rows = Math.max(1, Math.min(3, input.value.split("\n").length));
      paintTimeline();
      paint();
      commit();
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") input.blur();
    });
    const x = $("button", "ed-sub-x", svg("x", 8)) as HTMLButtonElement;
    x.type = "button";
    x.title = t("edDelete");
    x.addEventListener("click", () => {
      snapshot();
      P().subtitles = P().subtitles.filter((y) => y.id !== s.id);
      buildSide();
      buildTimeline();
      commit();
    });
    row.append(at, input, x);
    list.append(row);
  }
  su.append(list);
  toggle(su, t("edSubsShow"), () => look().subShow, (v) => (look().subShow = v));
  slider(su, t("edSubsSize"), SUB_BASE * 0.4, SUB_BASE * 2.6, () => look().subSize, (v) => (look().subSize = v), (v) => `${Math.round((v / SUB_BASE) * 100)}%`, { step: SUB_BASE * 0.01 });
  su.append($("p", "ed-note", esc(t("edSubsWheel"))));
  segs(su, [["bottom", t("edSubsBottom")], ["top", t("edSubsTop")]] as Array<["bottom" | "top", string]>, () => look().subPos, (v) => {
    snapshot();
    look().subPos = v;
    commit(true);
  });
}

/** A preset laid over the look: the background, the frame, the cursor, everything it names. */
async function applyLook(style: Record<string, unknown>): Promise<void> {
  if (!o) return;
  snapshot();
  P().look = lookOf({ ...styleOf(P().look), ...style });
  o.ctx.path = smoothPath(o.ctx.log.moves, P().look.cursorSmooth, o.ctx.log.clicks);
  r!.setBackground(await background(P().look.bg, P().look.bgColors));
  buildSide();
  layout();
  commit(true);
}

/** A line into LuxCast's log (window troubles are found from there). */
function uiLog(line: string): void {
  if (isTauri()) void invoke("ui_log", { line }).catch(() => undefined);
}

// ---------------------------------------------------------------- the preview

/** The timeline's zoom: 1 … 40, the moment `at` kept under the pointer at `clientX`. */
function setTlZoom(z: number, at = video.currentTime, clientX?: number): void {
  tlZoom = Math.min(40, Math.max(1, z));
  sizeTimeline();
  paintTimeline();
  const r = tl.getBoundingClientRect();
  tl.scrollLeft = 16 + xOf(at) - (clientX !== undefined ? clientX - r.left : r.width / 2);
  const label = tr.querySelector(".ed-tlzoom span");
  if (label) label.textContent = `${tlZoom < 10 ? tlZoom.toFixed(1).replace(".", ",") : Math.round(tlZoom)}×`;
}

/** The timeline's inner width: the track's width times the zoom. */
function sizeTimeline(): void {
  tlInner.style.width = `${Math.max(1, tl.clientWidth - 32) * tlZoom}px`;
}

/** The preview canvas fits the stage at the export's proportion. */
function layout(): void {
  if (!o) return;
  sizeTimeline();
  const box = stage.getBoundingClientRect();
  const [ow, oh] = outSize(P().look.aspect, 1080, cropDraft ? o.info.meta : areaOf(o.info.meta, P().crop));
  const a = ow / oh;
  let w = box.width - 40;
  let h = w / a;
  if (h > box.height - 40) {
    h = box.height - 40;
    w = h * a;
  }
  const dpr = devicePixelRatio || 1;
  view.style.width = `${Math.round(w)}px`;
  view.style.height = `${Math.round(h)}px`;
  view.width = Math.max(2, Math.round(w * dpr));
  view.height = Math.max(2, Math.round(h * dpr));
}

function paint(): void {
  if (!o || !r || !viewCtx || video.readyState < 2) return;
  const tt = video.currentTime;
  const card = cardPreview ? P()[cardPreview] : null;
  if (card) {
    r.draw(viewCtx, video, cardScene(view.width, view.height, card, Math.min(card.dur / 2, 1)));
    tag.classList.remove("on");
    return;
  }
  const sc = sceneAt(tt, view.width, view.height, viewCtxNow());
  if (sc.trans) {
    // the frame before the cut is needed: held while playing; fetched by a second player when scrubbed here
    const aT = transAt(tt, P(), dur)?.aT ?? 0;
    if (r.heldAt === null || Math.abs(r.heldAt - aT) > 0.1) {
      holdFrom(aT);
      sc.trans = null;
    }
  }
  r.draw(viewCtx, video, sc);
  if (cropDraft) {
    tag.classList.remove("on");
    placeCrop();
    return;
  }
  const a = areaOf(o.info.meta, P().crop);
  const cam = camera(tt, P().zooms, a.w, a.h, o.ctx.path, a.x, a.y);
  if (cam.z > 1.01) {
    tag.textContent = `${t("edZoom")} ${cam.z.toFixed(1).replace(".", ",")}×`;
    const vr = view.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    tag.style.left = `${vr.left - sr.left + 12}px`;
    tag.style.top = `${vr.top - sr.top + 12}px`;
    tag.classList.add("on");
  } else tag.classList.remove("on");
}

function paintAll(): void {
  paint();
  paintTimeline();
  paintTime();
}

/** What the preview draws: the project, or while cropping the whole recording without zooms. */
function viewCtxNow(): Opened["ctx"] {
  if (!o || !cropDraft) return o!.ctx;
  return { ...o.ctx, project: { ...P(), crop: null, zooms: [] } };
}

// ---------------------------------------------------------------- the crop

/** «Crop the frame»: the whole recording on the preview with the rectangle to drag. */
function startCrop(): void {
  if (!o || exporting) return;
  video.pause();
  closePop();
  popExport.classList.remove("on");
  cropDraft = { ...areaOf(o.info.meta, P().crop) };
  cropUi.className = "ed-crop on";
  const edges = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  cropUi.innerHTML = `<div class="ed-crop-frame"><div class="ed-crop-box"><span class="ed-crop-size"></span>${edges.map((e) => `<i data-e="${e}"></i>`).join("")}</div></div>`;
  const bar = $("div", "ed-crop-bar");
  const btn = (cls: string, html: string, f: () => void): void => {
    const b = $("button", cls, html) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", f);
    bar.append(b);
  };
  btn("ed-btn paper", `<span>${esc(t("edCropDone"))}</span><kbd>ENTER</kbd>`, () => endCrop(true));
  btn("ed-btn line", `<span>${esc(t("edCropAll"))}</span>`, () => {
    cropDraft = { x: 0, y: 0, w: o!.info.meta.w, h: o!.info.meta.h };
    placeCrop();
  });
  btn("ed-btn line", `<span>${esc(t("edCropCancel"))}</span><kbd>ESC</kbd>`, () => endCrop(false));
  cropUi.append(bar);
  const box = cropUi.querySelector<HTMLElement>(".ed-crop-box")!;
  box.addEventListener("pointerdown", dragCrop);
  layout();
  paint();
}

/** Done (`keep`) or cancelled: the crop is the project's, the auto zooms are planned anew inside it. */
function endCrop(keep: boolean): void {
  if (!o || !cropDraft) return;
  const next = cropOf(cropDraft, o.info.meta);
  cropDraft = null;
  pauses = null;
  cropUi.className = "ed-crop";
  cropUi.innerHTML = "";
  if (keep && JSON.stringify(next) !== JSON.stringify(P().crop)) {
    snapshot();
    P().crop = next;
    if (P().zooms.some((z) => z.auto)) replanZooms();
    buildSide();
    buildTimeline();
    layout();
    commit(false);
    return;
  }
  layout();
  paintAll();
}

/** The rectangle over the preview: the recording's place in the canvas, the crop inside it. */
function placeCrop(): void {
  if (!o || !cropDraft) return;
  const sc = sceneAt(video.currentTime, view.width, view.height, viewCtxNow());
  const vr = view.getBoundingClientRect();
  const sr = stage.getBoundingClientRect();
  const k = vr.width / view.width;
  const frame = cropUi.querySelector<HTMLElement>(".ed-crop-frame");
  const box = cropUi.querySelector<HTMLElement>(".ed-crop-box");
  if (!frame || !box) return;
  frame.style.left = `${vr.left - sr.left + sc.frame.x * k}px`;
  frame.style.top = `${vr.top - sr.top + sc.frame.y * k}px`;
  frame.style.width = `${sc.frame.w * k}px`;
  frame.style.height = `${sc.frame.h * k}px`;
  const m = o.info.meta;
  box.style.left = `${(cropDraft.x / m.w) * 100}%`;
  box.style.top = `${(cropDraft.y / m.h) * 100}%`;
  box.style.width = `${(cropDraft.w / m.w) * 100}%`;
  box.style.height = `${(cropDraft.h / m.h) * 100}%`;
  const c = cropOf(cropDraft, m) ?? { w: m.w, h: m.h };
  box.querySelector(".ed-crop-size")!.textContent = `${c.w} × ${c.h}`;
}

/** Dragging the rectangle (inside: moves it) or an edge or corner (resizes it), at least 64 px a side. */
function dragCrop(e: PointerEvent): void {
  if (!o || !cropDraft || e.button !== 0) return;
  e.preventDefault();
  const edge = (e.target as HTMLElement).dataset.e ?? "";
  const frame = cropUi.querySelector<HTMLElement>(".ed-crop-frame")!.getBoundingClientRect();
  const m = o.info.meta;
  const s = m.w / frame.width;
  const start = { ...cropDraft };
  const x0 = e.clientX;
  const y0 = e.clientY;
  const MIN = 64;
  const mv = (ev: PointerEvent): void => {
    const dx = (ev.clientX - x0) * s;
    const dy = (ev.clientY - y0) * s;
    const c = { ...start };
    if (!edge) {
      c.x = Math.min(Math.max(0, start.x + dx), m.w - start.w);
      c.y = Math.min(Math.max(0, start.y + dy), m.h - start.h);
    }
    if (edge.includes("w")) {
      c.x = Math.min(Math.max(0, start.x + dx), start.x + start.w - MIN);
      c.w = start.w + start.x - c.x;
    }
    if (edge.includes("e")) c.w = Math.min(Math.max(MIN, start.w + dx), m.w - start.x);
    if (edge.includes("n")) {
      c.y = Math.min(Math.max(0, start.y + dy), start.y + start.h - MIN);
      c.h = start.h + start.y - c.y;
    }
    if (edge.includes("s")) c.h = Math.min(Math.max(MIN, start.h + dy), m.h - start.y);
    cropDraft = { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.w), h: Math.round(c.h) };
    placeCrop();
  };
  const upf = (): void => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", upf);
    window.removeEventListener("pointercancel", upf);
    document.body.style.cursor = "";
  };
  document.body.style.cursor = edge ? getComputedStyle(e.target as Element).cursor : "move";
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", upf);
  window.addEventListener("pointercancel", upf);
}

/** The planner again inside the area: the zooms made by hand stay, the auto ones are made anew. */
function replanZooms(): number {
  const a = areaOf(o!.info.meta, P().crop);
  const planned = planZooms(o!.ctx.log, a.w, a.h, dur, P().look.zoomDepth, P().cuts, a.x, a.y);
  P().zooms = [...P().zooms.filter((z) => !z.auto), ...planned.map((z, i) => ({ ...z, id: Date.now() + i }))].sort((x, y) => x.t0 - y.t0);
  P().autoDone = true;
  return planned.length;
}

/** Frame px of the preview → recording px, through the camera at this moment. */
function toRec(clientX: number, clientY: number): [number, number] {
  const vr = view.getBoundingClientRect();
  const dpr = view.width / vr.width;
  const sc = sceneAt(video.currentTime, view.width, view.height, o!.ctx);
  const fx = ((clientX - vr.left) * dpr - sc.frame.x) / sc.frame.w;
  const fy = ((clientY - vr.top) * dpr - sc.frame.y) / sc.frame.h;
  const m = o!.info.meta;
  return [Math.round(Math.min(m.w, Math.max(0, (sc.crop.x + fx * sc.crop.w) * m.w))), Math.round(Math.min(m.h, Math.max(0, (sc.crop.y + fy * sc.crop.h) * m.h)))];
}

/** «Place on the preview»: a press puts a text there; for an arrow or a box, a drag from start to end. */
function placeNote(e: PointerEvent): void {
  if (!placing || !o || e.button !== 0) return;
  e.preventDefault();
  const n = placing;
  snapshot();
  const [x, y] = toRec(e.clientX, e.clientY);
  n.x = x;
  n.y = y;
  if (n.kind !== "text") {
    n.x2 = x;
    n.y2 = y;
  }
  paint();
  const mv = (ev: PointerEvent): void => {
    const [x2, y2] = toRec(ev.clientX, ev.clientY);
    if (n.kind === "text") {
      n.x = x2;
      n.y = y2;
    } else {
      n.x2 = x2;
      n.y2 = y2;
    }
    paint();
  };
  const upf = (): void => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", upf);
    // a press without a drag for an arrow or a box: a default size around the point
    if (n.kind !== "text" && Math.hypot(n.x2 - n.x, n.y2 - n.y) < 8) {
      const s = o!.info.meta.h * 0.08;
      if (n.kind === "arrow") {
        n.x = Math.max(0, x - 2.2 * s);
        n.y = Math.max(0, y - 1.4 * s);
        n.x2 = x;
        n.y2 = y;
      } else {
        n.x = Math.max(0, x - 1.6 * s);
        n.y = Math.max(0, y - s);
        n.x2 = x + 1.6 * s;
        n.y2 = y + s;
      }
    }
    placing = null;
    view.classList.remove("pick");
    commit();
    openNote(n);
  };
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", upf);
}

/** A click on the preview while «Centre» is on: the zoom looks there. */
function pickCentre(e: PointerEvent): void {
  if (!picking || !sel || sel.kind !== "zoom" || !o) return;
  const k = P().zooms.find((z) => z.id === sel!.id);
  if (!k) return;
  const vr = view.getBoundingClientRect();
  const dpr = view.width / vr.width;
  const px = (e.clientX - vr.left) * dpr;
  const py = (e.clientY - vr.top) * dpr;
  // frame px → recording px through the camera at this moment
  const sc = sceneAt(video.currentTime, view.width, view.height, o.ctx);
  const fx = (px - sc.frame.x) / sc.frame.w;
  const fy = (py - sc.frame.y) / sc.frame.h;
  snapshot();
  k.cx = Math.round((sc.crop.x + fx * sc.crop.w) * o.info.meta.w);
  k.cy = Math.round((sc.crop.y + fy * sc.crop.h) * o.info.meta.h);
  k.follow = false;
  k.auto = false;
  picking = false;
  view.classList.remove("pick");
  commit();
  openZoom(k);
}

// ---------------------------------------------------------------- playback

function play(): void {
  if (!o) return;
  if (!video.paused) {
    video.pause();
    return;
  }
  cardPreview = null;
  const ranges = keptRanges(P().cuts, dur);
  const end = ranges.length ? ranges[ranges.length - 1][1] : dur;
  if (video.currentTime >= end - 0.05) seek(ranges[0]?.[0] ?? 0);
  void video.play().then(() => {
    syncSounds(true, true);
    buildTransport();
    const step = (): void => {
      if (video.paused || !o) return;
      const tt = video.currentTime;
      // the speed here: the picture and the sound (its pitch kept) play at it
      const rate = rateAt(tt, P().speeds);
      if (video.playbackRate !== rate) {
        video.playbackRate = rate;
        for (const a of [sounds.system, sounds.mic]) if (a) a.playbackRate = rate;
        camVideo.playbackRate = rate;
      }
      const cut = cutAt(tt, P().cuts);
      if (cut) {
        if (cut.t1 >= dur - 0.02) {
          video.pause();
          return;
        }
        // the frame before the cut, held for the transition into the next piece
        r?.holdFrame(video, Math.max(0, cut.t0 - 0.02));
        video.currentTime = cut.t1;
        syncSounds(true, true);
      } else if (tt >= end - 0.01) {
        video.pause();
        video.currentTime = end;
        return;
      } else syncSounds(true);
      paintAll();
      video.requestVideoFrameCallback(step);
    };
    video.requestVideoFrameCallback(step);
  });
}

/** The wheel over the subtitles on the preview: bigger or smaller, 2 % a notch (one undo step a turn). */
let subWheelTimer = 0;
function subtitlesWheel(e: WheelEvent): void {
  if (!o || !e.deltaY || !P().look.subShow || !P().subtitles.length) return;
  const b = view.getBoundingClientRect();
  const y = (e.clientY - b.top) / b.height;
  const near = P().look.subPos === "top" ? y < 0.3 : y > 0.7;
  if (!near || e.clientX < b.left || e.clientX > b.right) return;
  e.preventDefault();
  if (subWheelTimer) clearTimeout(subWheelTimer);
  else snapshot();
  const l = P().look;
  l.subSize = Math.min(SUB_BASE * 2.6, Math.max(SUB_BASE * 0.4, l.subSize + (e.deltaY < 0 ? 1 : -1) * SUB_BASE * 0.02 * (e.shiftKey ? 5 : 1)));
  paint();
  say(`${t("edSubsSize")}: ${Math.round((l.subSize / SUB_BASE) * 100)}%`);
  subWheelTimer = window.setTimeout(() => {
    subWheelTimer = 0;
    buildSide();
    commit(true);
  }, 450);
}

/** A second, hidden player of the recording: it shows the frame before a cut when the playhead is scrubbed into a transition. */
const helper = document.createElement("video");
helper.muted = true;
helper.preload = "auto";
helper.crossOrigin = "anonymous";
let helperFor: number | null = null;
function holdFrom(aT: number): void {
  if (!o || !r || helperFor === aT) return;
  helperFor = aT;
  const src = fileUrl(o.info.id, "screen.mp4");
  if (helper.src !== src) helper.src = src;
  const done = (): void => {
    helper.removeEventListener("seeked", done);
    if (helperFor !== aT || !r) return;
    r.holdFrame(helper, aT);
    helperFor = null;
    paint();
  };
  helper.addEventListener("seeked", done);
  helper.currentTime = aT;
}

/** A sound's file for the preview: its cleaned one when «Clean the sound» is on (system.wav never). */
function soundFile(file: string): string {
  return o && P().clean && (file === "mic.wav" || /^voice-\d+\.wav$/.test(file)) ? file.replace(".wav", ".clean.wav") : file;
}

/** The narration clips at the playhead: each plays at its own pace from its place in the video. */
function syncVoices(playing: boolean): void {
  if (!o) return;
  const vt = toVideo(video.currentTime, P().cuts, dur, P().speeds);
  for (const v of P().voices) {
    const file = soundFile(v.file);
    let a = voiceAudio.get(file);
    if (!a) {
      a = new Audio(fileUrl(o.info.id, file));
      a.crossOrigin = "anonymous";
      voiceAudio.set(file, a);
    }
    a.volume = Math.min(1, P().volume.voice);
    const local = vt - toVideo(v.t0, P().cuts, dur, P().speeds);
    const len = Number.isFinite(a.duration) ? a.duration : v.t1 - v.t0;
    if (!playing || voiceRec || local < 0 || local >= len) {
      if (!a.paused) a.pause();
      continue;
    }
    if (a.paused || Math.abs(a.currentTime - local) > 0.15) a.currentTime = local;
    if (a.paused) void a.play().catch(() => undefined);
  }
}

/** The two sound tracks and the camera follow the picture: started, stopped, pulled back when they drift. */
function syncSounds(playing: boolean, force = false): void {
  syncVoices(playing);
  syncMusic(playing);
  if (hasCam()) {
    const want = Math.max(0, video.currentTime - camStart);
    if (!playing) camVideo.pause();
    else {
      if (force || Math.abs(camVideo.currentTime - want) > 0.15) camVideo.currentTime = want;
      if (camVideo.paused && video.currentTime >= camStart) void camVideo.play().catch(() => undefined);
    }
  }
  for (const a of [sounds.system, sounds.mic]) {
    if (!a) continue;
    if (!playing) {
      a.pause();
      continue;
    }
    if (force || Math.abs(a.currentTime - video.currentTime) > 0.12) a.currentTime = video.currentTime;
    if (a.paused) void a.play().catch(() => undefined);
  }
}

function setVolumes(): void {
  if (!o) return;
  const v = P().volume;
  if (sounds.system) sounds.system.volume = Math.min(1, v.system);
  if (sounds.mic) sounds.mic.volume = Math.min(1, v.mic);
}

function seek(tt: number): void {
  cardPreview = null;
  const x = Math.min(Math.max(0, tt), dur);
  video.currentTime = x;
  for (const a of [sounds.system, sounds.mic]) if (a) a.currentTime = x;
  if (hasCam()) camVideo.currentTime = Math.max(0, x - camStart);
  paintTimeline();
  paintTime();
}

// ---------------------------------------------------------------- the side panel

function section(title: string): HTMLElement {
  const s = $("div", "ed-sec", `<span class="micro">${esc(title)}</span>`);
  side.append(s);
  return s;
}

function slider(parent: HTMLElement, label: string, min: number, max: number, get: () => number, set: (v: number) => void, fmtV: (v: number) => string, opts: { off?: boolean; look?: boolean; step?: number } = {}): void {
  const row = $("div", `ed-row${opts.off ? " off" : ""}`);
  const s = $("div", "ed-slider", "<i></i><b></b>");
  const val = $("span", "ed-val");
  const paintS = (): void => {
    const k = (get() - min) / (max - min);
    (s.querySelector("i") as HTMLElement).style.width = `${k * 100}%`;
    (s.querySelector("b") as HTMLElement).style.left = `${k * 100}%`;
    val.textContent = fmtV(get());
  };
  const at = (x: number): void => {
    const b = s.getBoundingClientRect();
    const k = Math.min(1, Math.max(0, (x - b.left) / b.width));
    set(min + k * (max - min));
    paintS();
    paint();
  };
  s.addEventListener("pointerdown", (e) => {
    snapshot();
    s.setPointerCapture(e.pointerId);
    at(e.clientX);
    const mv = (ev: PointerEvent): void => at(ev.clientX);
    const upf = (): void => {
      s.removeEventListener("pointermove", mv);
      s.removeEventListener("pointerup", upf);
      commit(opts.look ?? true);
    };
    s.addEventListener("pointermove", mv);
    s.addEventListener("pointerup", upf);
  });
  // the wheel over the slider or its value: one step a notch (one unit of what it shows), ten with Shift;
  // one undo step for the whole turn of the wheel
  const step = opts.step ?? (fmtV === pct ? 0.01 : (max - min) / 100);
  let wheelTimer = 0;
  const wheel = (e: WheelEvent): void => {
    if (row.classList.contains("off") || !e.deltaY) return;
    e.preventDefault();
    if (wheelTimer) clearTimeout(wheelTimer);
    else snapshot();
    const n = Math.round((get() - min) / step) + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 1);
    set(Math.min(max, Math.max(min, min + n * step)));
    paintS();
    paint();
    wheelTimer = window.setTimeout(() => {
      wheelTimer = 0;
      commit(opts.look ?? true);
    }, 450);
  };
  s.addEventListener("wheel", wheel, { passive: false });
  val.addEventListener("wheel", wheel, { passive: false });
  row.append($("span", "lbl", esc(label)), s, val);
  parent.append(row);
  paintS();
}

function toggle(parent: HTMLElement, label: string, get: () => boolean, set: (v: boolean) => void, after?: () => void): void {
  const b = $("button", `ed-toggle${get() ? " on" : ""}`, `<span>${esc(label)}</span><i></i>`) as HTMLButtonElement;
  b.type = "button";
  b.setAttribute("aria-pressed", String(get()));
  b.addEventListener("click", () => {
    snapshot();
    set(!get());
    b.classList.toggle("on", get());
    b.setAttribute("aria-pressed", String(get()));
    after?.();
    commit(true);
  });
  parent.append(b);
}

function segs<T extends string | number>(parent: HTMLElement, items: Array<[T, string]>, get: () => T, set: (v: T) => void): void {
  const row = $("div", "ed-segs");
  for (const [v, label] of items) {
    const b = $("button", `ed-seg${get() === v ? " on" : ""}`, esc(label)) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => {
      set(v);
      row.querySelectorAll(".ed-seg").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
    });
    row.append(b);
  }
  parent.append(row);
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const lang = (): "ru" | "en" => (document.documentElement.lang === "ru" ? "ru" : "en");

function buildSide(): void {
  if (!o) return;
  side.innerHTML = "";
  const look = (): Project["look"] => P().look;
  // the presets: LuxCast's and the ones saved
  const pr = section(t("edPresets"));
  const chips = $("div", "ed-chips");
  const chip = (label: string, style: Record<string, unknown>, own: string | null): void => {
    const b = $("button", "ed-chip", `<span>${esc(label)}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => void applyLook(style));
    if (own !== null) {
      const x = $("i", "ed-chip-x", svg("x", 8));
      x.title = t("edPresetDelete");
      x.addEventListener("click", (e) => {
        e.stopPropagation();
        void invoke<typeof presets>("presets_delete", { name: own })
          .then((l) => {
            presets = l;
            buildSide();
          })
          .catch((err) => say(String(err), true));
      });
      b.append(x);
    }
    chips.append(b);
  };
  for (const p of BUILTIN_PRESETS) chip(p[lang()], p.style as Record<string, unknown>, null);
  for (const p of presets) chip(p.name, p.style, p.name);
  const save = $("button", "ed-chip add", `${svg("plus", 10)}<span>${esc(t("edPresetSave"))}</span>`) as HTMLButtonElement;
  save.type = "button";
  save.addEventListener("click", () => {
    const input = $("input", "ed-input ed-chip-input") as HTMLInputElement;
    input.maxLength = 40;
    input.placeholder = t("edPresetName");
    const done = (keep: boolean): void => {
      const name = input.value.trim();
      if (!keep || !name) {
        input.replaceWith(save);
        return;
      }
      void invoke<typeof presets>("presets_save", { name, style: styleOf(P().look) })
        .then((l) => {
          presets = l;
          buildSide();
          say(t("edPresetSaved", name));
        })
        .catch((err) => say(String(err), true));
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") done(true);
      if (e.key === "Escape") done(false);
    });
    input.addEventListener("blur", () => done(!!input.value.trim()));
    save.replaceWith(input);
    input.focus();
  });
  chips.append(save);
  pr.append(chips);
  // the background
  const bg = section(t("edBg"));
  let motionRow: HTMLElement | null = null;
  // a mesh is among the gradients
  let shown = look().bg.split(":")[0].replace("mesh", "gradient");
  const sw = $("div", "ed-swatches");
  const setBg = async (value: string): Promise<void> => {
    snapshot();
    look().bg = value;
    look().bgColors = "";
    r!.setBackground(await background(value));
    paintSwatches();
    commit(true);
  };
  // the background's own colours, each changed by hand (Windows' colour picker); «Reset» brings them back
  const colorsRow = $("div", "ed-row ed-gap ed-bgcolors");
  let colorsTaken = false;
  const paintColors = (): void => {
    colorsRow.innerHTML = "";
    const cs = colorsOf(look().bg, look().bgColors);
    colorsRow.style.display = cs.length ? "" : "none";
    colorsRow.append($("span", "lbl", esc(t("edBgColors"))));
    const list = $("div", "ed-bgcolors-list");
    cs.forEach((c, i) => {
      const inp = document.createElement("input");
      inp.type = "color";
      inp.className = "ed-colorpick";
      inp.value = c.toLowerCase();
      inp.title = i === 0 && cs.length > 2 ? t("edBgBase") : c.toUpperCase();
      inp.addEventListener("click", () => {
        if (!colorsTaken) snapshot();
        colorsTaken = true;
      });
      inp.addEventListener("input", () => {
        const all = colorsOf(look().bg, look().bgColors);
        all[i] = inp.value;
        look().bgColors = all.map((x) => x.slice(1).toLowerCase()).join(",");
        void background(look().bg, look().bgColors).then((b) => {
          r!.setBackground(b);
          paint();
        });
      });
      inp.addEventListener("change", () => {
        colorsTaken = false;
        paintColors();
        commit(true);
      });
      list.append(inp);
    });
    colorsRow.append(list);
    if (look().bgColors) {
      const reset = $("button", "ed-link", esc(t("edBgReset"))) as HTMLButtonElement;
      reset.type = "button";
      reset.addEventListener("click", () => {
        snapshot();
        look().bgColors = "";
        void background(look().bg).then((b) => {
          r!.setBackground(b);
          paintColors();
          commit(true);
        });
      });
      colorsRow.append(reset);
    }
  };
  const paintSwatches = (): void => {
    sw.innerHTML = "";
    const add = (value: string, style: string, title: string): void => {
      const b = $("button", `ed-swatch${look().bg === value ? " on" : ""}`) as HTMLButtonElement;
      b.type = "button";
      b.title = title;
      b.style.background = style;
      b.addEventListener("click", () => void setBg(value));
      sw.append(b);
    };
    if (shown === "gradient") {
      for (const m of MESHES) add(`mesh:${m.id}`, meshCss(m.id), m[lang()]);
      for (const g of GRADIENTS) add(`gradient:${g.id}`, `linear-gradient(135deg, ${g.a}, ${g.b})`, g[lang()]);
    }
    if (shown === "live") {
      for (const l of LIVES) {
        const pic = livePics.get(l.id);
        add(`live:${l.id}`, pic ? `center / cover url("${pic}")` : liveCss(l.id), l[lang()]);
      }
      if (livePics.size < LIVES.length) void drawLivePics(() => shown === "live" && paintSwatches());
    }
    if (motionRow) motionRow.style.display = shown === "live" ? "" : "none";
    paintColors();
    if (shown === "color") for (const c of COLORS) add(`color:${c.id}`, c.c, c[lang()]);
    if (shown === "image") {
      // the desktop's wallpaper: copied into the library when picked
      const desk = $("button", "ed-swatch plus wide", `${svg("screen", 15)}<span>${esc(t("edDesktopShort"))}</span>`) as HTMLButtonElement;
      desk.type = "button";
      desk.title = t("edDesktop");
      desk.addEventListener("click", () => {
        void invoke<string>("bg_desktop")
          .then((n) => {
            bgLib = [n, ...bgLib.filter((x) => x !== n)];
            void setBg(`image:${n}`);
          })
          .catch((e) => say(String(e), true));
      });
      sw.append(desk);
      for (const n of bgLib) add(`image:${n}`, `center / cover url("${bgUrl(n)}")`, n);
      const plus = $("button", "ed-swatch plus", svg("plus", 14)) as HTMLButtonElement;
      plus.type = "button";
      plus.title = t("edAddImage");
      plus.addEventListener("click", () => {
        void invoke<string | null>("bg_add")
          .then((n) => {
            if (!n) return;
            bgLib = [n, ...bgLib.filter((x) => x !== n)];
            void setBg(`image:${n}`);
          })
          .catch((e) => say(String(e), true));
      });
      sw.append(plus);
    }
  };
  segs(bg, [["live", t("edLive")], ["gradient", t("edGradient")], ["color", t("edColor")], ["image", t("edImage")]] as Array<[string, string]>, () => shown, (v) => {
    shown = v;
    paintSwatches();
  });
  bg.append(sw, colorsRow);
  slider(bg, t("edBgMotion"), 0, 1, () => look().bgMotion, (v) => (look().bgMotion = v), pct);
  motionRow = bg.lastElementChild as HTMLElement;
  motionRow.classList.add("ed-gap");
  paintSwatches();
  // the joins: how a piece goes into the next where something was cut out
  const tj = section(t("edTrans"));
  const tchips = $("div", "ed-chips");
  for (const k of TRANS_KINDS) {
    const b = $("button", `ed-chip${look().trans === k ? " on" : ""}`, `<span>${esc(t(`edTrans_${k}`))}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => {
      snapshot();
      look().trans = k;
      buildSide();
      commit(true);
    });
    tchips.append(b);
  }
  tj.append(tchips);
  slider(tj, t("edTransDur"), 0.2, 1.5, () => look().transDur, (v) => (look().transDur = v), (v) => `${v.toFixed(1).replace(".", ",")} ${t("edSec")}`, { off: look().trans === "none", step: 0.1 });
  (tj.lastElementChild as HTMLElement).classList.add("ed-gap");
  tj.append($("p", "ed-note", esc(t(P().cuts.length ? "edTransLine" : "edTransNoCuts"))));
  // the recording's colour filter
  const fi = section(t("edFilter"));
  const fchips = $("div", "ed-chips");
  const paintFilters = (): void => {
    for (const b of fchips.children) b.classList.toggle("on", (b as HTMLElement).dataset.id === look().filter);
    amountRow?.classList.toggle("off", look().filter === "none");
  };
  for (const f of FILTERS) {
    const b = $("button", "ed-chip", `<span>${esc(f[lang()])}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.dataset.id = f.id;
    b.addEventListener("click", () => {
      snapshot();
      look().filter = f.id;
      paintFilters();
      commit(true);
    });
    fchips.append(b);
  }
  fi.append(fchips);
  slider(fi, t("edFilterAmount"), 0, 1, () => look().filterAmount, (v) => (look().filterAmount = v), pct);
  const amountRow = fi.lastElementChild as HTMLElement;
  amountRow.classList.add("ed-gap");
  paintFilters();
  // the frame
  const fr = section(t("edFrame"));
  slider(fr, t("edPadding"), 0, 0.2, () => look().padding, (v) => (look().padding = v), pct);
  slider(fr, t("edRadius"), 0, 40, () => look().radius, (v) => (look().radius = Math.round(v)), (v) => `${Math.round(v)}`, { step: 1 });
  slider(fr, t("edShadow"), 0, 1, () => look().shadow, (v) => (look().shadow = v), pct);
  slider(fr, t("edTilt"), 0, 1, () => look().tilt, (v) => (look().tilt = v), pct);
  // which way it turns: four presets, or toward the cursor
  const tiltChips = $("div", "ed-chips ed-gap-top");
  const paintTilt = (): void => {
    for (const b of tiltChips.children) b.classList.toggle("on", (b as HTMLElement).dataset.id === look().tiltMode);
    tiltChips.classList.toggle("off", look().tilt <= 0.001);
  };
  for (const m of TILT_MODES) {
    const b = $("button", "ed-chip", `<span>${esc(t(`edTilt_${m}`))}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.dataset.id = m;
    b.addEventListener("click", () => {
      snapshot();
      look().tiltMode = m;
      if (look().tilt <= 0.001) look().tilt = 0.5;
      buildSide();
      commit(true);
    });
    tiltChips.append(b);
  }
  fr.append(tiltChips);
  paintTilt();
  // the crop: chosen on the preview
  const cropRow = $("div", "ed-crop-row");
  const cropBtn = $("button", "ed-btn line", `${svg("area", 14)}<span>${esc(t("edCrop"))}</span>`) as HTMLButtonElement;
  cropBtn.type = "button";
  cropBtn.addEventListener("click", startCrop);
  cropRow.append(cropBtn);
  const crop = P().crop;
  if (crop) {
    const off = $("button", "ed-link", esc(t("edCropOff"))) as HTMLButtonElement;
    off.type = "button";
    off.addEventListener("click", () => {
      snapshot();
      P().crop = null;
      if (P().zooms.some((z) => z.auto)) replanZooms();
      buildSide();
      buildTimeline();
      layout();
      commit(false);
    });
    cropRow.append($("span", "ed-note", esc(t("edCropped", `${crop.w} × ${crop.h}`))), off);
  }
  fr.append(cropRow);
  // the camera, when it was recorded
  if (o.info.meta.camera) {
    const ca = section(t("edCamera"));
    toggle(ca, t("edCamShow"), () => look().camShow, (v) => (look().camShow = v));
    ca.append($("span", "ed-note", esc(t("edCamCorner"))));
    segs(ca, [["tl", "↖"], ["tr", "↗"], ["bl", "↙"], ["br", "↘"]] as Array<[Project["look"]["camCorner"], string]>, () => look().camCorner, (v) => {
      snapshot();
      look().camCorner = v;
      commit(true);
    });
    ca.lastElementChild?.classList.add("arrows");
    slider(ca, t("edCamSize"), 0.12, 0.5, () => look().camSize, (v) => (look().camSize = v), pct);
    toggle(ca, t("edCamRound"), () => look().camRound, (v) => (look().camRound = v));
  }
  // the cursor
  const cu = section(t("edCursor"));
  const noCursor = !o.ctx.log.moves.length;
  toggle(cu, t("edCursorShow"), () => look().cursorShow, (v) => (look().cursorShow = v));
  slider(cu, t("edCursorSize"), 0.5, 3, () => look().cursorSize, (v) => (look().cursorSize = v), (v) => `${v.toFixed(1).replace(".", ",")}×`, { off: noCursor, step: 0.1 });
  slider(
    cu,
    t("edCursorSmooth"),
    0,
    1,
    () => look().cursorSmooth,
    (v) => {
      look().cursorSmooth = v;
      o!.ctx.path = smoothPath(o!.ctx.log.moves, v, o!.ctx.log.clicks);
    },
    pct,
    { off: noCursor },
  );
  toggle(cu, t("edClickRing"), () => look().clickRing, (v) => (look().clickRing = v));
  toggle(cu, t("edClickBounce"), () => look().clickBounce, (v) => (look().clickBounce = v));
  toggle(cu, t("edCursorHide"), () => look().cursorHide, (v) => (look().cursorHide = v));
  toggle(cu, t("edCursorHalo"), () => look().cursorHalo, (v) => (look().cursorHalo = v));
  toggle(cu, t("edKeysShow"), () => look().keysShow, (v) => (look().keysShow = v));
  if (!o.ctx.log.keys?.length) cu.append($("p", "ed-note", esc(t("edKeysNone"))));
  // the zoom
  const zo = section(t("edZoom"));
  zo.append($("span", "ed-note", esc(t("edZoomDepth"))));
  segs(zo, ZOOM_DEPTHS.map((d) => [d, `${String(d).replace(".", ",")}×`] as [number, string]), () => look().zoomDepth, (v) => {
    snapshot();
    look().zoomDepth = v;
    commit(true);
  });
  const again = $("button", "ed-link", esc(t("edZoomAgain"))) as HTMLButtonElement;
  again.type = "button";
  again.addEventListener("click", () => {
    snapshot();
    if (!replanZooms()) say(t("edZoomNone"));
    buildTimeline();
    commit();
  });
  zo.append(again, $("p", "ed-note", esc(t("edZoomLine"))));
  // the camera's moves smeared as a camera would (preview and export alike)
  slider(zo, t("edMotionBlur"), 0, 1, () => look().motionBlur, (v) => (look().motionBlur = v), pct);
  // the sound
  const so = section(t("edSound"));
  slider(
    so,
    t("systemAudio"),
    0,
    2,
    () => P().volume.system,
    (v) => {
      P().volume.system = v;
      setVolumes();
    },
    pct,
    { off: !o.info.meta.system_audio, look: false },
  );
  if (!o.info.meta.system_audio) so.append($("p", "ed-note", `${esc(t("systemAudio"))}: ${esc(t("edNotRecorded"))}`));
  slider(
    so,
    t("mic"),
    0,
    2,
    () => P().volume.mic,
    (v) => {
      P().volume.mic = v;
      setVolumes();
    },
    pct,
    { off: !o.info.meta.mic, look: false },
  );
  if (!o.info.meta.mic) so.append($("p", "ed-note", `${esc(t("mic"))}: ${esc(t("edNotRecorded"))}`));
  slider(
    so,
    t("edVoiceVol"),
    0,
    2,
    () => P().volume.voice,
    (v) => {
      P().volume.voice = v;
      syncVoices(!video.paused);
    },
    pct,
    { off: !P().voices.length, look: false },
  );
  // the microphone and the narration denoised (made once into .clean.wav files beside them)
  const cleanable = (): string[] => [...(o!.info.meta.mic ? ["mic.wav"] : []), ...P().voices.map((v) => v.file)];
  toggle(so, t("edClean"), () => P().clean, (v) => {
    P().clean = v;
  }, () => {
    if (!P().clean) return setCleanSources();
    say(t("edCleaning"));
    void invoke<string[]>("clean_audio", { id: o!.info.id, files: cleanable() })
      .then(() => {
        setCleanSources();
        say(t("edCleaned"));
      })
      .catch((e) => {
        P().clean = false;
        buildSide();
        say(String(e), true);
      });
  });
  if (!cleanable().length) so.append($("p", "ed-note", esc(t("edCleanNone"))));
  buildMusic();
  buildPauses();
  buildSubs();
  buildCards();
  // the format
  const fo = section(t("edFormat"));
  segs(fo, [["auto", t("edAsIs")], ["16:9", "16:9"], ["9:16", "9:16"], ["1:1", "1:1"], ["4:3", "4:3"]] as Array<[Aspect, string]>, () => look().aspect, (v) => {
    snapshot();
    look().aspect = v;
    layout();
    commit(true);
  });
}

// ---------------------------------------------------------------- the transport

const fmt = (s: number): string => {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${String(m).padStart(2, "0")}:${sec.toFixed(1).padStart(4, "0").replace(".", ",")}`;
};

function buildTransport(): void {
  tr.innerHTML = "";
  const pl = $("button", "ed-play", svg(video.paused ? "play" : "pause", 13)) as HTMLButtonElement;
  pl.type = "button";
  pl.title = "SPACE";
  pl.addEventListener("click", play);
  const time = $("span", "ed-time");
  const tool = (icon: string, label: string, keyName: string, f: () => void, disabled = false, cls = ""): HTMLButtonElement => {
    // undo and redo: the icon only (their words and keys in the tip), so the row fits
    const bare = cls === "undo" || cls === "redo";
    const b = $("button", `ed-tool ${cls}${bare ? " bare" : ""}`, bare ? svg(icon, 14) : `${svg(icon, 13)}<span>${esc(label)}</span><kbd>${keyName}</kbd>`) as HTMLButtonElement;
    b.title = bare ? `${label} (${keyName.replace("CTRL", "Ctrl")})` : label;
    b.type = "button";
    b.disabled = disabled;
    b.addEventListener("click", f);
    return b;
  };
  // the timeline's zoom
  const zc = $("div", "ed-tlzoom");
  const zb = (sign: string, title: string, f: () => void): HTMLButtonElement => {
    const b = $("button", "", sign) as HTMLButtonElement;
    b.type = "button";
    b.title = title;
    b.addEventListener("click", f);
    return b;
  };
  zc.append(zb("−", t("edZoomOut"), () => setTlZoom(tlZoom / 1.5)), $("span", "", `${tlZoom < 10 ? tlZoom.toFixed(1).replace(".", ",") : Math.round(tlZoom)}×`), zb("+", t("edZoomIn"), () => setTlZoom(tlZoom * 1.5)));
  tr.append(
    pl,
    time,
    zc,
    $("span", "grow"),
    tool("zoom", t("edAddZoom"), "Z", addZoomHere),
    tool("timer", t("edAddSpeed"), "S", () => addHere("speed")),
    tool("edit", t("edAddNote"), "N", () => addHere("note")),
    tool("mic", voiceRec ? t("edVoiceStop") : t("edAddVoice"), "V", () => void toggleVoice(), false, voiceRec ? "rec" : ""),
    tool("spot", t("edAddSpot"), "P", addSpotHere),
    tool("cut", t("edAddCut"), "X", addCutHere),
    tool("undo", t("edUndo"), "CTRL+Z", () => undo(true), !undoStack.length, "undo"),
    tool("redo", t("edRedo"), "CTRL+Y", () => undo(false), !redoStack.length, "redo"),
  );
  paintTime();
}

function paintTime(): void {
  const time = tr.querySelector(".ed-time");
  if (!time || !o) return;
  const lead = P().intro?.dur ?? 0;
  time.innerHTML = `${fmt(lead + toVideo(video.currentTime, P().cuts, dur, P().speeds))} <span>/ ${fmt(lead + outDuration(P().cuts, dur, P().speeds) + (P().outro?.dur ?? 0))}</span>`;
  const undoB = tr.querySelector<HTMLButtonElement>(".ed-tool.undo");
  const redoB = tr.querySelector<HTMLButtonElement>(".ed-tool.redo");
  if (undoB) undoB.disabled = !undoStack.length;
  if (redoB) redoB.disabled = !redoStack.length;
}

function addZoomHere(): void {
  if (!o) return;
  const tt = video.currentTime;
  const ar = areaOf(o.info.meta, P().crop);
  const p = pathAt(o.ctx.path, tt * 1000) ?? [ar.x + ar.w / 2, ar.y + ar.h / 2];
  snapshot();
  const z: Zoom = { id: Date.now(), t0: tt, t1: Math.min(dur, tt + 2.5), z: P().look.zoomDepth, cx: p[0], cy: p[1], follow: false, auto: false };
  P().zooms = [...P().zooms, z].sort((a, b) => a.t0 - b.t0);
  sel = { kind: "zoom", id: z.id };
  buildTimeline();
  commit();
}

/** «Voice»: the microphone records while the video plays from here; again (or V, Esc, the end) stops it. */
async function toggleVoice(): Promise<void> {
  if (!o) return;
  if (voiceRec) {
    const t0 = voiceRec.t0;
    voiceRec = null;
    video.pause();
    try {
      const clip = await invoke<{ file: string; dur_ms: number }>("voice_stop");
      snapshot();
      const v: Voice = { id: Date.now(), t0, t1: t0 + clip.dur_ms / 1000, file: clip.file };
      P().voices = [...P().voices, v].sort((a, b) => a.t0 - b.t0);
      if (P().clean) await invoke("clean_audio", { id: o.info.id, files: [clip.file] }).catch(() => undefined);
      sel = { kind: "voice", id: v.id };
      buildTimeline();
      commit();
    } catch (e) {
      say(String(e), true);
    }
    buildTransport();
    return;
  }
  const t0 = video.currentTime;
  try {
    await invoke("voice_start", { id: o.info.id });
  } catch (e) {
    say(String(e), true);
    return;
  }
  voiceRec = { t0 };
  say(t("edVoiceOn"));
  buildTransport();
  if (video.paused) play();
}

/** A spotlight (60 %, 3 s) from the playhead. */
function addSpotHere(): void {
  if (!o) return;
  const tt = video.currentTime;
  snapshot();
  const s: Spot = { id: Date.now(), t0: tt, t1: Math.min(dur, tt + 3), amount: 0.6 };
  if (s.t1 - s.t0 < 0.3) return;
  P().spots = [...P().spots, s].sort((a, b) => a.t0 - b.t0);
  sel = { kind: "spot", id: s.id };
  buildTimeline();
  commit();
  openSpot(s);
}

/**
 * A subtitle line: its words (line breaks typed by hand kept; Esc closes), split at the playhead into
 * two lines (the words shared by the time each gets), joined with the next one, removed.
 */
function openSub(s: Sub): void {
  sel = { kind: "sub", id: s.id };
  paintTimeline();
  popZoom.innerHTML = `<span class="micro">${esc(t("edSubPop"))}</span><span class="ed-note">${fmt(s.t0)} – ${fmt(s.t1)}</span>`;
  const ta = $("textarea", "ed-input ed-sub-area") as HTMLTextAreaElement;
  ta.value = s.text;
  ta.rows = 3;
  ta.maxLength = 500;
  ta.placeholder = t("edSubText");
  let first = true;
  ta.addEventListener("input", () => {
    if (first) snapshot();
    first = false;
    s.text = ta.value;
    paintTimeline();
    paint();
    commit();
  });
  ta.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      ta.blur();
      closePop();
      buildSide();
    }
  });
  ta.addEventListener("change", () => buildSide());
  popZoom.append(ta, $("p", "ed-note", esc(t("edSubTextNote"))));
  const actions = $("div", "ed-pop-actions");
  const tt = video.currentTime;
  const split = $("button", "ed-btn line", `${svg("cut", 14)}<span>${esc(t("edSubSplit"))}</span>`) as HTMLButtonElement;
  split.type = "button";
  split.disabled = !(tt > s.t0 + 0.2 && tt < s.t1 - 0.2);
  split.title = split.disabled ? t("edSubSplitWhere") : "";
  split.addEventListener("click", () => {
    snapshot();
    const words = s.text.trim().split(/\s+/).filter(Boolean);
    const k = Math.min(Math.max(1, Math.round((words.length * (tt - s.t0)) / (s.t1 - s.t0))), Math.max(1, words.length - 1));
    const second: Sub = { id: Date.now(), t0: tt, t1: s.t1, text: words.slice(k).join(" ") };
    s.text = words.slice(0, k).join(" ");
    s.t1 = tt;
    P().subtitles = [...P().subtitles, second].sort((a, b) => a.t0 - b.t0);
    buildSide();
    buildTimeline();
    commit();
    openSub(s);
  });
  const next = [...P().subtitles].sort((a, b) => a.t0 - b.t0).find((x) => x.t0 > s.t0 && x.id !== s.id);
  const join = $("button", "ed-btn line", `${svg("plus", 14)}<span>${esc(t("edSubJoin"))}</span>`) as HTMLButtonElement;
  join.type = "button";
  join.title = t("edSubJoinTip");
  join.disabled = !next;
  join.addEventListener("click", () => {
    if (!next) return;
    snapshot();
    s.text = `${s.text.trim()} ${next.text.trim()}`.trim();
    s.t1 = Math.max(s.t1, next.t1);
    P().subtitles = P().subtitles.filter((x) => x.id !== next.id);
    buildSide();
    buildTimeline();
    commit();
    openSub(s);
  });
  actions.append(split, join, deleteButton("sub", s.id));
  popZoom.append(actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.sub.sel") ?? tlInner);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

/** A spotlight's strength and its removal. */
function openSpot(s: Spot): void {
  popZoom.innerHTML = `<span class="micro">${esc(t("edSpotPop"))}</span><span class="ed-note">${esc(t("edSpotNote"))}</span>`;
  slider(popZoom, t("edSpotAmount"), 0.1, 1, () => s.amount, (v) => {
    s.amount = v;
    paintTimeline();
  }, (v) => `${Math.round(v * 100)}%`, { look: false, step: 0.01 });
  const actions = $("div", "ed-pop-actions");
  actions.append(deleteButton("spot", s.id));
  popZoom.append(actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.spot.sel") ?? tlInner);
}

/** A speed (2×, 3 s) or a note (a text, 3 s, by the cursor) from the playhead. */
function addHere(kind: "speed" | "note"): void {
  if (!o) return;
  const tt = video.currentTime;
  snapshot();
  const it = makeItem(kind, tt, Math.min(dur, tt + 3));
  sel = { kind, id: it.id };
  buildTimeline();
  commit();
  if (kind === "note") openNote(it as Note);
  else openSpeed(it as Speed);
}

/** A new speed or note over t0 … t1 (added to the project). */
function makeItem(kind: "speed" | "note", t0: number, t1: number, id = Date.now()): Speed | Note {
  if (kind === "speed") {
    const s: Speed = { id, t0, t1, rate: 2 };
    P().speeds = normalizeSpeeds([...P().speeds.filter((x) => x.id !== id), s], dur);
    return P().speeds.find((x) => x.id === id) ?? s;
  }
  const ar = areaOf(o!.info.meta, P().crop);
  const p = pathAt(o!.ctx.path, t0 * 1000) ?? [ar.x + ar.w / 2, ar.y + ar.h / 2];
  const size = Math.round(o!.info.meta.h * 0.035);
  const n: Note = { id, t0, t1, kind: "text", x: Math.min(ar.x + ar.w - 4 * size, Math.max(ar.x + 4 * size, p[0])), y: Math.max(ar.y + 2 * size, p[1] - 2.5 * size), x2: p[0], y2: p[1], text: t("edNoteText"), color: "paper", size };
  P().notes = [...P().notes.filter((x) => x.id !== id), n].sort((a, b) => a.t0 - b.t0);
  return n;
}

function addCutHere(): void {
  if (!o) return;
  const tt = video.currentTime;
  snapshot();
  const c: Cut = { id: Date.now(), t0: tt, t1: Math.min(dur, tt + 1) };
  P().cuts = normalizeCuts([...P().cuts, c], dur);
  sel = null;
  buildTimeline();
  commit();
}

// ---------------------------------------------------------------- the timeline

const ROWS = { ruler: [0, 24], video: [26, 40], zoom: [70, 25], speed: [97, 25], cut: [124, 25], note: [151, 25], spot: [178, 25], sub: [205, 25], voice: [232, 25] } as const;
const KINDS: Kind[] = ["zoom", "speed", "cut", "note", "spot", "sub", "voice"];
const itemsOf = (kind: Kind): Item[] => (kind === "zoom" ? P().zooms : kind === "cut" ? P().cuts : kind === "speed" ? P().speeds : kind === "note" ? P().notes : kind === "spot" ? P().spots : kind === "sub" ? P().subtitles : P().voices);

function xOf(tt: number): number {
  return (tt / Math.max(0.001, dur)) * tlInner.clientWidth;
}
function tOf(clientX: number): number {
  const b = tlInner.getBoundingClientRect();
  return Math.min(dur, Math.max(0, ((clientX - b.left) / b.width) * dur));
}

function buildTimeline(): void {
  tlInner.innerHTML = "";
  if (!o) return;
  const ruler = $("div", "ed-ruler");
  ruler.style.top = `${ROWS.ruler[0]}px`;
  ruler.style.height = `${ROWS.ruler[1]}px`;
  const scrub = (e: PointerEvent, el: HTMLElement): void => {
    el.setPointerCapture(e.pointerId);
    seek(tOf(e.clientX));
    const mv = (ev: PointerEvent): void => seek(tOf(ev.clientX));
    const upf = (): void => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", upf);
      paint();
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", upf);
  };
  ruler.addEventListener("pointerdown", (e) => scrub(e, ruler));
  const track = (row: readonly [number, number], name: string, cls: string): HTMLElement => {
    const el = $("div", `ed-track ${cls}`, `<span class="tname">${esc(name)}</span>`);
    el.style.top = `${row[0]}px`;
    el.style.height = `${row[1]}px`;
    tlInner.append(el);
    return el;
  };
  tlInner.append(ruler);
  const vt = track(ROWS.video, "", "video");
  vt.append($("div", "ed-thumbs"));
  vt.addEventListener("pointerdown", (e) => scrub(e, vt));
  const names: Record<Kind, string> = { zoom: t("edTrackZoom"), speed: t("edTrackSpeed"), cut: t("edTrackCut"), note: t("edTrackNote"), spot: t("edTrackSpot"), sub: t("edTrackSub"), voice: t("edTrackVoice") };
  for (const kind of KINDS) {
    const el = track(ROWS[kind], names[kind], kind);
    el.addEventListener("pointerdown", (e) => {
      if ((e.target as Element).closest(".ed-block")) return;
      // a voice is spoken, not drawn: the track only seeks there
      if (kind === "voice") {
        seek(tOf(e.clientX));
        return;
      }
      newBlock(e, kind);
    });
  }
  tlInner.append($("div", "ed-head-line"));
  paintThumbsBack();
  paintTimeline();
}

/** Ticks, the blocks, the cut shading and the playhead at their places. */
function paintTimeline(): void {
  if (!o || !tlInner.firstChild) return;
  const ruler = tlInner.querySelector<HTMLElement>(".ed-ruler")!;
  const w = tlInner.clientWidth;
  if (ruler.dataset.w !== String(w) || ruler.dataset.d !== String(dur)) {
    ruler.dataset.w = String(w);
    ruler.dataset.d = String(dur);
    ruler.innerHTML = "";
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((s) => (s / Math.max(0.001, dur)) * w >= 70) ?? 600;
    for (let s = 0; s <= dur + 1e-6; s += step) {
      const x = xOf(s);
      const label = $("span", "", fmt(s).replace(/,\d$/, ""));
      label.style.left = `${x}px`;
      // the first and the last label inside the ruler, not cut by its edges (nor by the playhead at 0)
      if (s === 0) label.style.transform = "translateX(6px)";
      else if (s + step > dur + 1e-6 && xOf(s) > w - 30) label.style.transform = "translateX(calc(-100% - 6px))";
      const tick = $("i");
      tick.style.left = `${x}px`;
      ruler.append(label, tick);
    }
  }
  // the cut pieces shaded over the picture
  const vt = tlInner.querySelector<HTMLElement>(".ed-track.video")!;
  vt.querySelectorAll(".ed-shade").forEach((e) => e.remove());
  for (const c of P().cuts) {
    const s = $("div", "ed-shade");
    s.style.left = `${xOf(c.t0)}px`;
    s.style.width = `${Math.max(2, xOf(c.t1) - xOf(c.t0))}px`;
    vt.append(s);
  }
  for (const kind of KINDS) {
    const trackEl = tlInner.querySelector<HTMLElement>(`.ed-track.${kind}`)!;
    trackEl.querySelectorAll(".ed-block").forEach((e) => e.remove());
    for (const it of itemsOf(kind)) {
      const z = kind === "zoom" ? (it as Zoom) : null;
      const b = $("div", `ed-block ${kind}${z?.auto ? " auto" : ""}${sel?.kind === kind && sel.id === it.id ? " sel" : ""}`);
      b.style.left = `${xOf(it.t0)}px`;
      b.style.width = `${Math.max(10, xOf(it.t1) - xOf(it.t0))}px`;
      b.innerHTML = blockLabel(kind, it);
      b.addEventListener("pointerdown", (e) => dragBlock(e, b, kind, it));
      trackEl.append(b);
    }
  }
  const line = tlInner.querySelector<HTMLElement>(".ed-head-line")!;
  line.style.left = `${xOf(video.currentTime)}px`;
  // playing on a zoomed timeline: the playhead stays in view
  if (!video.paused && tlZoom > 1) {
    const x = 16 + xOf(video.currentTime);
    if (x < tl.scrollLeft + 40 || x > tl.scrollLeft + tl.clientWidth - 40) tl.scrollLeft = x - tl.clientWidth * 0.3;
  }
}

/** What a block says: a zoom's depth, a cut's length, a speed, a note's text or kind. */
function blockLabel(kind: Kind, it: Item): string {
  const n1 = (v: number): string => String(v).replace(".", ",");
  if (kind === "zoom") {
    const z = it as Zoom;
    return `${svg("zoom", 11)}<span>${n1(z.z)}×${z.follow ? " ↝" : ""}</span>`;
  }
  if (kind === "speed") return `${svg("timer", 11)}<span>${n1((it as Speed).rate)}×</span>`;
  if (kind === "voice") return `${svg("mic", 11)}<span>${(it.t1 - it.t0).toFixed(1).replace(".", ",")}</span>`;
  if (kind === "spot") return `${svg("spot", 11)}<span>${Math.round((it as Spot).amount * 100)}%</span>`;
  if (kind === "sub") return `<span>${esc((it as Sub).text.replace(/\s+/g, " ").trim() || "…")}</span>`;
  if (kind === "note") {
    const n = it as Note;
    const what = n.kind === "text" ? n.text.trim() || "…" : n.kind === "arrow" ? t("edNoteArrow") : n.kind === "blur" ? t("edNoteBlur") : t("edNoteBox");
    return `<i class="dot" style="background:${NOTE_COLORS[n.color]}"></i><span>${esc(what)}</span>`;
  }
  return `${svg("cut", 11)}<span>${(it.t1 - it.t0).toFixed(1).replace(".", ",")}</span>`;
}

/** Dragging on an empty part of a track: a new zoom, speed, cut or note there (a click: 2.5 s zoom, 3 s speed or note, 1 s cut). */
function newBlock(e: PointerEvent, kind: Kind): void {
  if (!o) return;
  const t0 = tOf(e.clientX);
  snapshot();
  const ar = areaOf(o.info.meta, P().crop);
  const p = pathAt(o.ctx.path, t0 * 1000) ?? [ar.x + ar.w / 2, ar.y + ar.h / 2];
  const id = Date.now();
  const make = (t1: number): void => {
    const [a, b] = t1 >= t0 ? [t0, t1] : [t1, t0];
    if (kind === "zoom") {
      const rest = P().zooms.filter((z) => z.id !== id);
      P().zooms = [...rest, { id, t0: a, t1: b, z: P().look.zoomDepth, cx: p[0], cy: p[1], follow: false, auto: false }].sort((x, y) => x.t0 - y.t0);
    } else if (kind === "cut") {
      const rest = P().cuts.filter((c) => c.id !== id);
      P().cuts = [...rest, { id, t0: a, t1: b }].sort((x, y) => x.t0 - y.t0);
    } else if (kind === "speed") {
      const old = P().speeds.find((s) => s.id === id);
      P().speeds = [...P().speeds.filter((s) => s.id !== id), { id, t0: a, t1: b, rate: old?.rate ?? 2 }].sort((x, y) => x.t0 - y.t0);
    } else if (kind === "spot") {
      const old = P().spots.find((s) => s.id === id);
      P().spots = [...P().spots.filter((s) => s.id !== id), { id, t0: a, t1: b, amount: old?.amount ?? 0.6 }].sort((x, y) => x.t0 - y.t0);
    } else if (kind === "sub") {
      const old = P().subtitles.find((s) => s.id === id);
      P().subtitles = [...P().subtitles.filter((s) => s.id !== id), { id, t0: a, t1: b, text: old?.text ?? "" }].sort((x, y) => x.t0 - y.t0);
    } else {
      const old = P().notes.find((n) => n.id === id);
      if (old) {
        old.t0 = a;
        old.t1 = b;
      } else makeItem("note", a, b, id);
    }
    paintTimeline();
  };
  let moved = false;
  const mv = (ev: PointerEvent): void => {
    if (Math.abs(ev.clientX - e.clientX) > 3) moved = true;
    if (moved) make(tOf(ev.clientX));
  };
  const upf = (ev: PointerEvent): void => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", upf);
    if (!moved) make(Math.min(dur, t0 + (kind === "zoom" ? 2.5 : kind === "cut" ? 1 : 3)));
    else make(tOf(ev.clientX));
    if (kind === "cut") P().cuts = normalizeCuts(P().cuts, dur);
    else if (kind === "zoom") P().zooms = P().zooms.filter((z) => z.t1 - z.t0 >= 0.3);
    else if (kind === "speed") P().speeds = normalizeSpeeds(P().speeds, dur);
    else if (kind === "spot") P().spots = P().spots.filter((s) => s.t1 - s.t0 >= 0.3);
    else if (kind === "sub") P().subtitles = P().subtitles.filter((s) => s.t1 - s.t0 >= 0.3);
    else P().notes = P().notes.filter((n) => n.t1 - n.t0 >= 0.2);
    const made = itemsOf(kind).find((x) => x.id === id);
    sel = kind !== "cut" && made ? { kind, id } : null;
    paintTimeline();
    commit();
    if (made && kind === "speed") openSpeed(made as Speed);
    if (made && kind === "spot") openSpot(made as Spot);
    if (made && kind === "sub") {
      buildSide();
      openSub(made as Sub);
    }
    if (made && kind === "note") openNote(made as Note);
  };
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", upf);
}

/** A block: drag its body to move it, its edges to stretch it; a click opens it. */
function dragBlock(e: PointerEvent, el: HTMLElement, kind: Kind, it: Item): void {
  e.stopPropagation();
  const b = el.getBoundingClientRect();
  // a voice keeps its length: it only moves
  const edge = kind === "voice" ? "m" : e.clientX - b.left < 8 ? "l" : b.right - e.clientX < 8 ? "r" : "m";
  const start = { t0: it.t0, t1: it.t1 };
  const x0 = e.clientX;
  let moved = false;
  // on the window: the block under the pointer is redrawn while it moves (a capture on it would end)
  const mv = (ev: PointerEvent): void => {
    const dt = ((ev.clientX - x0) / tlInner.clientWidth) * dur;
    if (!moved && Math.abs(ev.clientX - x0) > 3) {
      moved = true;
      snapshot();
    }
    if (!moved) return;
    if (edge === "l") it.t0 = Math.min(start.t1 - 0.3, Math.max(0, start.t0 + dt));
    else if (edge === "r") it.t1 = Math.max(start.t0 + 0.3, Math.min(dur, start.t1 + dt));
    else {
      const len = start.t1 - start.t0;
      it.t0 = Math.min(dur - len, Math.max(0, start.t0 + dt));
      it.t1 = it.t0 + len;
    }
    if (kind === "zoom") (it as Zoom).auto = false;
    paintTimeline();
    paint();
  };
  const upf = (): void => {
    window.removeEventListener("pointermove", mv);
    window.removeEventListener("pointerup", upf);
    window.removeEventListener("pointercancel", upf);
    document.body.style.cursor = "";
    if (moved) {
      if (kind === "cut") P().cuts = normalizeCuts(P().cuts, dur);
      else if (kind === "speed") P().speeds = normalizeSpeeds(P().speeds, dur);
      else if (kind === "note") P().notes.sort((a, c) => a.t0 - c.t0);
      else if (kind === "voice") P().voices.sort((a, c) => a.t0 - c.t0);
      else if (kind === "spot") P().spots.sort((a, c) => a.t0 - c.t0);
      else if (kind === "sub") {
        P().subtitles.sort((a, c) => a.t0 - c.t0);
        buildSide();
      }
      else P().zooms.sort((a, c) => a.t0 - c.t0);
      paintTimeline();
      commit();
      return;
    }
    sel = { kind, id: it.id };
    paintTimeline();
    if (kind === "zoom") openZoom(it as Zoom);
    else if (kind === "speed") openSpeed(it as Speed);
    else if (kind === "note") openNote(it as Note);
    else if (kind === "voice") openVoice(it as Voice);
    else if (kind === "spot") openSpot(it as Spot);
    else if (kind === "sub") openSub(it as Sub);
    else openCut(it as Cut);
  };
  document.body.style.cursor = edge === "m" ? "grabbing" : "ew-resize";
  window.addEventListener("pointermove", mv);
  window.addEventListener("pointerup", upf);
  window.addEventListener("pointercancel", upf);
}

function placePop(pop: HTMLElement, anchor: Element): void {
  const a = anchor.getBoundingClientRect();
  pop.classList.add("on");
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  pop.style.left = `${Math.min(innerWidth - w - 12, Math.max(12, a.left + a.width / 2 - w / 2))}px`;
  pop.style.top = `${Math.max(12, a.top - h - 10)}px`;
}

function closePop(): void {
  popZoom.classList.remove("on");
  picking = false;
  placing = null;
  view.classList.remove("pick");
}

/** A popover's «Delete»: the item goes. */
function deleteButton(kind: Kind, id: number): HTMLButtonElement {
  const del = $("button", "ed-btn line", `${svg("trash", 14)}<span>${esc(t("edDelete"))}</span>`) as HTMLButtonElement;
  del.type = "button";
  del.addEventListener("click", () => {
    sel = { kind, id };
    deleteSelected();
  });
  return del;
}

function openVoice(v: Voice): void {
  popZoom.innerHTML = `<span class="micro">${esc(t("edVoicePop"))}</span><p class="ed-note">${fmt(v.t0)}, ${(v.t1 - v.t0).toFixed(1).replace(".", ",")} ${esc(t("edSeconds"))}</p>`;
  const actions = $("div", "ed-pop-actions");
  actions.append(deleteButton("voice", v.id));
  popZoom.append(actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.voice.sel") ?? tlInner);
}

function openSpeed(s: Speed): void {
  popZoom.innerHTML = `<span class="micro">${esc(t("edSpeedPop"))}</span><span class="ed-note">${esc(t("edSpeedNote"))}</span>`;
  segs(popZoom, SPEEDS.map((v) => [v, `${String(v).replace(".", ",")}×`] as [number, string]), () => s.rate, (v) => {
    snapshot();
    s.rate = v;
    paintTimeline();
    paintTime();
    commit();
  });
  const actions = $("div", "ed-pop-actions");
  actions.append(deleteButton("speed", s.id));
  popZoom.append(actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.speed.sel") ?? tlInner);
}

function openNote(n: Note): void {
  sel = { kind: "note", id: n.id };
  paintTimeline();
  popZoom.innerHTML = `<span class="micro">${esc(t("edNotePop"))}</span>`;
  segs(popZoom, [["text", t("edNoteTextKind")], ["arrow", t("edNoteArrow")], ["box", t("edNoteBox")], ["blur", t("edNoteBlur")]] as Array<[NoteKind, string]>, () => n.kind, (v) => {
    snapshot();
    n.kind = v;
    commit();
    openNote(n);
  });
  if (n.kind === "text") {
    const input = $("input", "ed-input") as HTMLInputElement;
    input.value = n.text;
    input.maxLength = 200;
    input.placeholder = t("edNoteText");
    let first = true;
    input.addEventListener("input", () => {
      if (first) snapshot();
      first = false;
      n.text = input.value;
      paintTimeline();
      commit();
    });
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Escape") input.blur();
    });
    popZoom.append(input);
  }
  // the colours and the size (a hidden part has neither: it is a mosaic)
  if (n.kind !== "blur") {
    const row = $("div", "ed-colors");
    for (const c of Object.keys(NOTE_COLORS) as NoteColor[]) {
      const b = $("button", `ed-color${n.color === c ? " on" : ""}`) as HTMLButtonElement;
      b.type = "button";
      b.style.background = NOTE_COLORS[c];
      b.addEventListener("click", () => {
        snapshot();
        n.color = c;
        paintTimeline();
        commit();
        openNote(n);
      });
      row.append(b);
    }
    popZoom.append(row);
    const base = o!.info.meta.h * 0.035;
    slider(popZoom, t("edNoteSize"), base * 0.5, base * 3, () => n.size, (v) => (n.size = Math.round(v)), (v) => `${Math.round((v / base) * 100)}%`, { look: false, step: base * 0.01 });
  } else popZoom.append($("p", "ed-note", esc(t("edNoteBlurLine"))));
  const place = $("button", "ed-link", esc(t(n.kind === "text" ? "edNotePlaceText" : "edNotePlaceDrag"))) as HTMLButtonElement;
  place.type = "button";
  place.addEventListener("click", () => {
    placing = n;
    view.classList.add("pick");
    if (video.currentTime < n.t0 || video.currentTime > n.t1) seek((n.t0 + n.t1) / 2);
    popZoom.classList.remove("on");
    say(t(n.kind === "text" ? "edNotePlaceText" : "edNotePlaceDrag"));
  });
  const actions = $("div", "ed-pop-actions");
  actions.append(deleteButton("note", n.id));
  popZoom.append(place, actions);
  if (video.currentTime < n.t0 || video.currentTime > n.t1) seek(Math.min(n.t1, n.t0 + 0.25));
  paint();
  placePop(popZoom, tlInner.querySelector(".ed-block.note.sel") ?? tlInner);
}

function openZoom(k: Zoom): void {
  popZoom.innerHTML = `<span class="micro">${esc(t("edZoomPop"))}</span>`;
  popZoom.append($("span", "ed-note", esc(t("edDepth"))));
  segs(popZoom, ZOOM_DEPTHS.map((d) => [d, `${String(d).replace(".", ",")}×`] as [number, string]), () => k.z, (v) => {
    snapshot();
    k.z = v;
    k.auto = false;
    paintTimeline();
    commit();
  });
  toggle(popZoom, t("edFollow"), () => k.follow, (v) => {
    k.follow = v;
    k.auto = false;
  }, () => paintTimeline());
  const centre = $("button", "ed-link", esc(t("edCentre"))) as HTMLButtonElement;
  centre.type = "button";
  centre.addEventListener("click", () => {
    picking = true;
    view.classList.add("pick");
    seek((k.t0 + k.t1) / 2);
  });
  const actions = $("div", "ed-pop-actions");
  const del = $("button", "ed-btn line", `${svg("trash", 14)}<span>${esc(t("edDelete"))}</span>`) as HTMLButtonElement;
  del.type = "button";
  del.addEventListener("click", () => {
    snapshot();
    P().zooms = P().zooms.filter((z) => z.id !== k.id);
    sel = null;
    closePop();
    paintTimeline();
    commit();
  });
  actions.append(del);
  popZoom.append(centre, actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.zoom.sel") ?? tlInner);
}

function openCut(c: Cut): void {
  popZoom.innerHTML = `<span class="micro">${esc(t("edCutPop"))}</span><p class="ed-note">${fmt(c.t0)} – ${fmt(c.t1)}</p>`;
  // the transition at this join: the look's own, or another
  popZoom.append($("span", "micro", esc(t("edTransHere"))));
  const tc = $("div", "ed-chips ed-trans-chips");
  const items: Array<[TransKind | "", string]> = [["", t("edTransAsAll")], ...TRANS_KINDS.map((k) => [k, t(`edTrans_${k}`)] as [TransKind, string])];
  for (const [k, label] of items) {
    const b = $("button", `ed-chip${(c.trans ?? "") === k ? " on" : ""}`, `<span>${esc(label)}</span>`) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", () => {
      snapshot();
      if (k) c.trans = k;
      else delete c.trans;
      commit();
      openCut(c);
    });
    tc.append(b);
  }
  popZoom.append(tc);
  const actions = $("div", "ed-pop-actions");
  const back = $("button", "ed-btn line", `${svg("undo", 14)}<span>${esc(t("edRestore"))}</span>`) as HTMLButtonElement;
  back.type = "button";
  back.addEventListener("click", () => {
    snapshot();
    P().cuts = P().cuts.filter((x) => x.id !== c.id);
    sel = null;
    closePop();
    paintTimeline();
    commit();
  });
  actions.append(back);
  popZoom.append(actions);
  placePop(popZoom, tlInner.querySelector(".ed-block.cut.sel") ?? tlInner);
}

function deleteSelected(): void {
  if (!sel) return;
  snapshot();
  const id = sel.id;
  if (sel.kind === "zoom") P().zooms = P().zooms.filter((z) => z.id !== id);
  else if (sel.kind === "speed") P().speeds = P().speeds.filter((s) => s.id !== id);
  else if (sel.kind === "note") P().notes = P().notes.filter((n) => n.id !== id);
  else if (sel.kind === "voice") P().voices = P().voices.filter((v) => v.id !== id);
  else if (sel.kind === "spot") P().spots = P().spots.filter((s) => s.id !== id);
  else if (sel.kind === "sub") {
    P().subtitles = P().subtitles.filter((s) => s.id !== id);
    buildSide();
  }
  else P().cuts = P().cuts.filter((c) => c.id !== id);
  paintTime();
  sel = null;
  closePop();
  paintTimeline();
  commit();
}

/** Frames along the picture's track (a second, hidden video seeks through the recording). */
let thumbUrls: string[] = [];
async function thumbs(): Promise<void> {
  if (!o) return;
  const id = o.info.id;
  const v = document.createElement("video");
  v.crossOrigin = "anonymous";
  v.muted = true;
  v.preload = "auto";
  v.src = fileUrl(id, "screen.mp4");
  await new Promise<void>((res) => {
    v.onloadeddata = () => res();
    v.onerror = () => res();
  });
  const n = 14;
  const c = document.createElement("canvas");
  c.height = 56;
  c.width = Math.max(2, Math.round((56 * o.info.meta.w) / o.info.meta.h));
  const g = c.getContext("2d")!;
  const urls: string[] = [];
  for (let i = 0; i < n; i++) {
    v.currentTime = ((i + 0.5) / n) * dur;
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      window.setTimeout(res, 1500);
    });
    g.drawImage(v, 0, 0, c.width, c.height);
    urls.push(c.toDataURL("image/jpeg", 0.6));
  }
  v.removeAttribute("src");
  v.load();
  if (o?.info.id !== id) return;
  thumbUrls = urls;
  paintThumbsBack();
}

function paintThumbsBack(): void {
  const box = tlInner.querySelector(".ed-thumbs");
  if (box) box.innerHTML = thumbUrls.map((u) => `<img src="${u}" alt="" draggable="false">`).join("");
}

// ---------------------------------------------------------------- the export (И-09)

function buildExport(): void {
  if (!o) return;
  popExport.innerHTML = `<span class="micro">${esc(t("exTitle"))}</span>`;
  const choice = lastChoice;
  const row = (label: string): HTMLElement => {
    const el = $("div", "", `<span class="ed-note">${esc(label)}</span>`);
    popExport.append(el);
    return el;
  };
  // with the editing, the recording as it was captured, or both files
  segs(row(t("exWhat")), [["edit", t("exWhatEdit")], ["raw", t("exWhatRaw")], ["both", t("exWhatBoth")]] as Array<["edit" | "raw" | "both", string]>, () => choice.what ?? "edit", (v) => {
    choice.what = v;
    buildExport();
  });
  if ((choice.what ?? "edit") !== "edit") popExport.append($("p", "ed-note ed-raw-note", esc(t("exRawNote"))));
  segs(row(t("exFormat")), [["mp4", "MP4"], ["gif", "GIF"]] as Array<["mp4" | "gif", string]>, () => choice.format, (v) => {
    choice.format = v;
    if (v === "gif") {
      choice.height = 480;
      choice.fps = 15;
    } else {
      choice.height = 1080;
      choice.fps = 60;
    }
    buildExport();
  });
  const area = areaOf(o.info.meta, P().crop);
  const src = outSize(P().look.aspect, area.h, area)[1];
  const sizes: Array<[number, string]> = choice.format === "gif" ? [[360, "360p"], [480, "480p"], [720, "720p"]] : [[720, "720p"], [1080, "1080p"], [1440, "1440p"], ...(src === 720 || src === 1080 || src === 1440 ? [] : ([[src, t("exSource")]] as Array<[number, string]>))];
  segs(row(t("exSize")), sizes, () => choice.height, (v) => (choice.height = v));
  segs(row(t("exFps")), (choice.format === "gif" ? [10, 15, 24] : [30, 60, 120]).map((f) => [f, String(f)] as [number, string]), () => choice.fps, (v) => (choice.fps = v));
  // the sound as recorded without editing: evening it out is for the edited video
  if (choice.format === "mp4" && choice.what !== "raw") {
    const lb = $("button", `ed-toggle${choice.loudness ? " on" : ""}`, `<span>${esc(t("exLoudness"))}</span><i></i>`) as HTMLButtonElement;
    lb.type = "button";
    lb.addEventListener("click", () => {
      choice.loudness = !choice.loudness;
      lb.classList.toggle("on", choice.loudness);
    });
    popExport.append(lb, $("p", "ed-note", esc(t("exLoudnessNote"))));
  }
  if (P().subtitles.length && choice.what !== "raw") {
    const sb = $("button", `ed-toggle${choice.srt ? " on" : ""}`, `<span>${esc(t("exSrt"))}</span><i></i>`) as HTMLButtonElement;
    sb.type = "button";
    sb.addEventListener("click", () => {
      choice.srt = !choice.srt;
      sb.classList.toggle("on", !!choice.srt);
    });
    popExport.append(sb);
  }
  const where = $("p", "ed-note", `${esc(t("exWhere"))}: ${esc(outLabel)}`);
  where.title = outPath;
  const actions = $("div", "ed-pop-actions");
  const go = $("button", "ed-btn paper", `<span>${esc(t("exSave"))}</span><kbd>ENTER</kbd>`) as HTMLButtonElement;
  go.type = "button";
  go.addEventListener("click", () => void startExport(choice));
  actions.append(go);
  popExport.append(where, actions);
  popExport.classList.add("on");
}

async function startExport(choice: Choice): Promise<void> {
  if (!o || !r || exporting) return;
  lastChoice = { ...choice };
  await flushSave();
  exporting = true;
  cancelExport = false;
  video.pause();
  const total = outDuration(P().cuts, dur);
  popExport.innerHTML = `<span class="micro">${esc(t("exTitle"))}</span><div class="ed-progress"><span>${esc(t("exSaving"))} ${choice.format.toUpperCase()}</span><b class="pct">0%</b></div><div class="ed-bar"><i style="width:0"></i></div><div class="ed-progress"><span class="left"></span><span></span></div>`;
  const actions = $("div", "ed-pop-actions");
  const cancel = $("button", "ed-btn line", `<span>${esc(t("exCancel"))}</span><kbd>ESC</kbd>`) as HTMLButtonElement;
  cancel.type = "button";
  cancel.addEventListener("click", () => (cancelExport = true));
  actions.append(cancel);
  popExport.append(actions);
  popExport.classList.add("on");
  const started = performance.now();
  // «both»: two files one after the other, the bar over both
  const what = choice.what ?? "edit";
  const jobs: Array<"edit" | "raw"> = what === "both" ? ["edit", "raw"] : [what];
  let part = 0;
  const progress = (p0: number): void => {
    const p = (part + p0) / jobs.length;
    popExport.querySelector<HTMLElement>(".ed-bar i")!.style.width = `${Math.round(p * 100)}%`;
    popExport.querySelector(".pct")!.textContent = `${Math.round(p * 100)}%`;
    const el = (performance.now() - started) / 1000;
    if (p > 0.03) popExport.querySelector(".left")!.textContent = t("exLeft", fmt(Math.max(0, (el / p) * (1 - p))).replace(/,\d$/, ""));
  };
  try {
    const dones: Array<{ path: string; bytes: number; raw: boolean }> = [];
    for (const job of jobs) {
      if (job === "edit") dones.push({ ...(await runExport(r, o.ctx, o.info.id, choice, progress, () => cancelExport)), raw: false });
      else {
        // the recording as captured: its own project, a black background, the cursor unsmoothed, the sound as recorded
        const plain = { ...plainProject(P()), name: `${P().name} (${t("exRawName")})` };
        const ctx = { ...o.ctx, project: plain, path: smoothPath(o.ctx.log.moves, 0, o.ctx.log.clicks) };
        r.setBackground(await background("color:black"));
        try {
          dones.push({ ...(await runExport(r, ctx, o.info.id, { ...choice, loudness: false, srt: false }, progress, () => cancelExport)), raw: true });
        } finally {
          r.setBackground(await background(P().look.bg, P().look.bgColors));
        }
      }
      part += 1;
    }
    const done = dones[0];
    const rawLen = fmt(dur).replace(/,\d$/, "");
    popExport.innerHTML = `<span class="micro">${esc(t("exTitle"))}</span><div class="ed-done"><b>${esc(t("exDone"))}</b>${dones
      .map((d) => `<span>${esc(d.path)}</span><span>${esc(t("exLength", d.raw ? rawLen : fmt(total).replace(/,\d$/, ""), fmtSize(d.bytes)))}</span>`)
      .join("")}</div>`;
    if (dones.length > 1) {
      // the second file: its own «Open» and «Show»
      const b = $("div", "ed-pop-actions");
      const o2 = $("button", "ed-btn line", esc(t("exOpenRaw"))) as HTMLButtonElement;
      o2.type = "button";
      o2.addEventListener("click", () => void invoke("open_path", { path: dones[1].path }).catch((e) => say(String(e), true)));
      b.append(o2);
      popExport.append(b);
    }
    const a = $("div", "ed-pop-actions");
    const openB = $("button", "ed-btn paper", esc(t("exOpen"))) as HTMLButtonElement;
    openB.type = "button";
    openB.addEventListener("click", () => void invoke("open_path", { path: done.path }).catch((e) => say(String(e), true)));
    const show = $("button", "ed-btn line", esc(t("exShow"))) as HTMLButtonElement;
    show.type = "button";
    show.addEventListener("click", () => void invoke("reveal_path", { path: done.path }).catch((e) => say(String(e), true)));
    const again = $("button", "ed-link", esc(t("exAgain"))) as HTMLButtonElement;
    again.type = "button";
    again.addEventListener("click", buildExport);
    const copy = $("button", "ed-btn line", esc(t("exCopy"))) as HTMLButtonElement;
    copy.type = "button";
    copy.addEventListener("click", () =>
      void invoke("copy_file", { path: done.path })
        .then(() => say(t("exCopied")))
        .catch((e) => say(String(e), true)),
    );
    a.append(openB, copy, show, again);
    popExport.append(a);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e);
    if (msg !== "cancel") say(`${t("exFailed")}: ${msg}`, true);
    buildExport();
  } finally {
    exporting = false;
    paint();
  }
}

// ---------------------------------------------------------------- keys and toasts

function keys(e: KeyboardEvent): void {
  if ((e.target as Element).closest?.("input, textarea")) return;
  if (cropDraft) {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      endCrop(e.key === "Enter");
    }
    return;
  }
  if (e.key === "Escape") {
    if (voiceRec) void toggleVoice();
    else if (exporting) cancelExport = true;
    else if (popExport.classList.contains("on")) popExport.classList.remove("on");
    else if (popMusic.classList.contains("on")) closeMusicList();
    else closePop();
    return;
  }
  if (!o) return;
  if (e.ctrlKey && (e.code === "KeyZ" || e.code === "KeyY")) {
    e.preventDefault();
    undo(e.code === "KeyZ" && !e.shiftKey);
    return;
  }
  if (e.ctrlKey && e.code === "KeyE") {
    e.preventDefault();
    if (!exporting) buildExport();
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === "Enter" && popExport.classList.contains("on") && !exporting) {
    e.preventDefault();
    void startExport(lastChoice);
    return;
  }
  if (e.code === "Space") {
    e.preventDefault();
    play();
  } else if (e.code === "KeyZ") addZoomHere();
  else if (e.code === "KeyX") addCutHere();
  else if (e.code === "KeyS") addHere("speed");
  else if (e.code === "KeyV") void toggleVoice();
  else if (e.code === "KeyN") addHere("note");
  else if (e.code === "KeyP") addSpotHere();
  else if (e.key === "Delete" || e.key === "Backspace") deleteSelected();
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const step = e.shiftKey ? 1 : 1 / (o.info.meta.fps || 60);
    seek(video.currentTime + (e.key === "ArrowLeft" ? -step : step));
  } else if (e.key === "Home") seek(toRecording(0, P().cuts, dur));
  else if (e.key === "End") seek(dur);
}

function say(text: string, err = false): void {
  toast.className = `ed-toast on${err ? " err" : ""}`;
  toast.textContent = text;
  window.clearTimeout(Number(toast.dataset.t));
  toast.dataset.t = String(window.setTimeout(() => toast.classList.remove("on"), 4200));
}

// ---------------------------------------------------------------- go (last: everything above is defined)

const q = new URLSearchParams(location.search);
if (q.has("selftest")) void import("./selftest.ts").then((m) => m.run(q.get("selftest") ?? "gpu", q.get("id")));
else if (q.has("wintest")) void import("../common/wintest.ts").then((m) => m.winTest());
else void boot();
