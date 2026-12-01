/**
 * The settings tab: the keys (record and stop, open the window), where they work, where videos go,
 * Windows and the language, the licences.
 */
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../common/i18n.ts";
import { chip, record } from "../common/keys.ts";
import { Icon, Kc } from "../common/ui.tsx";
import { call, tauri, type Upd, type UpdateView, type View } from "./api.ts";
import { Check, Label, LinkButton, Section } from "./parts.tsx";
import { Programs } from "./Programs.tsx";
import { Subtitles } from "./Subtitles.tsx";

type Which = "key_record" | "key_open";
type Listening = { which: Which; live: string; note: string } | null;

export function SettingsTab(props: { view: View; show: (v: View | null) => void; change: (patch: Record<string, unknown>) => Promise<void>; setError: (s: string) => void; error: string }) {
  const { view, show, change, setError, error } = props;
  const s = view.settings;
  const [listening, setListening] = useState<Listening>(null);
  const live = useRef(listening);
  live.current = listening;

  const stop = useCallback(async () => {
    setListening(null);
    show(await call<View>("settings_keys_pause", { paused: false }).catch(() => null));
  }, [show]);

  const listen = useCallback(async (which: Which) => {
    setListening({ which, live: "", note: "" });
    await call("settings_keys_pause", { paused: true }).catch(() => null);
  }, []);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      const rec = live.current;
      if (!rec) return;
      ev.preventDefault();
      ev.stopPropagation();
      const plain = !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey;
      if (ev.key === "Escape" && plain) return void stop();
      if ((ev.key === "Backspace" || ev.key === "Delete") && plain) {
        void change({ [rec.which]: "" }).then(stop);
        return;
      }
      const r = record(ev);
      if (r.kind === "wait") {
        const held = [ev.ctrlKey && "Ctrl", ev.altKey && "Alt", ev.shiftKey && "Shift", ev.metaKey && "Super"].filter(Boolean).join("+");
        setListening({ ...rec, live: `${held}+…`, note: "" });
      } else if (r.kind === "needs-modifier") setListening({ ...rec, live: "", note: t("keyNeedsModifier") });
      else if (r.kind === "ok") void change({ [rec.which]: r.label }).then(stop);
    };
    const onBlur = (): void => void (live.current && stop());
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [change, stop]);

  const pickFolder = (): void => {
    void call<View | null>("settings_pick_folder")
      .then((v) => v && show(v))
      .catch((x) => setError(String(x instanceof Error ? x.message : x)));
  };

  const keyRow = (which: Which, title: string, ok: boolean | null): ReactNode => {
    const on = listening?.which === which;
    let keyChip;
    if (on) keyChip = <Kc label={listening!.live ? chip(listening!.live) : t("keyListen").toUpperCase()} variant="listen" />;
    else if (s[which]) keyChip = <Kc label={chip(s[which])} variant={ok === false ? "danger" : ""} />;
    else keyChip = <Kc label={t("keyNone")} variant="ghost" />;
    return (
      <div className="border-b border-l1 py-3 pr-3 pl-2" data-listening={on ? "" : undefined}>
        <div className="flex min-h-8 items-center gap-4">
          <span className="w-[180px] text-[14px]">{title}</span>
          <button type="button" className="flex p-0" onClick={() => void listen(which)}>
            {keyChip}
          </button>
          <LinkButton onClick={() => void listen(which)}>{s[which] ? t("change") : t("keySet")}</LinkButton>
        </div>
        {on ? <div className="mt-1 pl-[196px] text-[11px] text-paper">{listening!.note || t("keyListenHint")}</div> : null}
        {!on && s[which] && ok === false ? <div className="mt-1 pl-[196px] text-[11px] text-signal">{t("keyTaken")}</div> : null}
      </div>
    );
  };

  return (
    <main className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col overflow-y-auto pt-6 pr-8 pb-[18px] pl-9">
        <h1 className="m-0 text-[28px] leading-[34px] font-semibold tracking-[-0.01em]">
          LuxCast <span className="font-normal text-ash">{t("setTitle")}</span>
        </h1>
        <p className="mt-1.5 mb-5 max-w-[560px] text-[13px] leading-[19px] text-ash">{t("setLead")}</p>
        <Label className="border-b border-l1 pb-2.5">{t("keys")}</Label>
        {keyRow("key_record", t("keyRecord"), view.key_record_ok)}
        {keyRow("key_open", t("keyOpen"), view.key_open_ok)}
        <Programs s={s} change={change} show={show} setError={setError} />
        <Subtitles s={s} change={change} setError={setError} />
      </section>

      <aside className="flex w-[340px] flex-none flex-col overflow-y-auto border-l border-l1 bg-ink0/85 pt-5 pr-3 pb-4 pl-[22px] [scrollbar-gutter:stable]">
        <div className="pb-3.5">
          <Label>{t("where")}</Label>
          <div className="flex min-h-[26px] items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2 text-[12px] text-ash" title={view.out_path}>
              <Icon name="folder" />
              <span className="truncate">{view.out_label}</span>
            </span>
            <span className="flex gap-3">
              <LinkButton onClick={() => void call("open_path", { path: view.out_path }).catch((x) => setError(String(x)))}>{t("open")}</LinkButton>
              <LinkButton onClick={pickFolder}>{t("change")}</LinkButton>
            </span>
          </div>
        </div>

        <Section>
          <Label>{t("system")}</Label>
          <Check checked={s.autostart} label={t("autostart")} onChange={(v) => void change({ autostart: v })} />
          <div className="mt-2 flex items-center gap-3">
            <span className="text-[12px] text-ash">{t("language")}</span>
            <div className="flex border border-l2">
              {[
                ["auto", t("langAuto")],
                ["ru", "Русский"],
                ["en", "English"],
              ].map(([value, text], i) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => void change({ lang: value })}
                  className={`h-[26px] px-2.5 text-[12px] whitespace-nowrap ${i ? "border-l border-l2" : ""} ${s.lang === value ? "bg-paper text-ink0" : "text-ash hover:text-paper"}`}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        </Section>

        <Section>
          <Label>{t("about")}</Label>
          <p className="mt-0 mb-2 text-[12px] leading-[17px] text-ash">{t("aboutLine")}</p>
          <AboutRow label={t("version")}>
            <span className="font-mono text-[12px] text-paper">{view.version}</span>
          </AboutRow>
          <AboutRow label={t("source")}>
            <LinkButton onClick={() => void call("open_path", { path: "https://github.com/timaTyannn/LuxCast" }).catch((x) => setError(String(x)))}>github.com/timaTyannn/LuxCast</LinkButton>
          </AboutRow>
          <AboutRow label={t("licenses")}>
            <LinkButton onClick={() => void call("licenses_open").catch((x) => setError(String(x)))}>{t("licensesOpen")}</LinkButton>
          </AboutRow>
          <p className="mt-1 mb-0 text-[11px] leading-[16px] text-ash">{t("licensesLine")}</p>
          <Update view={view} setError={setError} />
          <div className="mt-2">
            <Check checked={view.settings.update_auto} label={t("updAuto")} onChange={(v) => void change({ update_auto: v })} />
          </div>
        </Section>
        <div className="flex-1" />
        {error ? <p className="mt-2 mb-0 text-[12px] text-signal">{error}</p> : null}
      </aside>
    </main>
  );
}

