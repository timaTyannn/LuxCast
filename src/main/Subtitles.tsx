/**
 * «Subtitles» on the settings tab: how the editor turns speech into lines. Locally (whisper.cpp,
 * downloaded here on the user's click: the program and a model) or through a service with the user's
 * own key (OpenAI, Groq, or any with OpenAI's speech-to-text address: a server of one's own too).
 * Keys go to Windows' Credential Manager (stt.rs, secret.rs), never into settings.json.
 */
import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { size as fmtSize, t } from "../common/i18n.ts";
import { call, tauri, type Settings } from "./api.ts";
import { Check, Label, LinkButton } from "./parts.tsx";

export interface SttStatus {
  mode: string;
  model: string;
  lang: string;
  base_url: string;
  api_model: string;
  local_bin: boolean;
  local_models: string[];
  models: Array<[string, number]>;
  keys: Record<string, boolean>;
  busy: boolean;
}

type Mode = "local" | "openai" | "groq" | "custom";
const MODES: Array<[Mode, "sttLocal" | "sttOpenai" | "sttGroq" | "sttCustom", "sttLocalLine" | "sttOpenaiLine" | "sttGroqLine" | "sttCustomLine"]> = [
  ["local", "sttLocal", "sttLocalLine"],
  ["openai", "sttOpenai", "sttOpenaiLine"],
  ["groq", "sttGroq", "sttGroqLine"],
  ["custom", "sttCustom", "sttCustomLine"],
];

const seg = (on: boolean, i: number): string => `h-[28px] px-3 text-[12px] whitespace-nowrap ${i ? "border-l border-l2" : ""} ${on ? "bg-paper text-ink0" : "text-ash hover:text-paper"}`;
const field = "h-8 w-full max-w-[420px] border border-l2 bg-ink0 px-2.5 text-[12px] text-paper outline-none focus:border-ash";

