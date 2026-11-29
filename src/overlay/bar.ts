/**
 * The recording plaque in its own small window (src-tauri/src/record.rs, label `bar`), after Lux's
 * И-07: the timer plaque's shape, 420 × 41 at the top of the recorded monitor with ears 10, kept out
 * of the video. A blinking dot, «Recording 01:24», pause, «■ Stop», LuxCast's mark; «Saving…» at the end.
 */
import "./overlay.css";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { setLang, t } from "../common/i18n.ts";
import { svg } from "../common/icons.ts";

interface RecordState {
  state: string;
  elapsed_ms: number;
  at: number;
  warn: string | null;
}

/** LuxCast's mark: the frame's corners around the spark, the timeline under it (as the app icon), 20 px. */
const MARK = `<svg class="bar-mark" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5V2.5H7M17 2.5H21V6.5M21 12V16H17M7 16H3V12" fill="none" stroke="#ede8e1" stroke-width="2"/><path d="M12 5.25c.22 2.1 1.75 3.7 4 4-2.25.3-3.78 1.9-4 4-.22-2.1-1.75-3.7-4-4 2.25-.3 3.78-1.9 4-4Z" fill="#e09d69"/><path d="M3 20.5H14.5" stroke="#8c867e" stroke-width="1.6"/><path d="M14.5 20.5H21" stroke="#4a4743" stroke-width="1.6"/><path d="M14.5 18.3V22.7" stroke="#ede8e1" stroke-width="1.6"/></svg>`;

const bar = document.createElement("div");
bar.className = "bar";
document.body.className = "ov";
document.body.append(bar);

let st: RecordState = { state: "idle", elapsed_ms: 0, at: Date.now(), warn: null };
let timer = 0;

function build(): void {
  bar.innerHTML = `
  <svg class="bar-plate" width="420" height="41" viewBox="0 0 420 41" aria-hidden="true"><path d="M0 0H420C414.5 0 410 4.5 410 10V27C410 34.7 403.7 41 396 41H24C16.3 41 10 34.7 10 27V10C10 4.5 5.5 0 0 0Z"/></svg>
  <i class="bar-dot"></i><span class="bar-lbl"></span><b class="bar-time">00:00</b>
  <button class="bar-pause" type="button"></button>
  <button class="bar-stop" type="button"><i></i><span>${t("barStop")}</span></button>
  ${MARK}`;
  bar.querySelector(".bar-pause")!.addEventListener("click", () => void invoke("rec_pause", { on: st.state === "rec" }).catch(() => undefined));
  bar.querySelector(".bar-stop")!.addEventListener("click", () => void invoke("rec_stop").catch(() => undefined));
}

function paint(): void {
  bar.dataset.state = st.state;
  window.clearInterval(timer);
  const lbl = bar.querySelector(".bar-lbl")!;
  const time = bar.querySelector<HTMLElement>(".bar-time")!;
  if (st.state === "saving") {
    lbl.textContent = `${t("barSaving")}…`;
    return;
  }
  lbl.textContent = st.state === "paused" ? t("barPaused") : t("barRec");
  const pause = bar.querySelector<HTMLElement>(".bar-pause")!;
  pause.innerHTML = svg(st.state === "paused" ? "play" : "pause", 12);
  pause.setAttribute("aria-label", st.state === "paused" ? t("barGoOn") : t("barPause"));
  pause.title = pause.getAttribute("aria-label") ?? "";
  const tick = (): void => {
    const ms = st.elapsed_ms + (st.state === "rec" ? Math.max(0, Date.now() - st.at) : 0);
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    time.textContent = h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  tick();
  if (st.state === "rec") timer = window.setInterval(tick, 250);
}

async function boot(): Promise<void> {
  if (isTauri()) {
    const view = await invoke<{ lang: string }>("app_view").catch(() => null);
    setLang(view?.lang);
    build();
    void listen<RecordState>("luxcast://record", (e) => {
      st = e.payload;
      paint();
    });
    invoke<RecordState>("record_state").then((s) => {
      st = s;
      paint();
    }, () => undefined);
  } else {
    // the browser: «?state=rec|paused|saving»
    setLang(navigator.language);
    build();
    st = { state: new URLSearchParams(location.search).get("state") ?? "rec", elapsed_ms: 84_000, at: Date.now(), warn: null };
    paint();
  }
}

void boot();
