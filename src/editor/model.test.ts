/** The editor's model (`bun test`). */
import { describe, expect, test } from "bun:test";
import { apply3, areaOf, cardOf, filterMatrix, findPauses, IDENTITY_MATRIX, plainProject, layoutSub, subWords, musicGain, musicOf, spotAt, spotsOf, tiltAngles, transAt, keyAt, keyCaps, srtOf, bounce, invert3, squareToQuad, tiltQuad, camera, clampCam, cropOf, cutAt, noteAlpha, noteOf, normalizeSpeeds, pieces, rateAt, speedOf, DEFAULT_LOOK, followCentres, frameRect, idleFade, keptRanges, lookOf, mix, normalizeCuts, outDuration, outSize, panEase, pathAt, planZooms, projectOf, rampOf, shapeAt, smoothPath, spring, styleOf, toRecording, toVideo, zoomEase, type CursorLog, type Meta, type Zoom } from "./model.ts";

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
    expect(toVideo(12, cuts, 20)).toBe(8);
    expect(cutAt(12, cuts)?.id).toBe(2);
    expect(cutAt(15, cuts)).toBeNull();
  });
});

describe("auto-zoom", () => {
  test("clicks close in time and space make one zoom", () => {
    const z = planZooms(log([[10_000, 500, 400, 0, 80], [11_000, 600, 450, 0, 90], [12_500, 560, 420, 0, 70]]), 1920, 1080, 60, 1.5);
    expect(z.length).toBe(1);
    // in before the first click: 85 % of the way at it
    expect(z[0].t0).toBeCloseTo(10 - 0.85 * rampOf(1.5), 3);
    expect(z[0].t1).toBe(14);
    expect([z[0].cx, z[0].cy]).toEqual([550, 425]);
    expect(z[0].auto).toBe(true);
    expect(z[0].follow).toBe(true);
  });
  test("far apart in space: the busier one when close in time, two zooms when apart", () => {
    const far = planZooms(log([[10_000, 100, 100, 0, 80], [11_000, 1800, 1000, 0, 80]]), 1920, 1080, 60, 2.2);
    expect(far.length).toBe(1);
    const apart = planZooms(log([[10_000, 100, 100, 0, 80], [20_000, 1800, 1000, 0, 80]]), 1920, 1080, 60, 2.2);
    expect(apart.length).toBe(2);
    // near in space and 2 s apart: one zoom that pans, not out and in
    const near = planZooms(log([[10_000, 500, 400, 0, 80], [14_000, 700, 500, 0, 80]]), 1920, 1080, 60, 1.5);
    expect(near.length).toBe(1);
  });
  test("right clicks, drags, the first moments and the stop click are left out", () => {
    const z = planZooms(log([[200, 500, 500, 0, 80], [8000, 500, 500, 1, 80], [9000, 500, 500, 0, 900], [59_500, 500, 500, 0, 80]]), 1920, 1080, 60, 1.5);
    expect(z).toEqual([]);
  });
  test("a click soon after the start: the view is in by then; a zoom lasts at least 1.8 s", () => {
    const z = planZooms(log([[1000, 500, 500, 0, 80]]), 1920, 1080, 60, 1.5);
    expect(z[0].t0).toBeLessThan(0.1);
    expect(z[0].t1 - z[0].t0).toBeGreaterThanOrEqual(1.8);
    expect(camera(1, z, 1920, 1080, []).z).toBeGreaterThan(1.4);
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
    expect(rampOf(1)).toBeCloseTo(0.9);
    expect([zoomEase(0), zoomEase(1)]).toEqual([0, 1]);
    expect(zoomEase(0.1)).toBeLessThan(0.1);
    expect(zoomEase(0.5)).toBeGreaterThan(0.5);
    const none: Array<[number, number, number]> = [];
    expect(camera(5, [k], 1920, 1080, none)).toEqual({ z: 1, cx: 960, cy: 540 });
    const mid = camera(10.2, [k], 1920, 1080, none);
    expect(mid.z).toBeGreaterThan(1);
    expect(mid.z).toBeLessThan(2);
    expect(camera(12, [k], 1920, 1080, none)).toEqual({ z: 2, cx: 480, cy: 300 });
    expect(camera(14 + rampOf(2) + 0.01, [k], 1920, 1080, none).z).toBe(1);
  });
  test("pans between zooms that follow each other", () => {
    const next: Zoom = { ...k, id: 2, t0: 14.5, t1: 18, cx: 1500, cy: 800 };
    const c = camera(14.25, [k, next], 1920, 1080, []);
    expect(c.z).toBe(2);
    expect(c.cx).toBeGreaterThan(480);
    expect(c.cx).toBeLessThan(1440);
    expect(camera(15, [k, next], 1920, 1080, [])).toEqual({ z: 2, cx: 1440, cy: 800 });
    expect(panEase(0)).toBe(0);
    expect(panEase(1)).toBe(1);
    expect(panEase(0.5)).toBeGreaterThan(0.7);
  });
  test("zooms into a point: it stays still on the screen", () => {
    const a = { z: 1, cx: 960, cy: 540 };
    const b = { z: 2, cx: 500, cy: 300 };
    // the shared point (the one at the same screen place in both views)
    const fx = (b.cx * b.z - a.cx * a.z) / (b.z - a.z);
    for (const x of [0.25, 0.5, 0.75]) {
      const m = mix(a, b, x);
      const screen = (fx - m.cx) * m.z;
      expect(screen).toBeCloseTo((fx - a.cx) * a.z, 6);
    }
  });
  test("follows the cursor: still inside the middle of the view, gliding after it when it leaves", () => {
    const f: Zoom = { ...k, cx: 600, cy: 400, follow: true };
    // the cursor stays near the centre, then runs right
    const path: Array<[number, number, number]> = [];
    for (let ms = 9000; ms <= 20_000; ms += 10) path.push([ms, ms < 12_000 ? 620 : 1600, 410]);
    const still = camera(11.5, [f], 1920, 1080, path);
    expect(Math.round(still.cx)).toBe(600);
    const later = camera(13.9, [f], 1920, 1080, path);
    expect(later.cx).toBeGreaterThan(1000);
    const view = 1920 / (2 * f.z);
    expect(1600 - later.cx).toBeLessThanOrEqual(view);
    expect(followCentres(f, 1920, 1080, path)).toBe(followCentres(f, 1920, 1080, path));
    expect(clampCam({ z: 4, cx: 0, cy: 2000 }, 1920, 1080)).toEqual({ z: 4, cx: 240, cy: 945 });
  });
});

