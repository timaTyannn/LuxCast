/**
 * «Recordings»: a new recording on the left (Area, Window, Screen; the sound; frames a second, the
 * 3-2-1; the key), the recordings on the right as cards (the frame a second in, the name, the length,
 * when). A card opens the editor; its corner has «show in folder», «rename» and «delete» (into the
 * Recycle Bin, asked first).
 */
import { useEffect, useRef, useState } from "react";
import { duration, size, t, when } from "../common/i18n.ts";
import { chip } from "../common/keys.ts";
import { Icon, Kc } from "../common/ui.tsx";
import { call, fileUrl, type Camera, type Item, type Mic, type RecordState, type View } from "./api.ts";
import { Check, Label, LinkButton, Section } from "./parts.tsx";

const MODES: Array<{ id: "area" | "window" | "screen"; icon: string; title: "modeArea" | "modeWindow" | "modeScreen"; line: "modeAreaLine" | "modeWindowLine" | "modeScreenLine" }> = [
  { id: "area", icon: "area", title: "modeArea", line: "modeAreaLine" },
  { id: "window", icon: "window", title: "modeWindow", line: "modeWindowLine" },
  { id: "screen", icon: "screen", title: "modeScreen", line: "modeScreenLine" },
];

export function RecordTab(props: {
  view: View;
  items: Item[];
  rec: RecordState | null;
  change: (patch: Record<string, unknown>) => Promise<void>;
  start: (mode: string) => void;
  reload: () => void;
  setError: (s: string) => void;
  error: string;
}) {
  const { view, items, rec, change, start, reload, setError, error } = props;
  const s = view.settings;
  const [mics, setMics] = useState<Mic[]>([]);
  const [cams, setCams] = useState<Camera[]>([]);
  useEffect(() => {
    void call<Mic[]>("mics_list").then((m) => setMics(m ?? []));
    void call<Camera[]>("cameras_list").then((c) => setCams(c ?? []));
  }, []);
  const busy = !!rec && ["pick", "countdown", "starting", "rec", "paused", "saving"].includes(rec.state);

  return (
    <main className="flex min-h-0 flex-1">
      <aside className="flex w-[340px] flex-none flex-col overflow-y-auto border-r border-l1 bg-ink0/85 pt-5 pr-3 pb-4 pl-[22px] [scrollbar-gutter:stable]">
        <Label>{t("newRec")}</Label>
        <div className="flex flex-col gap-1.5 pb-3.5">
          {MODES.map((m, i) => (
            <button
              key={m.id}
              type="button"
              disabled={busy}
              onClick={() => start(m.id)}
              className={`group flex h-[58px] items-center gap-3.5 border px-3.5 text-left transition-colors disabled:opacity-40 ${s.mode === m.id ? "border-l2 bg-ink2" : "border-l1 hover:border-l2 hover:bg-ink1"}`}
            >
              <span className="grid h-9 w-9 flex-none place-items-center bg-ink3 text-paper">
                <Icon name={m.icon} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className="text-[14px] font-medium">{t(m.title)}</b>
                <i className="truncate text-[11px] text-ash not-italic">{t(m.line)}</i>
              </span>
              <Kc label={String(i + 1)} />
            </button>
          ))}
        </div>

        <Section>
          <Label>{t("sound")}</Label>
          <Check checked={s.system_audio} label={t("systemAudio")} onChange={(v) => void change({ system_audio: v })} />
          <p className="mt-0 mb-1.5 pl-6 text-[11px] text-ash">{t("systemAudioLine")}</p>
          <Check checked={s.mic} label={t("mic")} onChange={(v) => void change({ mic: v })} />
          <p className="mt-0 mb-1.5 pl-6 text-[11px] text-ash">{t("micLine")}</p>
          {s.mic && mics.length ? (
            <div className="pl-6">
              <select
                value={s.mic_device}
                onChange={(e) => void change({ mic_device: e.target.value })}
                className="h-8 w-full border border-l2 bg-ink0 px-2 text-[12px] text-paper outline-none focus:border-ash"
              >
                <option value="">{`${t("micDefault")}${mics.find((m) => m.default) ? `: ${mics.find((m) => m.default)!.name}` : ""}`}</option>
                {mics.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </Section>

        <Section>
          <Label>{t("cameraLabel")}</Label>
          <Check checked={s.camera} label={t("camera")} onChange={(v) => void change({ camera: v })} />
          <p className="mt-0 mb-1.5 pl-6 text-[11px] text-ash">{cams.length ? t("cameraLine") : t("cameraNone")}</p>
          {s.camera && cams.length > 1 ? (
            <div className="pl-6">
              <select
                value={s.camera_device}
                onChange={(e) => void change({ camera_device: e.target.value })}
                className="h-8 w-full border border-l2 bg-ink0 px-2 text-[12px] text-paper outline-none focus:border-ash"
              >
                <option value="">{`${t("cameraFirst")}: ${cams[0].name}`}</option>
                {cams.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : s.camera && cams.length === 1 ? (
            <p className="mt-0 mb-0 pl-6 text-[12px] text-paper">{cams[0].name}</p>
          ) : null}
        </Section>

        <Section>
          <Label>{t("keysLabel")}</Label>
          <Check checked={s.keys} label={t("keysOnScreen")} onChange={(v) => void change({ keys: v })} />
          <p className="mt-0 mb-0 pl-6 text-[11px] text-ash">{t("keysOnScreenLine")}</p>
        </Section>

        <Section>
          <Label>{t("picture")}</Label>
          <div className="flex h-[26px] items-center justify-between gap-3">
            <span className="text-[13px]">{t("fps")}</span>
            <div className="flex border border-l2">
              {[30, 60, 120].map((f, i) => (
                <button key={f} type="button" onClick={() => void change({ fps: f })} className={`h-[26px] w-11 font-mono text-[12px] ${i ? "border-l border-l2" : ""} ${s.fps === f ? "bg-paper text-ink0" : "text-ash hover:text-paper"}`}>
                  {f}
                </button>
              ))}
            </div>
          </div>
          {s.fps === 120 ? <p className="mt-1 mb-0 text-[11px] leading-[15px] text-ash">{t("fps120Line")}</p> : null}
          <div className="mt-1.5">
            <Check checked={s.countdown} label={t("countdown")} onChange={(v) => void change({ countdown: v })} />
          </div>
        </Section>

        {s.key_record ? (
          <Section>
            <div className="flex items-center gap-3">
              <Kc label={chip(s.key_record)} variant={view.key_record_ok === false ? "danger" : ""} />
              <span className="text-[12px] text-ash">{view.key_record_ok === false ? t("keyTaken") : t("keyRecordLine")}</span>
            </div>
          </Section>
        ) : null}
        <div className="flex-1" />
        {error ? <p className="mt-2 mb-0 text-[12px] text-signal">{error}</p> : null}
      </aside>

      <section className="flex min-w-0 flex-1 flex-col pt-6 pr-6 pb-4 pl-7">
        <h1 className="m-0 text-[28px] leading-[34px] font-semibold tracking-[-0.01em]">
          LuxCast <span className="font-normal text-ash">{t("subtitle")}</span>
        </h1>
        <p className="mt-1.5 mb-4 max-w-[620px] text-[13px] leading-[19px] text-ash [text-wrap:balance]">{t("lead")}</p>
        <div className="mb-3 flex h-8 flex-none items-center justify-between border-b border-l1">
          <Label className="m-0">{t("recordings")}</Label>
          <LinkButton
            onClick={() =>
              void call<string | null>("library_import")
                .then((id) => {
                  if (!id) return;
                  reload();
                  void call("editor_open", { id });
                })
                .catch((e) => setError(String(e)))
            }
          >
            {t("importVideo")}
          </LinkButton>
        </div>
        {items.length ? (
          <div className="grid min-h-0 grid-cols-3 content-start gap-4 overflow-y-auto pr-1 pb-2 [scrollbar-gutter:stable]">
            {items.map((it) => (
              <Card key={it.id} item={it} reload={reload} setError={setError} />
            ))}
          </div>
        ) : (
          <div className="grid flex-1 place-items-center border border-dashed border-l1">
            <p className="m-0 max-w-[340px] text-center text-[13px] leading-[19px] text-ash">{t("recEmpty")}</p>
          </div>
        )}
      </section>
    </main>
  );
}

function Card({ item, reload, setError }: { item: Item; reload: () => void; setError: (s: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [naming, setNaming] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const open = (): void => void call("editor_open", { id: item.id }).catch((e) => setError(String(e)));
  const rename = (name: string): void => {
    setNaming(false);
    if (name.trim() && name.trim() !== item.name) void call("library_rename", { id: item.id, name }).then(reload, (e) => setError(String(e)));
  };
  useEffect(() => {
    if (naming) input.current?.select();
  }, [naming]);
  const thumb = item.thumb ? fileUrl(item.id, "thumb.png") : "";
  return (
    <div className="group relative flex flex-col border border-l1 bg-ink0/70 transition-colors hover:border-l2">
      <button type="button" onClick={open} title={t("recOpen")} className="relative block aspect-video w-full overflow-hidden bg-ink2">
        {thumb ? <img src={thumb} alt="" className="h-full w-full object-contain" draggable={false} /> : <span className="grid h-full place-items-center text-l2"><Icon name={item.source === "window" ? "window" : item.source === "screen" ? "screen" : "area"} scale={2} /></span>}
        <span className="absolute right-1.5 bottom-1.5 bg-ink0/85 px-1.5 py-0.5 font-mono text-[11px] text-paper">{duration(item.duration_ms / 1000)}</span>
      </button>
      <div className="flex min-h-[54px] flex-col gap-1 px-3 py-2.5">
        {naming ? (
          <input
            ref={input}
            defaultValue={item.name}
            maxLength={120}
            onBlur={(e) => rename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") rename(e.currentTarget.value);
              if (e.key === "Escape") setNaming(false);
              e.stopPropagation();
            }}
            className="h-6 border border-l2 bg-ink0 px-1.5 text-[13px] text-paper outline-none focus:border-ash"
          />
        ) : (
          <b className="truncate text-[13px] font-medium" title={item.name}>
            {item.name}
          </b>
        )}
        <span className="flex gap-2 text-[11px] text-ash">
          <span>{when(item.created)}</span>
          <span className="font-mono">
            {item.w}×{item.h}
          </span>
          <span>{size(item.bytes)}</span>
          {item.edited ? <span className="text-tray">{t("edited")}</span> : null}
        </span>
      </div>
      {asking ? (
        <div className="absolute inset-0 flex flex-col justify-end gap-2.5 bg-ink0/95 p-3">
          <p className="m-0 text-[12px] leading-[17px] text-paper">{t("recDeleteAsk")}</p>
          <div className="flex items-center gap-4">
            <button type="button" className="h-7 bg-paper px-3 text-[12px] font-medium text-ink0" onClick={() => void call("library_delete", { id: item.id }).then(reload, (e) => setError(String(e)))}>
              {t("recDeleteYes")}
            </button>
            <LinkButton onClick={() => setAsking(false)}>{t("cancel")}</LinkButton>
          </div>
        </div>
      ) : (
        <div className="absolute top-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <CardButton icon="folder" title={t("recShow")} onClick={() => void call("library_reveal", { id: item.id }).catch((e) => setError(String(e)))} />
          <CardButton icon="edit" title={t("recRename")} onClick={() => setNaming(true)} />
          <CardButton icon="trash" title={t("recDelete")} onClick={() => setAsking(true)} />
        </div>
      )}
    </div>
  );
}

function CardButton({ icon, title, onClick }: { icon: string; title: string; onClick: () => void }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="grid h-7 w-7 place-items-center bg-ink0/90 text-ash transition-colors hover:text-paper">
      <Icon name={icon} />
    </button>
  );
}
