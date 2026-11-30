/** The music list (`bun test`): every track its own take. */
import { describe, expect, test } from "bun:test";
import { MOODS, MUSIC_STYLES, rng, takeOf, TRACKS } from "./musicgen.ts";

describe("the music list", () => {
  test("ids unique, styles and moods known, two takes of a style never alike", () => {
    expect(new Set(TRACKS.map((t) => t.id)).size).toBe(TRACKS.length);
    for (const t of TRACKS) {
      expect(MUSIC_STYLES.some((s) => s.id === t.style)).toBe(true);
      expect(MOODS.some((m) => m.id === t.mood)).toBe(true);
    }
    for (const s of MUSIC_STYLES) {
      const takes = TRACKS.filter((t) => t.style === s.id).map((t) => takeOf(t.style, t.seed));
      for (let i = 1; i < takes.length; i++) {
        const a = takes[0];
        const b = takes[i];
        // a different tempo by 3+ bpm, another key or other chords
        expect(Math.abs(a.bpm - b.bpm) >= 3 || a.root !== b.root || a.prog !== b.prog).toBe(true);
      }
    }
  });
  test("near seeds give far numbers", () => {
    expect(Math.abs(rng(5201)() - rng(5268)())).toBeGreaterThan(0.01);
    expect(rng(7)()).toBe(rng(7)());
  });
});