export function Subtitles(props: { s: Settings; change: (patch: Record<string, unknown>) => Promise<void>; setError: (s: string) => void }) {
  const { s, change, setError } = props;
  const [st, setSt] = useState<SttStatus | null>(null);
  const [key, setKey] = useState("");
  const [prog, setProg] = useState<{ stage: string; got: number; total: number | null } | null>(null);
  const refresh = useCallback(() => void call<SttStatus>("stt_status").then((x) => x && setSt(x)), []);

  useEffect(() => {
    refresh();
    if (!tauri) return;
    const off = listen<{ stage: string; got: number; total: number | null }>("luxcast://stt", (e) => setProg(e.payload));
    return () => void off.then((f) => f());
  }, [refresh]);
  // the settings changed (the mode, the model): what is there may differ
  useEffect(refresh, [s.stt_mode, s.stt_model, refresh]);

  if (!st) return null;
  const mode = s.stt_mode as Mode;
  const size = st.models.find(([m]) => m === s.stt_model)?.[1] ?? 0;
  const localReady = st.local_bin && st.local_models.includes(s.stt_model);
  const saveKey = (k: string): void => {
    void call<SttStatus>("stt_key", { provider: mode, key: k })
      .then((x) => {
        if (x) setSt(x);
        setKey("");
      })
      .catch((e) => setError(String(e)));
  };
  const install = (): void => {
    setProg({ stage: "bin", got: 0, total: null });
    void call<SttStatus>("stt_install")
      .then((x) => x && setSt(x))
      .catch((e) => setError(String(e)))
      .finally(() => setProg(null));
  };
  const pct = prog && prog.total ? Math.round((prog.got / prog.total) * 100) : null;

  return (
    <div className="mt-6">
      <Label className="border-b border-l1 pb-2.5">{t("sttTitle")}</Label>
      <p className="mt-0 mb-3 max-w-[560px] text-[12px] leading-[17px] text-ash">{t("sttLead")}</p>
      {MODES.map(([m, name, line]) => (
        <div key={m} className="mb-1">
          <Check round checked={mode === m} label={t(name)} onChange={() => void change({ stt_mode: m })} />
          <p className="mt-0 mb-0 pl-6 text-[11px] leading-[16px] text-ash">{t(line)}</p>
        </div>
      ))}

      <div className="mt-3 max-w-[560px] border border-l1 bg-ink0/85 px-4 py-3.5">
        {mode === "local" ? (
          <>
            <div className="flex items-center gap-3">
              <span className="w-[120px] text-[12px] text-ash">{t("sttModel")}</span>
              <div className="flex border border-l2">
                {st.models.map(([m, b], i) => (
                  <button key={m} type="button" onClick={() => void change({ stt_model: m })} className={seg(s.stt_model === m, i)}>
                    {m === "base" ? t("sttBase") : t("sttSmall")} <span className="opacity-70">{fmtSize(b)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 flex items-center gap-4">
              {localReady ? (
                <span className="text-[12px] text-paper">{t("sttReady")}</span>
              ) : prog ? (
                <span className="text-[12px] text-paper">
                  {prog.stage === "bin" ? t("sttGettingBin") : t("sttGettingModel")}
                  {pct !== null ? ` ${pct}%` : "…"}
                </span>
              ) : (
                <button type="button" onClick={install} className="h-8 bg-paper px-3 text-[12px] font-medium text-ink0 hover:bg-[#f7f4ef]">
                  {t("sttDownload", fmtSize(size + (st.local_bin ? 0 : 9_200_000)))}
                </button>
              )}
              {!localReady && !prog ? <span className="text-[11px] text-ash">{t("sttDownloadLine")}</span> : null}
            </div>
            {prog && pct !== null ? (
              <div className="relative mt-2 h-[3px] max-w-[420px] bg-l1">
                <i className="absolute top-0 bottom-0 left-0 bg-paper" style={{ width: `${pct}%` }} />
              </div>
            ) : null}
          </>
        ) : (
          <>
            {mode === "custom" ? (
              <>
                <div className="mb-2 flex items-center gap-3">
                  <span className="w-[120px] flex-none text-[12px] text-ash">{t("sttAddress")}</span>
                  <input className={field} defaultValue={s.stt_base_url} placeholder="https://…/v1" onBlur={(e) => void change({ stt_base_url: e.target.value })} />
                </div>
                <div className="mb-2 flex items-center gap-3">
                  <span className="w-[120px] flex-none text-[12px] text-ash">{t("sttApiModel")}</span>
                  <input className={field} defaultValue={s.stt_api_model} placeholder="whisper-1" onBlur={(e) => void change({ stt_api_model: e.target.value })} />
                </div>
              </>
            ) : null}
            <div className="flex items-center gap-3">
              <span className="w-[120px] flex-none text-[12px] text-ash">{t("sttKey")}</span>
              <input
                type="password"
                autoComplete="off"
                className={field}
                value={key}
                placeholder={st.keys[mode] ? t("sttKeyKept") : mode === "custom" ? t("sttKeyOptional") : "sk-…"}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter" && key.trim()) saveKey(key);
                }}
              />
              <button type="button" disabled={!key.trim()} onClick={() => saveKey(key)} className="h-8 flex-none bg-paper px-3 text-[12px] font-medium text-ink0 disabled:opacity-40">
                {t("sttSaveKey")}
              </button>
            </div>
            <div className="mt-2 flex items-center gap-4 pl-[132px]">
              <span className={`text-[11px] ${st.keys[mode] ? "text-paper" : "text-ash"}`}>{st.keys[mode] ? t("sttKeySaved") : t("sttKeyNone")}</span>
              {st.keys[mode] ? <LinkButton onClick={() => saveKey("")}>{t("sttKeyRemove")}</LinkButton> : null}
            </div>
            <p className="mt-2 mb-0 text-[11px] leading-[16px] text-ash">{t("sttSent")}</p>
          </>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3">
        <span className="text-[12px] text-ash">{t("sttLang")}</span>
        <div className="flex border border-l2">
          {[
            ["auto", t("sttLangAuto")],
            ["ru", "Русский"],
            ["en", "English"],
          ].map(([v, text], i) => (
            <button key={v} type="button" onClick={() => void change({ stt_lang: v })} className={seg(s.stt_lang === v, i)}>
              {text}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
