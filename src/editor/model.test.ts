/** The editor's model (`bun test`). */
import { describe, expect, test } from "bun:test";
import { bounce, camera, clampCam, cutAt, DEFAULT_LOOK, frameRect, idleFade, keptRanges, lookOf, normalizeCuts, outDuration, outSize, panEase, pathAt, planZooms, projectOf, rampOf, shapeAt, smoothPath, spring, styleOf, toRecording, toVideo, type CursorLog, type Meta, type Zoom } from "./model.ts";

const meta: Meta = { id: "1", name: "Запись", created: 0, source: "area", w: 1920, h: 1080, fps: 60, duration_ms: 60_000, system_audio: true, mic: false };
const log = (clicks: CursorLog["clicks"], moves: CursorLog["moves"] = []): CursorLog => ({ version: 1, w: 1920, h: 1080, moves, clicks, shapes: [[0, 0], [5000, -1], [6000, 1]], kinds: [] });

describe("cuts", () => {
  test("are sorted, joined and kept inside", () => {
    const c = normalizeCuts([{ id: 2, t0: 30, t1: 20 }, { id: 1, t0: 5, t1: 10 }, { id: 3, t0: 9, t1: 12 }, { id: 4, t0: 58, t1: 99 }, { id: 5, t0: 1, t1: 1.01 }], 60);
    expect(c.map((x) => [x.t0, x.t1])).toEqual([[5, 12], [20, 30], [58, 60]]);
  });
  test("map video time and recording time both ways", () => {
    const cuts = [{ id: 1, t0: 0, t1: 2 }, { id: 2, t0: 10, t1: 15 }];
    expect(keptRanges(cuts, 20)).toEqual([[2, 10], [15, 20]]);
    expect(outDuration(cuts, 20)).toBe(13);
    expect(toRecording(0, cuts, 20)).toBe(2);
    expect(toRecording(8, cuts, 20)).toBe(10);
    expect(toRecording(9, cuts, 20)).toBe(16);
    expect(toRecording(99, cuts, 20)).toBe(20);
    expect(toVideo(16, cuts, 20)).toBe(9);
    expect(toVideo(12, cuts, 20)).toBe(8, "inside a cut: where it ends");
    expect(cutAt(12, cuts)?.id).toBe(2);
    expect(cutAt(15, cuts)).toBeNull();
  });
});

describe("auto-zoom", () => {
  test("clicks close in time and space make one zoom", () => {
    const z = planZooms(log([[10_000, 500, 400, 0, 80], [11_000, 600, 450, 0, 90], [12_500, 560, 420, 0, 70]]), 1920, 1080, 60, 1.5);
    expect(z.length).toBe(1);
    expect(z[0].t0).toBe(9.5);
    expect(z[0].t1).toBe(14);
    expect([z[0].cx, z[0].cy]).toEqual([550, 425]);
    expect(z[0].auto).toBe(true);
  });
  test("far apart in space: two zooms, or the busier one when they are close in time", () => {
    const far = planZooms(log([[10_000, 100, 100, 0, 80], [11_000, 1800, 1000, 0, 80]]), 1920, 1080, 60, 2.2);
    expect(far.length).toBe(1);
    const apart = planZooms(log([[10_000, 100, 100, 0, 80], [20_000, 1800, 1000, 0, 80]]), 1920, 1080, 60, 2.2);
    expect(apart.length).toBe(2);
  });
  test("right clicks, drags, the first moments and the stop click are left out", () => {
    const z = planZooms(log([[200, 500, 500, 0, 80], [8000, 500, 500, 1, 80], [9000, 500, 500, 0, 900], [59_500, 500, 500, 0, 80]]), 1920, 1080, 60, 1.5);
    expect(z).toEqual([]);
  });
  test("a click right after the start waits for 2.5 s; short zooms last 1.8 s", () => {
    const z = planZooms(log([[1000, 500, 500, 0, 80]]), 1920, 1080, 60, 1.5);
    expect(z[0].t0).toBe(2.5);
    expect(z[0].t1).toBeGreaterThanOrEqual(4.3);
  });
  test("clicks inside a cut make no zoom", () => {
    expect(planZooms(log([[10_000, 500, 500, 0, 80]]), 1920, 1080, 60, 1.5, [{ id: 1, t0: 9, t1: 11 }])).toEqual([]);
  });
});

