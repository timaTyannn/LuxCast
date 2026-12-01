/**
 * The window's link to the shell (src-tauri/src/main.rs), and a stand-in for it when the page runs in a
 * plain browser (`bun run dev`), so the window can be looked at without Tauri.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";

export interface Settings {
  lang: string;
  autostart: boolean;
  key_record: string;
  key_open: string;
  mode: "area" | "window" | "screen";
  system_audio: boolean;
  mic: boolean;
  mic_device: string;
  camera: boolean;
  camera_device: string;
  keys: boolean;
  stt_mode: "local" | "openai" | "groq" | "custom";
  stt_model: string;
  stt_lang: "auto" | "ru" | "en";
  stt_base_url: string;
  stt_api_model: string;
  /** A quiet look for a newer release when the settings open. */
  update_auto: boolean;
  fps: 30 | 60 | 120;
  countdown: boolean;
  last_rect: [number, number, number, number] | null;
  out_dir: string;
  style: Record<string, unknown>;
  /** Where the keys work: everywhere, everywhere but `apps`, only in `apps`. */
  apps_mode: "all" | "except" | "only";
  /** Programs by exe name, lower-case. */
  apps: string[];
}

/** A program with a window open now (`apps_running`). */
export interface Running {
  exe: string;
  title: string;
}

export interface View {
  settings: Settings;
  lang: string;
  version: string;
  out_label: string;
  out_path: string;
  key_record_ok: boolean | null;
  key_open_ok: boolean | null;
  /** This run was started by an update. */
  just_updated?: boolean;
}

/** What «Check for updates» found (update.rs). */
export interface UpdateView {
  current: string;
  latest: string;
  newer: boolean;
  notes: string;
  size: number;
}

/** Where the update stands in the window. */
export type Upd =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "latest" | "available"; info: UpdateView }
  | { state: "downloading"; info: UpdateView; pct: number }
  | { state: "restarting"; info: UpdateView }
  | { state: "error"; error: string };

/** A recording in the list (`library_list`). */
export interface Item {
  id: string;
  name: string;
  created: number;
  duration_ms: number;
  w: number;
  h: number;
  source: string;
  thumb: boolean;
  edited: boolean;
  bytes: number;
}

/** A camera (`cameras_list`): its id and name. */
export interface Camera {
  id: string;
  name: string;
}

export interface Mic {
  id: string;
  name: string;
  default: boolean;
}

export interface RecordState {
  state: string;
  elapsed_ms: number;
  at: number;
  mode: string;
  error: string | null;
  warn: string | null;
  id: string | null;
}

export const tauri = isTauri();

export function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return tauri ? invoke<T>(cmd, args) : demoCall<T>(cmd, args);
}

/** A recording's file for the page (`luxcast://`, served with ranges by the shell). */
export function fileUrl(id: string, name: string): string {
  return tauri ? `http://luxcast.localhost/${id}/${name}` : "";
}

// ---------------------------------------------------------------- the browser stand-in

const browserLang = (): string => (typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ru") ? "ru" : "en");

let demo: View = {
  settings: {
    lang: "auto",
    autostart: false,
    key_record: "Ctrl+Alt+R",
    key_open: "",
    mode: "area",
    system_audio: true,
    mic: false,
    mic_device: "",
    camera: false,
    camera_device: "",
    keys: true,
    stt_mode: "local",
    stt_model: "base",
    stt_lang: "auto",
    stt_base_url: "",
    stt_api_model: "",
    update_auto: true,
    fps: 60,
    countdown: true,
    last_rect: null,
    out_dir: "",
    style: {},
    apps_mode: "all",
    apps: [],
  },
  lang: browserLang(),
  version: "0.1.0",
  out_label: browserLang() === "ru" ? "Видео\\LuxCast" : "Videos\\LuxCast",
  out_path: "C:\\Users\\you\\Videos\\LuxCast",
  key_record_ok: true,
  key_open_ok: null,
};

let demoItems: Item[] = [
  { id: "1795920000000", name: "Демо интерфейса", created: Date.now() - 3_600_000, duration_ms: 84_000, w: 1920, h: 1080, source: "area", thumb: false, edited: true, bytes: 48_000_000 },
  { id: "1795910000000", name: "Запись 28.11 14.32", created: Date.now() - 86_400_000, duration_ms: 12_400, w: 1280, h: 720, source: "window", thumb: false, edited: false, bytes: 9_200_000 },
];

if (typeof location !== "undefined" && !tauri && new URLSearchParams(location.search).has("empty")) demoItems = [];

function demoCall<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const a = args ?? {};
  if (cmd === "settings_set") {
    const patch = (a.patch ?? {}) as Partial<Settings>;
    demo = { ...demo, settings: { ...demo.settings, ...patch } };
    if (patch.lang) demo.lang = patch.lang === "auto" ? browserLang() : patch.lang;
  }
  if (cmd === "app_view" || cmd === "settings_set" || cmd === "settings_keys_pause") return Promise.resolve(structuredClone(demo) as T);
  if (cmd === "settings_pick_folder") {
    demo.settings = { ...demo.settings, out_dir: "D:\\Clips" };
    demo.out_label = demo.out_path = "D:\\Clips";
    return Promise.resolve(structuredClone(demo) as T);
  }
  if (cmd === "library_list") return Promise.resolve(structuredClone(demoItems) as T);
  if (cmd === "library_delete") demoItems = demoItems.filter((i) => i.id !== a.id);
  if (cmd === "library_rename") demoItems = demoItems.map((i) => (i.id === a.id ? { ...i, name: String(a.name) } : i));
  if (cmd === "stt_status")
    return Promise.resolve({ mode: demo.settings.stt_mode, model: demo.settings.stt_model, lang: "auto", base_url: "", api_model: "", local_bin: false, local_models: [], models: [["base", 147951465], ["small", 487601967]], keys: { openai: false, groq: false, custom: false }, busy: false } as T);
  if (cmd === "cameras_list") return Promise.resolve([{ id: "c", name: "Logi C270 HD WebCam" }] satisfies Camera[] as T);
  if (cmd === "mics_list") return Promise.resolve([{ id: "a", name: "Микрофон (USB Audio)", default: true }, { id: "b", name: "Гарнитура", default: false }] satisfies Mic[] as T);
  if (cmd === "record_state") return Promise.resolve({ state: "idle", elapsed_ms: 0, at: Date.now(), mode: "", error: null, warn: null, id: null } satisfies RecordState as T);
  if (cmd === "apps_running") {
    return Promise.resolve([
      { exe: "chrome.exe", title: "New tab" },
      { exe: "explorer.exe", title: "Pictures" },
      { exe: "cs2.exe", title: "Counter-Strike 2" },
    ] satisfies Running[] as T);
  }
  console.log("demo", cmd, args);
  return Promise.resolve(null as T);
}
