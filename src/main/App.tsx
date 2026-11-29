/**
 * The main window (React + Tailwind), in Lux's look: the header with the tabs on Q and E (the apricot
 * plate under the current one), «Recordings» (a new recording on the left, the recordings on the right)
 * and «Settings». Square corners, ink and paper, LUX/Button keys, the light from above.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setLang, t } from "../common/i18n.ts";
import { mountGlow } from "../common/glow.ts";
import { Icon, Kc, KeyButton, Logo } from "../common/ui.tsx";
import { call, tauri, type Item, type RecordState, type View } from "./api.ts";
import { LinkButton } from "./parts.tsx";
import { RecordTab } from "./Record.tsx";
import { SettingsTab } from "./Settings.tsx";

export type Tab = "record" | "settings";
export const TABS: Tab[] = ["record", "settings"];

/** Q and E step through the tabs, as in the hub (by the key's place, so Й and У too); not in fields. */
export function tabKey(e: { code: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }, inField: boolean, tab: Tab): Tab | null {
  if (inField || e.ctrlKey || e.altKey || e.metaKey) return null;
  const i = TABS.indexOf(tab);
  if (e.code === "KeyQ") return TABS[Math.max(0, i - 1)];
  if (e.code === "KeyE") return TABS[Math.min(TABS.length - 1, i + 1)];
  return null;
}