describe("the cursor", () => {
  test("its path is smoothed and found by time", () => {
    const moves: CursorLog["moves"] = [[0, 0, 0], [100, 100, 0], [1000, 100, 0]];
    expect(smoothPath(moves, 0)).toEqual(moves);
    const p = smoothPath(moves, 0.6);
    // no lag: halfway through a move the smoothed cursor is as far as the real one
    const fast: Array<[number, number, number]> = [];
    for (let ms = 0; ms <= 2000; ms += 10) fast.push([ms, ms < 500 ? 0 : ms < 1000 ? (ms - 500) * 2 : 1000, 0]);
    const q = smoothPath(fast, 0.6);
    expect(Math.abs(pathAt(q, 750)![0] - 500)).toBeLessThan(30);
    // and on a click it is exactly where the click is
    const clicked = smoothPath(fast, 1, [[700, 400, 0, 0, 80]]);
    expect(Math.abs(pathAt(clicked, 700)![0] - 400)).toBeLessThan(2);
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
    expect(Object.keys(styleOf(DEFAULT_LOOK)).length).toBe(30);
  });
  test("a saved project is read back inside the recording", () => {
    const p = projectOf({ name: " Демо ", zooms: [{ id: 1, t0: 1, t1: 99, z: 9, cx: 5000, cy: 10, follow: 1 }, { t0: 5, t1: 5.1 }], cuts: [{ id: 1, t0: 0, t1: 2 }], volume: { system: 3 } }, meta, { radius: 20 });
    expect(p.name).toBe("Демо");
    expect(p.zooms).toEqual([{ id: 1, t0: 1, t1: 60, z: 3, cx: 1920, cy: 10, follow: true, auto: false }]);
    const old = projectOf({ zooms: [{ id: 2, t0: 1, t1: 3, z: 1.5, cx: 10, cy: 10, follow: false, auto: true }] }, meta, null);
    expect(old.zooms[0].follow).toBe(true);
    expect(p.cuts.length).toBe(1);
    expect(p.volume).toEqual({ system: 2, mic: 1, voice: 1 });
    expect(projectOf({ voices: [{ id: 1, t0: 2, t1: 5, file: "voice-1.wav" }, { t0: 1, t1: 2, file: "../x.wav" }] }, meta, null).voices).toEqual([{ id: 1, t0: 2, t1: 5, file: "voice-1.wav" }]);
    expect(p.look.radius).toBe(20);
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

describe("the crop", () => {
  test("is kept inside, at least 64 px, even; all of it is no crop", () => {
    expect(cropOf({ x: 100.4, y: 50, w: 801, h: 451 }, meta)).toEqual({ x: 100, y: 50, w: 800, h: 450 });
    expect(cropOf({ x: 1900, y: -5, w: 10, h: 2000 }, meta)).toEqual({ x: 1856, y: 0, w: 64, h: 1080 });
    expect(cropOf({ x: 0, y: 0, w: 1920, h: 1080 }, meta)).toBeNull();
    expect(cropOf({ x: "a" }, meta)).toBeNull();
    expect(areaOf(meta, null)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(projectOf({ crop: { x: 10, y: 10, w: 640, h: 360 } }, meta, null).crop).toEqual({ x: 10, y: 10, w: 640, h: 360 });
  });
  test("the camera stays inside it, wide on it outside the zooms", () => {
    const a = { x: 400, y: 200, w: 800, h: 450 };
    expect(camera(1, [], a.w, a.h, [], a.x, a.y)).toEqual({ z: 1, cx: 800, cy: 425 });
    const k: Zoom = { id: 1, t0: 0, t1: 10, z: 2, cx: 0, cy: 0, follow: false, auto: false };
    // a zoom looking outside: held at the crop's corner
    expect(camera(5, [k], a.w, a.h, [], a.x, a.y)).toEqual({ z: 2, cx: 600, cy: 312.5 });
    expect(clampCam({ z: 2, cx: 5000, cy: 5000 }, a.w, a.h, a.x, a.y)).toEqual({ z: 2, cx: 1000, cy: 537.5 });
  });
  test("auto-zoom hears only the clicks inside it", () => {
    const l = log([[10_000, 100, 100, 0, 80], [30_000, 800, 400, 0, 80]]);
    const z = planZooms(l, 800, 450, 60, 1.5, [], 400, 200);
    expect(z.length).toBe(1);
    expect(z[0].cx).toBe(800);
  });
});

describe("speed", () => {
  test("pieces: kept ranges split where the speed changes", () => {
    const speeds = [{ id: 1, t0: 10, t1: 20, rate: 2 }];
    expect(pieces([{ id: 1, t0: 15, t1: 16 }], 60, speeds)).toEqual([[0, 10, 1], [10, 15, 2], [16, 20, 2], [20, 60, 1]]);
    expect(outDuration([], 60, speeds)).toBe(55);
    // video ↔ recording through a 2× piece
    expect(toRecording(12, [], 60, speeds)).toBe(14);
    expect(toVideo(14, [], 60, speeds)).toBe(12);
    expect(toVideo(30, [], 60, speeds)).toBe(25);
    expect(rateAt(15, speeds)).toBe(2);
    expect(rateAt(25, speeds)).toBe(1);
  });
  test("speeds are kept apart, inside, at speeds LuxCast offers", () => {
    const s = normalizeSpeeds([{ id: 1, t0: 5, t1: 15, rate: 2.2 }, { id: 2, t0: 10, t1: 20, rate: 0.3 }, { id: 3, t0: 50, t1: 99, rate: 4 }, { id: 4, t0: 1, t1: 1.05, rate: 2 }], 60);
    expect(s).toEqual([{ id: 1, t0: 5, t1: 15, rate: 2 }, { id: 2, t0: 15, t1: 20, rate: 0.25 }, { id: 3, t0: 50, t1: 60, rate: 4 }]);
    expect(speedOf("x")).toBe(0.75);
    expect(projectOf({ speeds: [{ id: 1, t0: 1, t1: 2, rate: 3 }] }, meta, null).speeds).toEqual([{ id: 1, t0: 1, t1: 2, rate: 3 }]);
  });
});

describe("notes", () => {
  test("are read safely and fade in and out", () => {
    const n = noteOf({ id: 7, t0: 1, t1: 3, kind: "arrow", x: -5, y: 50, x2: 9999, y2: 60, color: "red", text: 5 }, meta, 60)!;
    expect([n.kind, n.x, n.x2, n.color, n.text]).toEqual(["arrow", 0, 1920, "red", ""]);
    expect(noteOf({ t0: 2, t1: 2.1 }, meta, 60)).toBeNull();
    expect(noteOf({ t0: 2, t1: 4, kind: "blob", color: "pink" }, meta, 60)!.kind).toBe("text");
    expect(noteAlpha(n, 0.5)).toBe(0);
    expect(noteAlpha(n, 1.1)).toBeCloseTo(0.5);
    expect(noteAlpha(n, 2)).toBe(1);
    expect(projectOf({ notes: [{ t0: 1, t1: 2 }, null] }, meta, null).notes.length).toBe(1);
  });
});

describe("the 3D tilt", () => {
  const fr = { x: 100, y: 50, w: 800, h: 450 };
  test("flat: the homography is the frame's rectangle", () => {
    const q = tiltQuad(fr, 0);
    expect(q).toEqual([[100, 50], [900, 50], [900, 500], [100, 500]]);
    const h = squareToQuad(q);
    expect(apply3(h, 0.5, 0.5)).toEqual([500, 275]);
    const back = apply3(invert3(h), 900, 500);
    expect(back[0]).toBeCloseTo(1, 9);
    expect(back[1]).toBeCloseTo(1, 9);
  });
  test("turned: the far side shorter, everything inside the frame's place, corners round-trip", () => {
    const q = tiltQuad(fr, 1);
    const left = q[3][1] - q[0][1];
    const right = q[2][1] - q[1][1];
    expect(right).toBeLessThan(left);
    for (const [x, y] of q) {
      expect(x).toBeGreaterThanOrEqual(fr.x - 1e-6);
      expect(x).toBeLessThanOrEqual(fr.x + fr.w + 1e-6);
      expect(y).toBeGreaterThanOrEqual(fr.y - 1e-6);
      expect(y).toBeLessThanOrEqual(fr.y + fr.h + 1e-6);
    }
    const h = squareToQuad(q);
    const units: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
    units.forEach(([u, v], i) => {
      const [x, y] = apply3(h, u, v);
      expect(x).toBeCloseTo(q[i][0], 6);
      expect(y).toBeCloseTo(q[i][1], 6);
      const [bu, bv] = apply3(invert3(h), x, y);
      expect(bu).toBeCloseTo(u, 6);
      expect(bv).toBeCloseTo(v, 6);
    });
  });
});

describe("subtitles", () => {
  test("SubRip on the video's time: cuts left out, speeds applied, lines inside a cut gone", () => {
    const srt = srtOf(
      {
        subtitles: [
          { id: 2, t0: 12, t1: 14, text: " вторая " },
          { id: 1, t0: 1, t1: 2.5, text: "первая" },
          { id: 3, t0: 5.2, t1: 5.8, text: "в вырезке" },
        ],
        cuts: [{ id: 1, t0: 5, t1: 6 }],
        speeds: [{ id: 1, t0: 10, t1: 20, rate: 2 }],
      },
      60,
    );
    expect(srt).toBe("1\n00:00:01,000 --> 00:00:02,500\nпервая\n\n2\n00:00:10,000 --> 00:00:11,000\nвторая\n");
  });
});

describe("keys on screen and title cards", () => {
  test("a press shows as keycaps for 1.4 s", () => {
    expect(keyCaps(0x43, 1)).toEqual(["CTRL", "C"]);
    expect(keyCaps(0x74, 4 | 2)).toEqual(["ALT", "SHIFT", "F5"]);
    expect(keyCaps(0x25, 8)).toEqual(["WIN", "←"]);
    const l = { ...log([]), keys: [[1000, 0x53, 1], [5000, 0x0d, 0]] as Array<[number, number, number]> };
    expect(keyAt(l, 900)).toBeNull();
    expect(keyAt(l, 1500)!.caps).toEqual(["CTRL", "S"]);
    expect(keyAt(l, 1500)!.alpha).toBe(1);
    expect(keyAt(l, 2500)).toBeNull();
    expect(keyAt(l, 5100)!.caps).toEqual(["ENTER"]);
  });
  test("cards are read safely", () => {
    expect(cardOf({ title: "Привет", dur: 99 })).toEqual({ title: "Привет", sub: "", dur: 8 });
    expect(cardOf({ sub: "x" })).toBeNull();
    expect(projectOf({ intro: { title: "a", sub: "b", dur: 2 } }, meta, null).intro).toEqual({ title: "a", sub: "b", dur: 2 });
  });
});

describe("pauses", () => {
  // 20 s: talking (−20 dBFS) for 5 s, quiet (−70) for 6 s, talking again
  const levels = Array.from({ length: 400 }, (_, f) => (f >= 100 && f < 220 ? -70 : -20));
  test("a quiet, still stretch is found, kept short at both ends", () => {
    const p = findPauses(levels, log([]), 20);
    expect(p.length).toBe(1);
    expect(p[0][0]).toBeCloseTo(5.3, 6);
    expect(p[0][1]).toBeCloseTo(10.7, 6);
  });
  test("a click or a moving cursor keeps it alive; a cut already made is left out", () => {
    // a click at 8 s splits it; the halves are still long enough
    const clicked = findPauses(levels, log([[8000, 100, 100, 0, 80]]), 20);
    expect(clicked.length).toBe(2);
    expect(clicked[0][1]).toBeLessThan(7.8);
    expect(clicked[1][0]).toBeGreaterThan(8.2);
    // the cursor sweeping across the whole stretch: nothing dead
    const moves: Array<[number, number, number]> = [];
    for (let ms = 5000; ms <= 11000; ms += 50) moves.push([ms, ms / 5, 100]);
    expect(findPauses(levels, log([], moves), 20)).toEqual([]);
    const cut = findPauses(levels, log([]), 20, [{ id: 1, t0: 6, t1: 9 }]);
    expect(cut.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)])).toEqual([[5.3, 6], [9, 10.7]]);
  });
});

describe("filters", () => {
  const apply = (m: number[], c: [number, number, number]): number[] => [0, 1, 2].map((i) => m[i * 4] * c[0] + m[i * 4 + 1] * c[1] + m[i * 4 + 2] * c[2] + m[i * 4 + 3]);
  test("none and zero strength change nothing", () => {
    expect(filterMatrix("none", 1)).toEqual(IDENTITY_MATRIX);
    expect(filterMatrix("vivid", 0)).toEqual(IDENTITY_MATRIX);
    expect(filterMatrix("nope", 1)).toEqual(IDENTITY_MATRIX);
  });
  test("mono makes grey, keeping white white", () => {
    const [r, g, b] = apply(filterMatrix("mono", 1), [0.9, 0.2, 0.1]);
    expect(Math.abs(r - g) < 1e-6 && Math.abs(g - b) < 1e-6).toBe(true);
    const w = apply(filterMatrix("mono", 1), [1, 1, 1]);
    expect(w.every((v) => Math.abs(v - 1.025) < 1e-6)).toBe(true);
  });
  test("warm warms, half strength is half way", () => {
    const [r, , b] = apply(filterMatrix("warm", 1), [0.5, 0.5, 0.5]);
    expect(r > 0.5 && b < 0.5).toBe(true);
    const half = apply(filterMatrix("warm", 0.5), [0.5, 0.5, 0.5]);
    expect(Math.abs(half[0] - (0.5 + r) / 2) < 1e-6).toBe(true);
  });
  test("a saved look keeps its filter and motion, unknown ones fall back", () => {
    const l = lookOf({ filter: "film", filterAmount: 0.4, bgMotion: 2, bg: "live:silk" });
    expect([l.filter, l.filterAmount, l.bgMotion, l.bg]).toEqual(["film", 0.4, 1, "live:silk"]);
    expect(lookOf({ filter: "x" }).filter).toBe("none");
  });
});

describe("0.7: joins, tilt, spotlight, music", () => {
  const look = { ...DEFAULT_LOOK, trans: "fade" as const, transDur: 0.5 };
  test("a transition plays over the first half second after a cut, from the frame before it", () => {
    const p = { cuts: [{ id: 1, t0: 2, t1: 4 }], speeds: [], look };
    expect(transAt(3.9, p, 10)).toBeNull();
    const a = transAt(4.25, p, 10)!;
    expect(a.kind).toBe(1);
    expect(a.p).toBeCloseTo(0.5, 6);
    expect(a.aT).toBeCloseTo(1.98, 6);
    expect(transAt(4.6, p, 10)).toBeNull();
    // a cut's own kind wins; «none» there means none
    expect(transAt(4.25, { ...p, cuts: [{ id: 1, t0: 2, t1: 4, trans: "none" as const }] }, 10)).toBeNull();
    expect(transAt(4.25, { ...p, cuts: [{ id: 1, t0: 2, t1: 4, trans: "zoom" as const }] }, 10)!.kind).toBe(3);
    // a cut from the very start joins nothing
    expect(transAt(4.25, { ...p, cuts: [{ id: 1, t0: 0, t1: 4 }] }, 10)).toBeNull();
  });
  test("joined cuts keep their transition; 0.7's blur and flash become a push and a dissolve", () => {
    expect(normalizeCuts([{ id: 1, t0: 1, t1: 2, trans: "slide" }], 10)).toEqual([{ id: 1, t0: 1, t1: 2, trans: "slide" }]);
    expect(normalizeCuts([{ id: 1, t0: 1, t1: 2, trans: "blur" as never }], 10)[0].trans).toBe("slide");
    expect(lookOf({ trans: "flash" }).trans).toBe("fade");
  });
  test("tilt directions and the cursor side coming nearer", () => {
    expect(tiltAngles("right")).toEqual([22, 9]);
    expect(tiltAngles("left")[0]).toBe(-22);
    expect(tiltAngles("follow", null)).toEqual([0, 0]);
    const [yaw, pitch] = tiltAngles("follow", [1, 1]);
    expect(yaw).toBeLessThan(0);
    expect(pitch).toBeLessThan(0);
  });
  test("the spotlight fades in and out of its stretch; an old look's slider becomes one", () => {
    const s = [{ id: 1, t0: 1, t1: 3, amount: 0.8 }];
    expect(spotAt(s, 0.5)).toBe(0);
    expect(spotAt(s, 1.125)).toBeCloseTo(0.4, 6);
    expect(spotAt(s, 2)).toBeCloseTo(0.8, 6);
    expect(spotsOf(undefined, { spotlight: 0.5 }, 10)).toEqual([{ id: 1, t0: 0, t1: 10, amount: 0.5 }]);
    expect(spotsOf(undefined, {}, 10)).toEqual([]);
  });
  test("music: only its own files, volume through the fades", () => {
    expect(musicOf({ file: "../x.wav" })).toBeNull();
    const m = musicOf({ file: "music-12.wav", volume: 0.5, fadeIn: 2, fadeOut: 2 })!;
    expect(musicGain(m, 1, 10)).toBeCloseTo(0.25, 6);
    expect(musicGain(m, 5, 10)).toBeCloseTo(0.5, 6);
    expect(musicGain(m, 9.5, 10)).toBeCloseTo(0.125, 6);
  });
});

describe("the subtitles' layout", () => {
  const nb = " ";
  test("short words go with the next one, particles and a dash with the one before", () => {
    expect(subWords("дом в лесу и на поле")).toEqual(["дом", `в${nb}лесу`, `и${nb}на${nb}поле`]);
    expect(subWords("так же — как было бы")).toEqual([`так${nb}же${nb}—`, "как", `было${nb}бы`]);
    expect(subWords("в")).toEqual(["в"]);
    expect(subWords("слово и")).toEqual([`слово${nb}и`]);
  });
  test("lines even, never wider than allowed, breaks typed by hand kept", () => {
    const m = (s: string): number => s.length;
    const text = "это довольно длинная строка субтитров которая не помещается";
    const greedyFirst = "это довольно длинная строка субтитров".length;
    const lines = layoutSub(text, m, 40);
    expect(lines.length).toBe(2);
    expect(lines.every((l) => l.length <= 40)).toBe(true);
    // even: the first line is shorter than greedy wrapping would make it
    expect(lines[0].length).toBeLessThan(greedyFirst);
    expect(Math.abs(lines[0].length - lines[1].length)).toBeLessThanOrEqual(10);
    expect(layoutSub("первая\nвторая", m, 100)).toEqual(["первая", "вторая"]);
    expect(layoutSub("я иду в лес", m, 6).some((l) => l.endsWith(" в") || l.endsWith(`${nb}в`))).toBe(false);
  });
});

describe("without editing", () => {
  test("the plain project keeps the recording and its sound, drops every edit", () => {
    const meta = { id: "x", name: "R", created: 0, source: "area", w: 1920, h: 1080, fps: 60, duration_ms: 10_000, system_audio: true, mic: true } as unknown as Meta;
    const p = projectOf({ cuts: [{ id: 1, t0: 1, t1: 2 }], speeds: [{ id: 2, t0: 3, t1: 4, rate: 2 }], look: { bg: "live:silk", padding: 0.1, tilt: 0.5, filter: "mono", trans: "slide" }, crop: { x: 0, y: 0, w: 960, h: 540 }, volume: { system: 0.3, mic: 0.5, voice: 1 }, music: { file: "music-1.wav", volume: 0.5 } }, meta, {});
    const q = plainProject(p);
    expect([q.cuts.length, q.speeds.length, q.zooms.length, q.subtitles.length, q.music, q.crop, q.intro]).toEqual([0, 0, 0, 0, null, null, null]);
    expect([q.look.padding, q.look.tilt, q.look.filter, q.look.trans, q.look.cursorSize, q.look.aspect]).toEqual([0, 0, "none", "none", 1, "auto"]);
    expect(q.volume).toEqual({ system: 1, mic: 1, voice: 0 });
    expect(outDuration(q.cuts, 10, q.speeds)).toBe(10);
    // the edited project itself is left as it was
    expect(p.cuts.length).toBe(1);
  });
});