describe("the camera", () => {
  const k: Zoom = { id: 1, t0: 10, t1: 14, z: 2, cx: 400, cy: 300, follow: false, auto: true };
  test("springs in, holds, springs out", () => {
    expect(spring(0)).toBe(0);
    expect(spring(1)).toBe(1);
    expect(spring(0.5)).toBeGreaterThan(0.8);
    expect(rampOf(1)).toBeCloseTo(0.6);
    const none = (): null => null;
    expect(camera(5, [k], 1920, 1080, none)).toEqual({ z: 1, cx: 960, cy: 540 });
    const mid = camera(10.2, [k], 1920, 1080, none);
    expect(mid.z).toBeGreaterThan(1);
    expect(mid.z).toBeLessThan(2);
    expect(camera(12, [k], 1920, 1080, none)).toEqual({ z: 2, cx: 480, cy: 300 }, "kept inside: half the view is 480 wide");
    expect(camera(14 + rampOf(2) + 0.01, [k], 1920, 1080, none).z).toBe(1);
  });
  test("pans between zooms that follow each other", () => {
    const next: Zoom = { ...k, id: 2, t0: 14.5, t1: 18, cx: 1500, cy: 800 };
    const c = camera(14.25, [k, next], 1920, 1080, () => null);
    expect(c.z).toBe(2);
    expect(c.cx).toBeGreaterThan(480);
    expect(c.cx).toBeLessThan(1440);
    expect(camera(15, [k, next], 1920, 1080, () => null)).toEqual({ z: 2, cx: 1440, cy: 800 });
    expect(panEase(0)).toBe(0);
    expect(panEase(1)).toBe(1);
    expect(panEase(0.5)).toBeGreaterThan(0.7);
  });
  test("follows the cursor", () => {
    const f: Zoom = { ...k, follow: true };
    expect(camera(12, [f], 1920, 1080, () => [1000, 500])).toEqual({ z: 2, cx: 1000, cy: 500 });
    expect(clampCam({ z: 4, cx: 0, cy: 2000 }, 1920, 1080)).toEqual({ z: 4, cx: 240, cy: 945 });
  });
});

describe("the cursor", () => {
  test("its path is smoothed and found by time", () => {
    const moves: CursorLog["moves"] = [[0, 0, 0], [100, 100, 0], [1000, 100, 0]];
    expect(smoothPath(moves, 0)).toEqual(moves);
    const p = smoothPath(moves, 0.6);
    const at = pathAt(p, 150)!;
    expect(at[0]).toBeGreaterThan(0);
    expect(at[0]).toBeLessThan(100);
    expect(pathAt(p, 1500)![0]).toBeCloseTo(100, 0);
    expect(pathAt([], 0)).toBeNull();
  });
  test("shape, hiding, bounce", () => {
    const l = log([]);
    expect([shapeAt(l, 100), shapeAt(l, 5500), shapeAt(l, 7000)]).toEqual([0, -1, 1]);
    expect(idleFade([[0, 1, 1]], 1000)).toBe(1);
    expect(idleFade([[0, 1, 1]], 1650)).toBeCloseTo(0.5);
    expect(idleFade([[0, 1, 1]], 3000)).toBe(0);
    expect(bounce(0)).toBe(1);
    expect(bounce(0.38 * 260)).toBeCloseTo(0.76);
    expect(bounce(0.7 * 260)).toBeCloseTo(1.16);
    expect(bounce(300)).toBe(1);
  });
});

describe("the project", () => {
  test("looks fall back and keep their style", () => {
    expect(lookOf(null)).toEqual(DEFAULT_LOOK);
    const l = lookOf({ bg: "image:bg-1.png", padding: 5, aspect: "21:9", cursorShow: "yes" });
    expect([l.bg, l.padding, l.aspect, l.cursorShow]).toEqual(["image:bg-1.png", 0.2, "auto", true]);
    expect(lookOf({ bg: "image:../x" }).bg).toBe(DEFAULT_LOOK.bg);
    expect(Object.keys(styleOf(DEFAULT_LOOK)).length).toBe(12);
  });
  test("a saved project is read back inside the recording", () => {
    const p = projectOf({ name: " Демо ", zooms: [{ id: 1, t0: 1, t1: 99, z: 9, cx: 5000, cy: 10, follow: 1 }, { t0: 5, t1: 5.1 }], cuts: [{ id: 1, t0: 0, t1: 2 }], volume: { system: 3 } }, meta, { radius: 20 });
    expect(p.name).toBe("Демо");
    expect(p.zooms).toEqual([{ id: 1, t0: 1, t1: 60, z: 3, cx: 1920, cy: 10, follow: true, auto: false }]);
    expect(p.cuts.length).toBe(1);
    expect(p.volume).toEqual({ system: 2, mic: 1 });
    expect(p.look.radius).toBe(20, "a project without its look takes the last style");
    const fresh = projectOf(null, meta, { radius: 20 });
    expect([fresh.name, fresh.look.radius, fresh.autoDone]).toEqual(["Запись", 20, false]);
  });
  test("sizes and the frame", () => {
    expect(outSize("auto", 1080, { w: 1920, h: 1080 })).toEqual([1920, 1080]);
    expect(outSize("1:1", 1080, meta)).toEqual([1080, 1080]);
    expect(outSize("9:16", 1920, meta)).toEqual([1080, 1920]);
    expect(outSize("auto", 720, { w: 1001, h: 500 })).toEqual([1440, 720]);
    const f = frameRect(1920, 1080, { ...DEFAULT_LOOK, padding: 0.1 }, meta);
    expect([Math.round(f.x), Math.round(f.y), Math.round(f.w), Math.round(f.h)]).toEqual([192, 108, 1536, 864]);
  });
});