export function App() {
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<Tab>(() => (!tauri && typeof location !== "undefined" && new URLSearchParams(location.search).get("tab") === "settings" ? "settings" : "record"));
  const [items, setItems] = useState<Item[]>([]);
  const [rec, setRec] = useState<RecordState | null>(null);
  const [error, setError] = useState("");
  const live = useRef({ tab });
  live.current = { tab };

  const show = useCallback((v: View | null) => {
    if (!v) return;
    setLang(v.lang);
    setView(v);
  }, []);

  const change = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        show(await call<View>("settings_set", { patch }));
        setError("");
      } catch (e) {
        setError(String(e instanceof Error ? e.message : e));
      }
    },
    [show],
  );

  const reload = useCallback(() => {
    void call<Item[]>("library_list").then((l) => setItems(l ?? []));
  }, []);

  useEffect(() => {
    void call<View>("app_view").then(show);
    reload();
    void call<RecordState>("record_state").then(setRec);
    if (!tauri) return;
    const offs = [
      listen("luxcast://settings", () => void call<View>("app_view").then(show)),
      listen("luxcast://show-settings", () => setTab("settings")),
      listen("luxcast://show-records", () => setTab("record")),
      listen("luxcast://library", reload),
      listen<RecordState>("luxcast://record", (e) => {
        setRec(e.payload);
        if (e.payload.state === "error" && e.payload.error) setError(e.payload.error);
      }),
    ];
    // the window shows itself once drawn (it is made hidden)
    requestAnimationFrame(() => void getCurrentWindow().show().then(() => getCurrentWindow().setFocus()));
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, [show, reload]);

  useEffect(() => mountGlow(document.body), []);

  const start = useCallback((mode: string) => void call("record_start", { mode }).catch((e) => setError(String(e))), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const inField = !!(e.target as HTMLElement)?.closest("input, select, textarea, [data-listening]");
      const next = tabKey(e, inField, live.current.tab);
      if (next) {
        e.preventDefault();
        setTab(next);
        return;
      }
      if (inField) return;
      if (live.current.tab === "settings") {
        if (e.key === "Escape") {
          e.preventDefault();
          setTab("record");
        }
        return;
      }
      if (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3") {
        e.preventDefault();
        start(["area", "window", "screen"][Number(e.code.slice(-1)) - 1]);
      } else if (e.key === "Escape" && tauri) {
        e.preventDefault();
        void getCurrentWindow().close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [start]);

  if (!view) return null;

  return (
    <div className="relative z-[2] flex h-full flex-col border border-l1">
      <header data-tauri-drag-region className="flex h-12 flex-none items-center justify-between border-b border-l1 pr-1 pl-5">
        <div data-tauri-drag-region className="flex items-center gap-3 text-[16px] font-semibold tracking-[0.14em]">
          <Logo />
          <span data-tauri-drag-region>LUXCAST</span>
        </div>
        <Tabs tab={tab} setTab={setTab} lang={view.lang} />
        <div className="flex">
          <WinButton title={t("minimize")} icon="minus" onClick={() => tauri && void getCurrentWindow().minimize()} />
          <WinButton title={t("hideToTray")} icon="close" onClick={() => tauri && void getCurrentWindow().close()} />
        </div>
      </header>

      {tab === "settings" ? (
        <SettingsTab view={view} show={show} change={change} setError={setError} error={error} />
      ) : (
        <RecordTab view={view} items={items} rec={rec} change={change} start={start} reload={reload} setError={setError} error={error} />
      )}

      <footer className="flex h-10 flex-none items-center gap-[22px] border-t border-l1 pr-7 pl-9">
        {tab === "record" ? (
          <>
            <KeyButton keys={["1", "2", "3"]} label={`${t("modeArea")}, ${t("modeWindow")}, ${t("modeScreen")}`} />
            {view.settings.key_record ? <KeyButton keys={[view.settings.key_record.toUpperCase().replace("SUPER", "WIN")]} label={t("keyRecord")} /> : null}
            <KeyButton keys={["ESC"]} label={t("footHide")} />
          </>
        ) : (
          <KeyButton keys={["ESC"]} label={t("footBack")} />
        )}
        <span className="flex-1" />
        <span className="font-mono text-[11px] text-l2">v{view.version}</span>
        <LinkButton onClick={() => void call("app_quit")}>{t("quit")}</LinkButton>
      </footer>
    </div>
  );
}

/**
 * The tabs as the hub's header (LUX/Header): Q, the labels (10 px caps, ash; paper on hover with a line
 * growing under it), the current one on the apricot plate that slides to the next in 200 ms, E.
 */
function Tabs({ tab, setTab, lang }: { tab: Tab; setTab: (t: Tab) => void; lang: string }) {
  const refs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const [plate, setPlate] = useState<{ left: number; width: number } | null>(null);
  const [slide, setSlide] = useState(false);
  useLayoutEffect(() => {
    const measure = (): void => {
      const b = refs.current[tab];
      if (b) setPlate({ left: b.offsetLeft, width: b.offsetWidth });
    };
    measure();
    // the fonts may come a moment later and change the widths
    void document.fonts?.ready.then(measure);
  }, [tab, lang]);
  useEffect(() => {
    const id = requestAnimationFrame(() => setSlide(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <nav className="flex h-full items-center">
      <TabKey label="Q" title={t("tabRecord")} onClick={() => setTab("record")} />
      <div className="relative mx-3 flex items-center">
        {plate ? (
          <span
            aria-hidden="true"
            className={`absolute top-0 h-7 bg-linear-to-b from-ink0/0 to-apricot ${slide ? "transition-[left,width] duration-200 ease-lux" : ""}`}
            style={{ left: plate.left, width: plate.width }}
          />
        ) : null}
        {TABS.map((id) => (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el;
            }}
            type="button"
            onClick={() => setTab(id)}
            className={`group relative z-[1] h-7 px-3 text-[10px] font-light tracking-[0.12em] transition-colors duration-150 ${tab === id ? "text-paper" : "text-ash hover:text-paper"}`}
          >
            {id === "record" ? t("tabRecord") : t("tabSettings")}
            {tab === id ? null : <span aria-hidden="true" className="absolute bottom-0.5 left-3 h-px w-0 bg-ash transition-[width] duration-200 ease-lux group-hover:w-[calc(100%-24px)]" />}
          </button>
        ))}
      </div>
      <TabKey label="E" title={t("tabSettings")} onClick={() => setTab("settings")} />
    </nav>
  );
}

/** Q or E beside the tabs: a LUX/Button key alone, the header's full height to click. */
function TabKey({ label, title, onClick }: { label: string; title: string; onClick: () => void }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="btn-key flex h-full items-center px-1.5">
      <Kc label={label} />
    </button>
  );
}

function WinButton({ title, icon, onClick }: { title: string; icon: string; onClick: () => void }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="grid h-10 w-11 place-items-center text-ash transition-colors hover:bg-ink2 hover:text-paper">
      <Icon name={icon} />
    </button>
  );
}