/** The quiet look at GitHub happens once per window. */
let autoChecked = false;

/**
 * Updates from GitHub (update.rs): «Check for updates», then «Update to X» when there is a newer release; the
 * download's progress, then LuxCast restarts itself on the new version.
 */
function Update({ view, setError }: { view: View; setError: (s: string) => void }) {
  const [upd, setUpd] = useState<Upd>({ state: "idle" });
  const check = useCallback(async (quiet: boolean) => {
    setUpd((u) => (quiet ? u : { state: "checking" }));
    try {
      const info = await call<UpdateView>("update_check");
      setUpd({ state: info.newer ? "available" : "latest", info });
    } catch (e) {
      setUpd(quiet ? { state: "idle" } : { state: "error", error: String(e instanceof Error ? e.message : e) });
    }
  }, []);
  const install = useCallback(async () => {
    setUpd((u) => ("info" in u ? { state: "downloading", info: u.info, pct: 0 } : u));
    try {
      await call("update_install");
      setUpd((u) => ("info" in u ? { state: "restarting", info: u.info } : u));
    } catch (e) {
      setUpd({ state: "error", error: String(e instanceof Error ? e.message : e) });
    }
  }, []);
  useEffect(() => {
    if (!tauri) return;
    const off = listen<{ got: number; total: number }>("luxcast://update", (e) =>
      setUpd((u) => ("info" in u ? { state: "downloading", info: u.info, pct: e.payload.total ? Math.floor((e.payload.got * 100) / e.payload.total) : 0 } : u)),
    );
    return () => void off.then((f) => f());
  }, []);
  useEffect(() => {
    if (autoChecked || !view.settings.update_auto) return;
    autoChecked = true;
    void check(true);
  }, [view.settings.update_auto, check]);
  const busy = upd.state === "checking" || upd.state === "downloading" || upd.state === "restarting";
  let line = "";
  let tone = "text-ash";
  if (upd.state === "idle" && view.just_updated) line = t("updDone", view.version);
  if (upd.state === "checking") line = t("updChecking");
  if (upd.state === "latest") line = t("updLatest");
  if (upd.state === "available") [line, tone] = [t("updAvailable", upd.info.latest), "text-paper"];
  if (upd.state === "downloading") line = t("updDownloading", upd.pct);
  if (upd.state === "restarting") line = t("updRestarting");
  if (upd.state === "error") [line, tone] = [upd.error, "text-signal"];
  const btn = "h-8 border px-3 text-[12px] whitespace-nowrap transition-colors disabled:cursor-default";
  return (
    <div className="mt-3">
      <div className="flex items-center gap-3">
        {upd.state === "available" ? (
          <button type="button" onClick={() => void install()} className={`${btn} border-paper bg-paper font-medium text-ink0 hover:bg-[#f6f2ec]`}>
            {t("updInstall", upd.info.latest)}
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={() => void check(false)} className={`${btn} ${busy ? "border-l1 text-l2" : "border-l2 text-ash hover:border-ash hover:text-paper"}`}>
            {t("updCheck")}
          </button>
        )}
        {upd.state === "available" ? <LinkButton onClick={() => void call("update_page").catch((x) => setError(String(x)))}>{t("updNotes")}</LinkButton> : null}
      </div>
      <p className={`mt-1.5 mb-0 text-[12px] leading-[17px] ${line ? tone : "text-ash"}`}>{line || t("updLine")}</p>
      {upd.state === "downloading" ? (
        <div className="mt-1.5 h-0.5 w-full bg-l1">
          <div className="h-full bg-paper transition-[width] duration-150" style={{ width: `${upd.pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function AboutRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[26px] items-center justify-between gap-3 text-[12px]">
      <span className="text-paper">{label}</span>
      {children}
    </div>
  );
}
