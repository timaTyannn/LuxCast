/**
 * Tests of the pages' shared logic and components (`bun test`; `bun test --coverage` for coverage).
 * No browser: React components are rendered to markup on the server side.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { baseName, dirName, duration, extOf, getLang, midEllipsis, missing, plural, recordingsN, secs, setLang, size, t, when } from "./i18n.ts";
import { chip, keyName, record, type KeyLike } from "./keys.ts";
import { ICONS, iconBox, svg } from "./icons.ts";
import { Icon, Kc, KeyButton, Logo } from "./ui.tsx";
import { tabKey } from "../main/App.tsx";
import { avcCodec } from "../editor/exporter.ts";

const press = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe("the words", () => {
  test("every key has both languages and no middle dot", () => {
    expect(missing()).toEqual([]);
  });
  test("the program never speaks of itself as «I» (only Lux does)", () => {
    const src = readFileSync(new URL("./i18n.ts", import.meta.url), "utf-8");
    const strings = src.match(/"[^"\n]*"/g) ?? [];
    const russian = /(?<![а-яё])(?:я|пишу|сохраняю|записываю|покажу|добавлю|смотрю)(?![а-яё])/i;
    const english = /\bI\b|\bI'll\b|\bmy\b/;
    expect(strings.filter((x) => russian.test(x) || english.test(x))).toEqual([]);
  });
  test("the language switches and fills the gaps", () => {
    setLang("ru");
    expect(getLang()).toBe("ru");
    expect(t("exLeft", "0:12")).toBe("осталось 0:12");
    expect(recordingsN(3)).toBe("3 записи");
    setLang("en");
    expect(t("exLeft", "0:12")).toBe("0:12 left");
    expect(recordingsN(1)).toBe("1 recording");
    setLang("de");
    expect(getLang()).toBe("en");
  });
  test("Russian plurals and numbers", () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => plural(n, "запись", "записи", "записей"))).toEqual(["запись", "записи", "записей", "записей", "записей", "запись", "записи", "записей", "записей"]);
    setLang("ru");
    expect([size(512), size(2_500_000), size(3 * 1024 ** 3)]).toEqual(["512 Б", "2,4 МБ", "3,0 ГБ"]);
    expect([duration(5), duration(65), duration(3723)]).toEqual(["0:05", "1:05", "1:02:03"]);
    expect(secs(3)).toBe("3 с");
    setLang("en");
    expect(size(2_500_000)).toBe("2.4 MB");
  });
  test("names and paths", () => {
    expect(baseName("C:\\a\\b\\c.mp4")).toBe("c.mp4");
    expect(dirName("C:\\a\\b\\c.mp4")).toBe("C:\\a\\b");
    expect(extOf("x.Mp4")).toBe("MP4");
    expect(midEllipsis("a".repeat(40), 20).length).toBe(20);
    const day = new Date(2026, 10, 29, 14, 5).getTime();
    expect(when(day, day + 1000)).toBe("14:05");
    expect(when(day, day + 3 * 86_400_000)).toBe("29.11");
  });
});

describe("the keys", () => {
  test("a press becomes the shortcut's label", () => {
    expect(record(press("KeyR", { ctrlKey: true, altKey: true }))).toEqual({ kind: "ok", label: "Ctrl+Alt+R" });
    expect(record(press("ControlLeft", { ctrlKey: true }))).toEqual({ kind: "wait" });
    expect(record(press("KeyR"))).toEqual({ kind: "needs-modifier" });
    expect(record(press("F9"))).toEqual({ kind: "ok", label: "F9" });
    expect(record(press("IntlRo", { ctrlKey: true }))).toEqual({ kind: "unknown" });
    expect(keyName("Numpad3")).toBe("Num3");
    expect(chip("Ctrl+Super+PrintScreen")).toBe("CTRL+WIN+PRTSC");
  });
  test("Q and E step through the tabs, not in fields or with modifiers", () => {
    expect(tabKey(press("KeyE"), false, "record")).toBe("settings");
    expect(tabKey(press("KeyQ"), false, "settings")).toBe("record");
    expect(tabKey(press("KeyQ"), false, "record")).toBe("record");
    expect(tabKey(press("KeyE"), true, "record")).toBeNull();
    expect(tabKey(press("KeyE", { ctrlKey: true }), false, "record")).toBeNull();
  });
});

describe("the pieces", () => {
  test("icons draw inside their box", () => {
    for (const [name, i] of Object.entries(ICONS)) {
      const b = iconBox(name)!;
      expect(b.w).toBeGreaterThan(i.w);
      expect(svg(name)).toContain("<svg");
    }
    expect(iconBox("nope")).toBeNull();
    expect(svg("nope")).toBe("");
    expect(renderToStaticMarkup(<Icon name="rec" />)).toContain("fill=\"currentColor\"");
  });
  test("keys and the mark", () => {
    expect(renderToStaticMarkup(<Kc label="ENTER" />)).toBe('<kbd class="kc" aria-label="ENTER">ENTER</kbd>');
    expect(renderToStaticMarkup(<Kc label="↑" />)).toContain('aria-label="up"');
    expect(renderToStaticMarkup(<KeyButton keys={["1", "2"]} label="Область" />)).toContain("Область");
    expect(renderToStaticMarkup(<Logo />)).toContain("#e09d69");
  });
  test("H.264 levels follow the size and the rate", () => {
    expect(avcCodec(1920, 1080, 60)[0]).toBe("avc1.64002a");
    expect(avcCodec(3840, 2160, 30)[0]).toBe("avc1.640033");
    expect(avcCodec(3840, 2160, 60)[0]).toBe("avc1.640034");
    expect(avcCodec(1920, 1080, 120)[0]).toBe("avc1.640033");
    expect(avcCodec(3840, 2160, 120)[0]).toBe("avc1.64003c");
    expect(avcCodec(7680, 4320, 60)[0]).toBe("avc1.64003d");
    expect(avcCodec(16384, 16384, 120)).toEqual(["avc1.64003e"]);
  });
});
