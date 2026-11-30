/**
 * Music composed for a video, here and now: a style's chords, bass, drums and a few small parts, played by
 * WebAudio synths into an OfflineAudioContext as long as the video (up to 4 minutes; longer videos loop
 * it). Written for LuxCast: nothing is sampled, so the track belongs to whoever made the video.
 *
 * Each style picks its key, chords and tempo from a seed, so «compose again» gives another take.
 */

export const MUSIC_STYLES = [
  { id: "tech", ru: "Технологичная", en: "Tech" },
  { id: "calm", ru: "Спокойная", en: "Calm" },
  { id: "lofi", ru: "Лоу-фай", en: "Lo-fi" },
  { id: "upbeat", ru: "Бодрая", en: "Upbeat" },
  { id: "corporate", ru: "Презентация", en: "Presentation" },
  { id: "ambient", ru: "Эмбиент", en: "Ambient" },
  { id: "cinematic", ru: "Кино", en: "Cinematic" },
  { id: "synthwave", ru: "Синтвейв", en: "Synthwave" },
  { id: "house", ru: "Хаус", en: "House" },
  { id: "hiphop", ru: "Хип-хоп", en: "Hip-hop" },
  { id: "piano", ru: "Фортепиано", en: "Piano" },
  { id: "warm", ru: "Тёплая", en: "Warm" },
  { id: "inspire", ru: "Вдохновляющая", en: "Inspiring" },
  { id: "epic", ru: "Эпическая", en: "Epic" },
  { id: "documentary", ru: "Документальная", en: "Documentary" },
  { id: "future", ru: "Будущее", en: "Future" },
  { id: "marimba", ru: "Маримба", en: "Marimba" },
  { id: "pulse", ru: "Пульс", en: "Pulse" },
  { id: "dream", ru: "Мечтательная", en: "Dreamy" },
  { id: "sunrise", ru: "Рассвет", en: "Sunrise" },
] as const;

/** What a track is for: the music list's filters. */
export const MOODS = [
  { id: "present", ru: "Для презентаций", en: "Presentations" },
  { id: "cinema", ru: "Кино", en: "Cinematic" },
  { id: "calm", ru: "Спокойные", en: "Calm" },
  { id: "bright", ru: "Бодрые", en: "Upbeat" },
  { id: "electro", ru: "Электронные", en: "Electronic" },
] as const;
export type Mood = (typeof MOODS)[number]["id"];

/**
 * The music list: named tracks, each a style and a seed (the same seed, the same track: what is heard in
 * the list is what goes under the video, as long as the video).
 */
export const TRACKS: Array<{ id: string; ru: string; en: string; style: MusicStyle; seed: number; mood: Mood }> = [
  { id: "inspiration", ru: "Вдохновение", en: "Inspiration", style: "inspire", seed: 1101, mood: "present" },
  { id: "big-step", ru: "Большой шаг", en: "Big Step", style: "inspire", seed: 1137, mood: "present" },
  { id: "presentation", ru: "Презентация", en: "Presentation", style: "corporate", seed: 1201, mood: "present" },
  { id: "new-product", ru: "Новый продукт", en: "New Product", style: "corporate", seed: 1244, mood: "present" },
  { id: "simple-answer", ru: "Простое решение", en: "Simple Answer", style: "marimba", seed: 1301, mood: "present" },
  { id: "startup", ru: "Стартап", en: "Startup", style: "marimba", seed: 1366, mood: "present" },
  { id: "clean-code", ru: "Чистый код", en: "Clean Code", style: "tech", seed: 1401, mood: "present" },
  { id: "night-release", ru: "Ночной релиз", en: "Night Release", style: "tech", seed: 1455, mood: "electro" },
  { id: "sunrise", ru: "Рассвет", en: "Sunrise", style: "sunrise", seed: 1501, mood: "bright" },
  { id: "new-start", ru: "Новое начало", en: "New Beginning", style: "sunrise", seed: 1577, mood: "present" },
  { id: "frame-by-frame", ru: "Кадр за кадром", en: "Frame by Frame", style: "cinematic", seed: 2101, mood: "cinema" },
  { id: "shadows", ru: "Тени", en: "Shadows", style: "cinematic", seed: 2163, mood: "cinema" },
  { id: "ascent", ru: "Восхождение", en: "Ascent", style: "epic", seed: 2201, mood: "cinema" },
  { id: "finale", ru: "Финал", en: "Finale", style: "epic", seed: 2259, mood: "cinema" },
  { id: "chronicle", ru: "Хроника", en: "Chronicle", style: "documentary", seed: 2301, mood: "cinema" },
  { id: "north-wind", ru: "Северный ветер", en: "North Wind", style: "documentary", seed: 2348, mood: "cinema" },
  { id: "event-horizon", ru: "Горизонт событий", en: "Event Horizon", style: "future", seed: 2401, mood: "cinema" },
  { id: "signal", ru: "Сигнал", en: "Signal", style: "future", seed: 2474, mood: "electro" },
  { id: "quiet-morning", ru: "Тихое утро", en: "Quiet Morning", style: "calm", seed: 3101, mood: "calm" },
  { id: "soft-light", ru: "Мягкий свет", en: "Soft Light", style: "calm", seed: 3152, mood: "calm" },
  { id: "rain", ru: "Дождь за окном", en: "Rain Outside", style: "lofi", seed: 3201, mood: "calm" },
  { id: "late-tea", ru: "Поздний чай", en: "Late Tea", style: "lofi", seed: 3266, mood: "calm" },
  { id: "weightless", ru: "Невесомость", en: "Weightless", style: "ambient", seed: 3301, mood: "calm" },
  { id: "deep-breath", ru: "Глубокий вдох", en: "Deep Breath", style: "ambient", seed: 3349, mood: "calm" },
  { id: "the-letter", ru: "Письмо", en: "The Letter", style: "piano", seed: 3401, mood: "calm" },
  { id: "white-keys", ru: "Белые клавиши", en: "White Keys", style: "piano", seed: 3478, mood: "calm" },
  { id: "clouds", ru: "Облака", en: "Clouds", style: "dream", seed: 3501, mood: "calm" },
  { id: "daydream", ru: "Мечта", en: "Daydream", style: "dream", seed: 3555, mood: "calm" },
  { id: "good-day", ru: "Хороший день", en: "Good Day", style: "upbeat", seed: 4101, mood: "bright" },
  { id: "forward", ru: "Вперёд", en: "Forward", style: "upbeat", seed: 4162, mood: "bright" },
  { id: "road-home", ru: "Дорога домой", en: "Road Home", style: "warm", seed: 4201, mood: "bright" },
  { id: "summer", ru: "Лето", en: "Summer", style: "warm", seed: 4243, mood: "bright" },
  { id: "studio-beat", ru: "Бит на студии", en: "Studio Beat", style: "hiphop", seed: 4301, mood: "bright" },
  { id: "block", ru: "Квартал", en: "The Block", style: "hiphop", seed: 4389, mood: "bright" },
  { id: "neon-highway", ru: "Неоновое шоссе", en: "Neon Highway", style: "synthwave", seed: 5101, mood: "electro" },
  { id: "eighties", ru: "Восьмидесятые", en: "Eighties", style: "synthwave", seed: 5146, mood: "electro" },
  { id: "club-night", ru: "Клубный вечер", en: "Club Night", style: "house", seed: 5201, mood: "electro" },
  { id: "basement", ru: "Подвал", en: "Basement", style: "house", seed: 5268, mood: "electro" },
  { id: "pulse", ru: "Пульс", en: "Pulse", style: "pulse", seed: 5301, mood: "electro" },
  { id: "server-room", ru: "Серверная", en: "Server Room", style: "pulse", seed: 5341, mood: "electro" },
];
export type MusicStyle = (typeof MUSIC_STYLES)[number]["id"];

const SR = 48_000;

/** A small seeded generator (xorshift, the seed mixed first so near seeds give far takes): the same seed, the same take. */
export function rng(seed: number): () => number {
  let s = Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b);
  s ^= s >>> 13;
  s = Math.imul(s, 0xc2b2ae35);
  s ^= s >>> 16;
  s = s >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const mtof = (m: number): number => 440 * 2 ** ((m - 69) / 12);

// chords as semitones from the key's root
const MAJ = { I: [0, 4, 7], ii: [2, 5, 9], iii: [4, 7, 11], IV: [5, 9, 12], V: [7, 11, 14], vi: [9, 12, 16] };
const MAJ7 = { I: [0, 4, 7, 11], ii: [2, 5, 9, 12], iii: [4, 7, 11, 14], IV: [5, 9, 12, 16], V: [7, 11, 14, 17], vi: [9, 12, 16, 19] };
const MIN = { i: [0, 3, 7], iv: [5, 8, 12], v: [7, 10, 14], VI: [8, 12, 15], III: [3, 7, 10], VII: [10, 14, 17] };
const MIN7 = { i: [0, 3, 7, 10], iv: [5, 8, 12, 15], v: [7, 10, 14, 17], VI: [8, 12, 15, 19], III: [3, 7, 10, 14], VII: [10, 14, 17, 20] };

interface Style {
  bpm: [number, number];
  progs: number[][][];
  /** Bars a chord lasts. */
  per: number;
  drums: "none" | "pop" | "four" | "lofi" | "soft" | "cine" | "synth" | "boombap" | "epic" | "pulse";
  chords: "pad" | "ep" | "stab" | "piano" | "organ" | "nylon" | "strings" | "marimba" | "sparse";
  /** A rising sweep into every eighth bar and a soft crash on it (the build of presentation music). */
  riser?: boolean;
  /** The bells as an eighth-note arpeggio in the lifted parts. */
  bellArp?: boolean;
  /** The pad chopped in sixteenths (a trance gate). */
  gate?: boolean;
  /** A low piano repeating the root and the fifth in eighths. */
  ostinato?: boolean;
  pad: boolean;
  arp: boolean;
  bells: boolean;
  bass: "none" | "long" | "eighths" | "pulse" | "offbeat";
  swing: number;
  crackle: boolean;
  /** Where keys may sit (MIDI of the root, low … high). */
  keys: [number, number];
}

const STYLES: Record<MusicStyle, Style> = {
  tech: { bpm: [106, 116], progs: [[MIN.i, MIN.VI, MIN.III, MIN.VII], [MIN.i, MIN.iv, MIN.VI, MIN.v]], per: 1, drums: "pop", chords: "pad", pad: true, arp: true, bells: false, bass: "eighths", swing: 0, crackle: false, keys: [55, 62] },
  calm: { bpm: [72, 82], progs: [[MAJ7.I, MAJ7.IV, MAJ7.vi, MAJ7.IV], [MAJ7.I, MAJ7.iii, MAJ7.IV, MAJ7.ii]], per: 1, drums: "none", chords: "ep", pad: true, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [57, 64] },
  lofi: { bpm: [72, 80], progs: [[MAJ7.ii, MAJ7.V, MAJ7.I, MAJ7.vi], [MAJ7.IV, MAJ7.iii, MAJ7.ii, MAJ7.I]], per: 1, drums: "lofi", chords: "ep", pad: false, arp: false, bells: false, bass: "long", swing: 0.62, crackle: true, keys: [55, 62] },
  upbeat: { bpm: [120, 126], progs: [[MAJ.I, MAJ.V, MAJ.vi, MAJ.IV], [MAJ.vi, MAJ.IV, MAJ.I, MAJ.V]], per: 1, drums: "four", chords: "stab", pad: true, arp: true, bells: false, bass: "pulse", swing: 0, crackle: false, keys: [57, 64] },
  corporate: { bpm: [96, 104], progs: [[MAJ.I, MAJ.V, MAJ.vi, MAJ.IV], [MAJ.IV, MAJ.I, MAJ.V, MAJ.vi]], per: 1, drums: "soft", chords: "piano", pad: true, arp: false, bells: true, bass: "eighths", swing: 0, crackle: false, keys: [57, 64] },
  ambient: { bpm: [60, 66], progs: [[MAJ7.I, MAJ7.IV], [MAJ7.vi, MAJ7.IV], [MAJ7.I, MAJ7.V]], per: 2, drums: "none", chords: "pad", pad: true, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [55, 62] },
  cinematic: { bpm: [70, 78], progs: [[MIN.i, MIN.VI, MIN.III, MIN.VII], [MIN.i, MIN.iv, MIN.VI, MIN.v]], per: 2, drums: "cine", chords: "pad", pad: true, arp: false, bells: false, bass: "long", swing: 0, crackle: false, keys: [50, 57], ostinato: true },
  synthwave: { bpm: [96, 108], progs: [[MIN.i, MIN.VI, MIN.III, MIN.VII], [MIN.VI, MIN.VII, MIN.i, MIN.i]], per: 1, drums: "synth", chords: "pad", pad: true, arp: true, bells: false, bass: "eighths", swing: 0, crackle: false, keys: [52, 59], gate: true },
  house: { bpm: [118, 122], progs: [[MIN7.i, MIN7.VI, MIN7.VII, MIN7.iv], [MIN7.i, MIN7.iv, MIN7.v, MIN7.i]], per: 1, drums: "four", chords: "organ", pad: false, arp: false, bells: false, bass: "offbeat", swing: 0, crackle: false, keys: [55, 62] },
  hiphop: { bpm: [86, 92], progs: [[MIN7.i, MIN7.iv, MIN7.VI, MIN7.v], [MIN7.i, MIN7.VII, MIN7.VI, MIN7.v]], per: 1, drums: "boombap", chords: "ep", pad: false, arp: false, bells: false, bass: "long", swing: 0.58, crackle: true, keys: [53, 60] },
  piano: { bpm: [66, 74], progs: [[MAJ7.I, MAJ7.vi, MAJ7.IV, MAJ7.V], [MAJ7.I, MAJ7.iii, MAJ7.vi, MAJ7.IV]], per: 1, drums: "none", chords: "piano", pad: false, arp: false, bells: false, bass: "none", swing: 0, crackle: false, keys: [55, 62] },
  inspire: { bpm: [100, 108], progs: [[MAJ.I, MAJ.V, MAJ.vi, MAJ.IV], [MAJ.IV, MAJ.V, MAJ.iii, MAJ.vi]], per: 1, drums: "soft", chords: "piano", pad: true, arp: false, bells: true, bass: "eighths", swing: 0, crackle: false, keys: [57, 64], riser: true },
  epic: { bpm: [84, 92], progs: [[MIN.i, MIN.VI, MIN.III, MIN.VII], [MIN.i, MIN.v, MIN.VI, MIN.iv]], per: 1, drums: "epic", chords: "strings", pad: true, arp: false, bells: false, bass: "long", swing: 0, crackle: false, keys: [50, 57], riser: true },
  documentary: { bpm: [64, 72], progs: [[MIN7.i, MIN7.VI, MIN7.III, MIN7.VII], [MIN7.i, MIN7.iv, MIN7.i, MIN7.v]], per: 2, drums: "none", chords: "sparse", pad: true, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [52, 59] },
  future: { bpm: [96, 104], progs: [[MIN.i, MIN.VI, MIN.VII, MIN.i], [MIN.i, MIN.III, MIN.VI, MIN.v]], per: 1, drums: "cine", chords: "pad", pad: true, arp: true, bells: false, bass: "pulse", swing: 0, crackle: false, keys: [50, 57], gate: true, riser: true },
  marimba: { bpm: [104, 112], progs: [[MAJ.I, MAJ.vi, MAJ.IV, MAJ.V], [MAJ.I, MAJ.iii, MAJ.vi, MAJ.IV]], per: 1, drums: "soft", chords: "marimba", pad: false, arp: false, bells: false, bass: "long", swing: 0, crackle: false, keys: [60, 67] },
  pulse: { bpm: [120, 124], progs: [[MIN7.i, MIN7.VI], [MIN7.i, MIN7.iv]], per: 2, drums: "pulse", chords: "pad", pad: true, arp: true, bells: false, bass: "offbeat", swing: 0, crackle: false, keys: [52, 59] },
  dream: { bpm: [76, 84], progs: [[MAJ7.I, MAJ7.iii, MAJ7.vi, MAJ7.IV], [MAJ7.IV, MAJ7.I, MAJ7.ii, MAJ7.V]], per: 1, drums: "lofi", chords: "ep", pad: true, arp: false, bells: false, bass: "long", swing: 0.56, crackle: false, keys: [57, 64], bellArp: true },
  sunrise: { bpm: [90, 96], progs: [[MAJ.I, MAJ.V, MAJ.vi, MAJ.IV], [MAJ.vi, MAJ.IV, MAJ.I, MAJ.V]], per: 1, drums: "soft", chords: "nylon", pad: true, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [55, 62], riser: true },
  warm: { bpm: [92, 100], progs: [[MAJ.I, MAJ.IV, MAJ.vi, MAJ.V], [MAJ.I, MAJ.iii, MAJ.IV, MAJ.V]], per: 1, drums: "soft", chords: "nylon", pad: false, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [55, 62] },
};

/** A take's tempo, key (MIDI root) and chords, as the seed picks them (the first draws of its generator). */
export function takeOf(style: MusicStyle, seed: number): { bpm: number; root: number; prog: number } {
  const st = STYLES[style];
  const rnd = rng(seed);
  const bpm = Math.round(st.bpm[0] + rnd() * (st.bpm[1] - st.bpm[0]));
  const root = st.keys[0] + Math.floor(rnd() * (st.keys[1] - st.keys[0] + 1));
  return { bpm, root, prog: Math.floor(rnd() * st.progs.length) };
}

/** `seconds` of music in `style`: 48 kHz stereo, 16-bit, interleaved; peaks at −1 dBFS. */
export async function compose(style: MusicStyle, seconds: number, seed: number): Promise<Int16Array> {
  const st = STYLES[style];
  const rnd = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  const len = Math.min(240, Math.max(8, seconds));
  // the same three draws as takeOf
  const bpm = Math.round(st.bpm[0] + rnd() * (st.bpm[1] - st.bpm[0]));
  const beat = 60 / bpm;
  const bar = beat * 4;
  const root = st.keys[0] + Math.floor(rnd() * (st.keys[1] - st.keys[0] + 1));
  const prog = st.progs[Math.floor(rnd() * st.progs.length)];
  const bars = Math.ceil(len / bar) + 1;
  const ctx = new OfflineAudioContext(2, Math.ceil((len + 3) * SR), SR);

  // the mix: everything into a gentle compressor; a long reverb as a send
  const master = ctx.createGain();
  master.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 3;
  comp.attack.value = 0.01;
  comp.release.value = 0.3;
  // room for a voice: no rumble, a softer low end, a little less where speech is clearest
  const hp = biquad(ctx, "highpass", 38, 0.7);
  const shelf = ctx.createBiquadFilter();
  shelf.type = "lowshelf";
  shelf.frequency.value = 150;
  shelf.gain.value = -4;
  const presence = ctx.createBiquadFilter();
  presence.type = "peaking";
  presence.frequency.value = 2500;
  presence.Q.value = 0.9;
  presence.gain.value = -3;
  master.connect(hp).connect(shelf).connect(presence).connect(comp).connect(ctx.destination);
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, style === "ambient" ? 4.5 : 2.6, rnd);
  const verbOut = ctx.createGain();
  verbOut.gain.value = style === "ambient" ? 0.55 : 0.3;
  verb.connect(verbOut).connect(master);
  const bus = (level: number, wet: number, lowpass = 0): GainNode => {
    const g = ctx.createGain();
    g.gain.value = level;
    const out = lowpass ? biquad(ctx, "lowpass", lowpass, 0.7) : ctx.createGain();
    g.connect(out);
    out.connect(master);
    if (wet > 0) {
      const s = ctx.createGain();
      s.gain.value = wet;
      out.connect(s).connect(verb);
    }
    return g;
  };
  const padBus = bus(0.5, 0.6, style === "lofi" ? 1200 : 0);
  const keysBus = bus(0.55, 0.35, style === "lofi" ? 1500 : 0);
  const arpBus = bus(0.32, 0.45);
  const bassBus = bus(0.38, 0.05);
  const drumBus = bus(0.6, 0.08, style === "lofi" ? 5000 : 0);
  const bellBus = bus(0.22, 0.7);
  const fxBus = bus(0.5, 0.5);
  const noise = noiseBuffer(ctx, rnd);

  // the shape: two quiet bars in, the beat after, the arpeggio and the bells every other eight bars, two bars out
  const at = (b: number, beatIn = 0): number => b * bar + beatIn * beat;
  const swung = (b: number, eighth: number): number => at(b, Math.floor(eighth / 2) + (eighth % 2 ? st.swing || 0.5 : 0));
  for (let b = 0; b < bars; b++) {
    const chord = prog[Math.floor(b / st.per) % prog.length];
    const notes = chord.map((s) => root + s);
    const lowRoot = root + chord[0] - 24 + (chord[0] >= 7 ? -12 : 0);
    const intro = b < 2;
    const outro = b >= bars - 2;
    const lift = Math.floor(b / 8) % 2 === 1 && !intro && !outro;
    const t0 = at(b);
    // the chords
    if (st.pad) pad(ctx, padBus, notes, t0, bar * 1.02);
    if (st.chords === "ep") {
      ep(ctx, keysBus, notes, t0, 0.8);
      ep(ctx, keysBus, notes, at(b, 2.5), 0.45);
    } else if (st.chords === "piano") {
      for (let e = 0; e < 8; e++) piano(ctx, keysBus, notes[e % notes.length] + (e >= 4 ? 12 : 0), at(b, e / 2), e % 4 === 0 ? 0.9 : 0.55);
    } else if (st.chords === "stab" && !intro) {
      for (const e of [1, 3, 5, 7]) stab(ctx, keysBus, notes, at(b, e / 2), 0.6);
    } else if (st.chords === "organ") {
      // softer while the beat has not come in yet
      for (const e of [0.5, 1.5, 2.5, 3.25]) organ(ctx, keysBus, notes, at(b, e), (e === 3.25 ? 0.55 : 0.8) * (intro ? 0.6 : 1));
    } else if (st.chords === "nylon") {
      for (const [e, v] of [[0, 0.9], [1.5, 0.6], [2, 0.75], [3.5, 0.55]] as const) strum(ctx, keysBus, notes, at(b, e), v);
    } else if (st.chords === "strings") {
      // a string ostinato in eighths: root, fifth, octave, fifth, short bows
      const low = notes.map((n) => n - 12);
      for (let e = 0; e < 8; e++) strings(ctx, keysBus, [low[0], low[2], low[0] + 12, low[2]][e % 4], at(b, e / 2), (e % 2 ? 0.6 : 0.9) * (intro ? 0.6 : 1));
    } else if (st.chords === "marimba") {
      const ladder = [notes[0], notes[1], notes[2], notes[0] + 12, notes[2], notes[1]];
      [0, 0.75, 1.5, 2, 2.75, 3.5].forEach((e, i) => marimba(ctx, keysBus, ladder[i] + 12, at(b, e), i % 3 === 0 ? 0.9 : 0.6));
    } else if (st.chords === "sparse") {
      // a chord, then a note or two, with room between
      for (const m of notes) piano(ctx, keysBus, m, t0, 0.55);
      piano(ctx, keysBus, pick(notes) + 12, at(b, 2), 0.4);
      if (rnd() < 0.5) piano(ctx, keysBus, pick(notes) + 12, at(b, 3.5), 0.3);
    } else if (st.chords === "pad" && !st.pad) pad(ctx, padBus, notes, t0, bar);
    if (st.gate && !intro && !outro) for (let s = 0; s < 16; s++) gate(padBus, at(b, s / 4), beat / 4);
    if (st.ostinato) for (let e = 0; e < 8; e++) piano(ctx, keysBus, root + chord[0] - 12 + (e % 2 ? 7 : 0), at(b, e / 2), e % 4 === 0 ? 0.8 : 0.5);
    // the bass
    if (st.bass === "long") bass(ctx, bassBus, lowRoot, t0, bar, 0.65);
    else if (st.bass === "eighths" && !intro) for (let e = 0; e < 8; e++) bass(ctx, bassBus, lowRoot + (e === 6 ? 7 : 0), at(b, e / 2), beat * 0.45, e % 2 ? 0.6 : 0.85);
    else if (st.bass === "pulse" && !intro) for (let e = 0; e < 8; e++) bass(ctx, bassBus, lowRoot + (e % 2 ? 12 : 0), at(b, e / 2), beat * 0.4, 0.8);
    else if (st.bass === "offbeat" && !intro) for (const e of [0.5, 1.5, 2.5, 3.5, 3.75]) bass(ctx, bassBus, lowRoot + (e === 3.75 ? 12 : 0), at(b, e), beat * 0.3, 0.85);
    // the arpeggio: up and down the chord over two octaves, sixteenths
    if (st.arp && (lift || style === "tech" || style === "synthwave") && !intro && !outro) {
      const ladder = [...notes, ...notes.map((n) => n + 12)];
      const order = [0, 1, 2, 3, 4, 3, 2, 1];
      for (let s = 0; s < 16; s++) pluck(ctx, arpBus, ladder[order[s % order.length] % ladder.length] + 12, at(b, s / 4), s % 4 === 0 ? 0.9 : 0.55, s % 2 ? -0.35 : 0.35);
    }
    if (st.bellArp && lift) for (let e = 0; e < 8; e++) bell(ctx, bellBus, [...notes, notes[0] + 12][e % (notes.length + 1)] + 24, at(b, e / 2), 0.35);
    // the build: a sweep up into every eighth bar, a soft crash on it
    if (st.riser && !intro && !outro) {
      if (b % 8 === 7) riser(ctx, fxBus, noise, t0, bar);
      if (b % 8 === 0) crash(ctx, fxBus, noise, t0, 0.7);
    }
    // the bells: a few chord notes high up, on the beats, with rests
    if (st.bells && (lift || style === "ambient") && !outro) {
      for (let q = 0; q < 4; q++) if (rnd() < (style === "ambient" ? 0.3 : 0.5)) bell(ctx, bellBus, pick(notes) + 24, at(b, q), 0.6);
    }
    // the drums
    if (intro || outro) continue;
    if (st.drums === "four") {
      for (let q = 0; q < 4; q++) {
        kick(ctx, drumBus, at(b, q), 1);
        hat(ctx, drumBus, noise, at(b, q + 0.5), 0.5, true);
        duck(padBus, at(b, q), 0.5);
      }
      clap(ctx, drumBus, noise, at(b, 1), 0.8);
      clap(ctx, drumBus, noise, at(b, 3), 0.8);
    } else if (st.drums === "pop") {
      kick(ctx, drumBus, at(b, 0), 1);
      kick(ctx, drumBus, at(b, 2.5), 0.8);
      snare(ctx, drumBus, noise, at(b, 1), 0.7);
      snare(ctx, drumBus, noise, at(b, 3), 0.7);
      for (let e = 0; e < 8; e++) hat(ctx, drumBus, noise, at(b, e / 2), e % 2 ? 0.35 : 0.5, false);
    } else if (st.drums === "lofi") {
      kick(ctx, drumBus, at(b, 0), 0.9);
      kick(ctx, drumBus, swung(b, 3), 0.6);
      snare(ctx, drumBus, noise, at(b, 1), 0.55);
      snare(ctx, drumBus, noise, at(b, 3), 0.55);
      for (let e = 0; e < 8; e++) hat(ctx, drumBus, noise, swung(b, e), e % 2 ? 0.25 : 0.4, false);
    } else if (st.drums === "cine") {
      // a low drum on the first beat of every other bar, a softer one before it comes back
      if (b % 2 === 0) tom(ctx, drumBus, at(b, 0), 1);
      if (b % 2 === 1) tom(ctx, drumBus, at(b, 3.5), 0.5);
    } else if (st.drums === "synth") {
      kick(ctx, drumBus, at(b, 0), 1);
      kick(ctx, drumBus, at(b, 2), 0.9);
      snare(ctx, drumBus, noise, at(b, 1), 0.8);
      clap(ctx, drumBus, noise, at(b, 1), 0.4);
      snare(ctx, drumBus, noise, at(b, 3), 0.8);
      clap(ctx, drumBus, noise, at(b, 3), 0.4);
      for (let s = 0; s < 16; s++) hat(ctx, drumBus, noise, at(b, s / 4), s % 2 ? 0.18 : 0.3, false);
    } else if (st.drums === "boombap") {
      kick(ctx, drumBus, at(b, 0), 1);
      kick(ctx, drumBus, swung(b, 3), 0.7);
      kick(ctx, drumBus, at(b, 2.5), 0.8);
      snare(ctx, drumBus, noise, at(b, 1), 0.85);
      snare(ctx, drumBus, noise, at(b, 3), 0.85);
      for (let e = 0; e < 8; e++) hat(ctx, drumBus, noise, swung(b, e), e % 2 ? 0.22 : 0.42, false);
    } else if (st.drums === "epic") {
      tom(ctx, drumBus, at(b, 0), 1);
      tom(ctx, drumBus, at(b, 1.5), 0.6);
      tom(ctx, drumBus, at(b, 2.5), 0.75);
      if (lift) {
        snare(ctx, drumBus, noise, at(b, 2), 0.9);
        clap(ctx, drumBus, noise, at(b, 2), 0.5);
      }
      // a roll into every fourth bar
      if (b % 4 === 3) for (const e of [3, 3.25, 3.5, 3.75]) tom(ctx, drumBus, at(b, e), 0.45 + (e - 3) * 0.5);
    } else if (st.drums === "pulse") {
      for (let q = 0; q < 4; q++) {
        kick(ctx, drumBus, at(b, q), 0.7);
        duck(padBus, at(b, q), 0.6);
      }
      clap(ctx, drumBus, noise, at(b, 1), 0.4);
      clap(ctx, drumBus, noise, at(b, 3), 0.4);
      for (let s = 0; s < 16; s++) hat(ctx, drumBus, noise, at(b, s / 4), s % 4 === 2 ? 0.3 : 0.15, false);
    } else if (st.drums === "soft") {
      kick(ctx, drumBus, at(b, 0), 0.7);
      kick(ctx, drumBus, at(b, 2), 0.5);
      clap(ctx, drumBus, noise, at(b, 1), 0.45);
      clap(ctx, drumBus, noise, at(b, 3), 0.45);
      for (let s = 0; s < 16; s++) shaker(ctx, drumBus, noise, at(b, s / 4), s % 4 === 2 ? 0.35 : 0.18);
    }
  }
  if (st.crackle) crackle(ctx, master, noise, len + 2, rnd);

  const out = await ctx.startRendering();
  const L = out.getChannelData(0);
  const R = out.getChannelData(1);
  const n = Math.round(len * SR);
  let peak = 1e-6;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const k = (0.89 / peak) * 32767;
  const pcm = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) {
    pcm[i * 2] = Math.round(Math.max(-1, Math.min(1, L[i] * k / 32767)) * 32767);
    pcm[i * 2 + 1] = Math.round(Math.max(-1, Math.min(1, R[i] * k / 32767)) * 32767);
  }
  return pcm;
}

// ---------------------------------------------------------------- the synths

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, f: number, q: number): BiquadFilterNode {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  return b;
}

/** A gain that rises in `a` s, holds `v`, and dies away from `t + hold` over `r` s. */
function env(ctx: BaseAudioContext, t: number, v: number, a: number, hold: number, r: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v, t + a);
  g.gain.setValueAtTime(v, t + Math.max(a, hold));
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a, hold) + r);
  return g;
}

function osc(ctx: BaseAudioContext, type: OscillatorType, f: number, t: number, end: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = f;
  o.detune.value = detune;
  o.start(t);
  o.stop(end);
  return o;
}

function pad(ctx: BaseAudioContext, out: AudioNode, notes: number[], t: number, dur: number): void {
  for (const m of notes) {
    const g = env(ctx, t, 0.035, 0.7, dur - 0.2, 1.6);
    const lp = biquad(ctx, "lowpass", 1100, 0.5);
    for (const d of [-8, 7]) osc(ctx, "sawtooth", mtof(m), t, t + dur + 1.8, d).connect(lp);
    lp.connect(g).connect(out);
  }
}

function ep(ctx: BaseAudioContext, out: AudioNode, notes: number[], t: number, vel: number): void {
  for (const m of notes) {
    const g = env(ctx, t, 0.09 * vel, 0.006, 0.02, 1.8);
    osc(ctx, "sine", mtof(m), t, t + 2).connect(g);
    const h = ctx.createGain();
    h.gain.value = 0.22;
    osc(ctx, "sine", mtof(m) * 2, t, t + 2).connect(h).connect(g);
    g.connect(out);
  }
}

function piano(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number): void {
  const g = env(ctx, t, 0.11 * vel, 0.004, 0.01, 1.3);
  osc(ctx, "triangle", mtof(m), t, t + 1.5).connect(g);
  const h = ctx.createGain();
  h.gain.value = 0.18;
  osc(ctx, "sine", mtof(m) * 2, t, t + 1.5).connect(h).connect(g);
  g.connect(out);
}

function stab(ctx: BaseAudioContext, out: AudioNode, notes: number[], t: number, vel: number): void {
  const lp = biquad(ctx, "lowpass", 2600, 1);
  lp.frequency.setValueAtTime(3200, t);
  lp.frequency.exponentialRampToValueAtTime(700, t + 0.25);
  const g = env(ctx, t, 0.05 * vel, 0.004, 0.05, 0.25);
  for (const m of notes) osc(ctx, "sawtooth", mtof(m + 12), t, t + 0.5).connect(lp);
  lp.connect(g).connect(out);
}

function pluck(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number, panTo: number): void {
  const lp = biquad(ctx, "lowpass", 3000, 2);
  lp.frequency.setValueAtTime(3800, t);
  lp.frequency.exponentialRampToValueAtTime(500, t + 0.2);
  const g = env(ctx, t, 0.1 * vel, 0.003, 0.01, 0.32);
  const p = ctx.createStereoPanner();
  p.pan.value = panTo;
  osc(ctx, "sawtooth", mtof(m), t, t + 0.4).connect(lp);
  lp.connect(g).connect(p).connect(out);
}

function bass(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, dur: number, vel: number): void {
  const lp = biquad(ctx, "lowpass", 320, 0.8);
  // a long note holds to the next one; a short one stops on time
  const g = dur > 1 ? env(ctx, t, 0.32 * vel, 0.008, dur - 0.05, 0.45) : env(ctx, t, 0.32 * vel, 0.008, dur * 0.85, Math.max(0.08, dur * 0.3));
  osc(ctx, "sine", mtof(m), t, t + dur + 0.6).connect(g);
  const sq = ctx.createGain();
  sq.gain.value = 0.12;
  osc(ctx, "square", mtof(m), t, t + dur + 0.6).connect(sq).connect(lp).connect(g);
  g.connect(out);
}

function bell(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number): void {
  const g = env(ctx, t, 0.07 * vel, 0.003, 0.01, 2.6);
  for (const [k, v] of [[1, 1], [2.756, 0.3], [5.404, 0.1]] as const) {
    const h = ctx.createGain();
    h.gain.value = v;
    osc(ctx, "sine", mtof(m) * k, t, t + 3).connect(h).connect(g);
  }
  g.connect(out);
}

function kick(ctx: BaseAudioContext, out: AudioNode, t: number, vel: number): void {
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(140, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  const g = env(ctx, t, 0.9 * vel, 0.002, 0.02, 0.38);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.5);
}

function noiseHit(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, filter: BiquadFilterNode, v: number, a: number, r: number): void {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  const g = env(ctx, t, v, a, 0.001, r);
  s.connect(filter).connect(g).connect(out);
  s.start(t, (t * 7.3) % 0.9);
  s.stop(t + a + r + 0.05);
}

function snare(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, vel: number): void {
  noiseHit(ctx, out, noise, t, biquad(ctx, "bandpass", 1900, 0.8), 0.45 * vel, 0.001, 0.18);
  const g = env(ctx, t, 0.25 * vel, 0.001, 0.001, 0.09);
  osc(ctx, "triangle", 190, t, t + 0.15).connect(g).connect(out);
}

function clap(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, vel: number): void {
  for (const [d, v] of [[0, 0.5], [0.012, 0.45], [0.026, 0.6]] as const) noiseHit(ctx, out, noise, t + d, biquad(ctx, "bandpass", 1500, 1.2), v * vel, 0.001, d === 0.026 ? 0.2 : 0.01);
}

function hat(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, vel: number, open: boolean): void {
  noiseHit(ctx, out, noise, t, biquad(ctx, "highpass", 7500, 0.7), 0.2 * vel, 0.001, open ? 0.28 : 0.045);
}

function shaker(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, vel: number): void {
  noiseHit(ctx, out, noise, t, biquad(ctx, "bandpass", 6000, 1.5), 0.18 * vel, 0.01, 0.06);
}

/** A low drum (a timpani-like hit): a sine falling in pitch, a little noise on top. */
function tom(ctx: BaseAudioContext, out: AudioNode, t: number, vel: number): void {
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(95, t);
  o.frequency.exponentialRampToValueAtTime(46, t + 0.5);
  const g = env(ctx, t, 0.85 * vel, 0.004, 0.05, 1.1);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 1.3);
}

/** A short organ chord: squares an octave up over sines, through a soft lowpass. */
function organ(ctx: BaseAudioContext, out: AudioNode, notes: number[], t: number, vel: number): void {
  const lp = biquad(ctx, "lowpass", 1800, 0.7);
  const g = env(ctx, t, 0.06 * vel, 0.005, 0.12, 0.14);
  for (const m of notes) {
    osc(ctx, "sine", mtof(m), t, t + 0.4).connect(lp);
    const sq = ctx.createGain();
    sq.gain.value = 0.35;
    osc(ctx, "square", mtof(m + 12), t, t + 0.4).connect(sq).connect(lp);
  }
  lp.connect(g).connect(out);
}

/** A strummed chord on nylon strings: each note a soft pluck, a moment after the one below. */
function strum(ctx: BaseAudioContext, out: AudioNode, notes: number[], t: number, vel: number): void {
  notes.forEach((m, i) => {
    const s = t + i * 0.022;
    const lp = biquad(ctx, "lowpass", 2400, 0.8);
    lp.frequency.setValueAtTime(2600, s);
    lp.frequency.exponentialRampToValueAtTime(800, s + 0.5);
    const g = env(ctx, s, 0.08 * vel, 0.003, 0.01, 1.1);
    osc(ctx, "triangle", mtof(m), s, s + 1.3).connect(lp);
    const h = ctx.createGain();
    h.gain.value = 0.25;
    osc(ctx, "sine", mtof(m) * 2, s, s + 1.3).connect(h).connect(lp);
    lp.connect(g).connect(out);
  });
}

/** A short bowed string note (spiccato): two detuned saws through a lowpass. */
function strings(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number): void {
  const lp = biquad(ctx, "lowpass", 1600, 0.6);
  const g = env(ctx, t, 0.07 * vel, 0.012, 0.08, 0.28);
  for (const d of [-6, 6]) osc(ctx, "sawtooth", mtof(m), t, t + 0.5, d).connect(lp);
  lp.connect(g).connect(out);
}

/** A marimba: a wooden note (a sine and its fourth and tenth partials) dying away fast. */
function marimba(ctx: BaseAudioContext, out: AudioNode, m: number, t: number, vel: number): void {
  const g = env(ctx, t, 0.12 * vel, 0.002, 0.005, 0.55);
  for (const [k, v] of [[1, 1], [4, 0.22], [10, 0.05]] as const) {
    const h = ctx.createGain();
    h.gain.value = v;
    osc(ctx, "sine", mtof(m) * k, t, t + 0.7).connect(h).connect(g);
  }
  g.connect(out);
}

/** A rising sweep of noise over `dur` s, cut off at its top. */
function riser(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, dur: number): void {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  const bp = biquad(ctx, "bandpass", 400, 1.4);
  bp.frequency.setValueAtTime(400, t);
  bp.frequency.exponentialRampToValueAtTime(6000, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.22, t + dur * 0.96);
  g.gain.linearRampToValueAtTime(0, t + dur);
  s.connect(bp).connect(g).connect(out);
  s.start(t);
  s.stop(t + dur + 0.05);
}

/** A soft crash cymbal: high noise dying away over two seconds. */
function crash(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, t: number, vel: number): void {
  const s = ctx.createBufferSource();
  s.buffer = noise;
  s.loop = true;
  const g = env(ctx, t, 0.16 * vel, 0.004, 0.01, 2.2);
  s.connect(biquad(ctx, "highpass", 5000, 0.5)).connect(g).connect(out);
  s.start(t);
  s.stop(t + 2.4);
}

/** The pad bus open for half of a sixteenth, shut for the rest (a trance gate). */
function gate(g: GainNode, t: number, len: number): void {
  const v = g.gain.value;
  g.gain.setValueAtTime(v, t);
  g.gain.setValueAtTime(v * 0.15, t + len * 0.55);
}

/** The pad bus pulled down on a kick and let back up (the «pumping» of dance music). */
function duck(g: GainNode, t: number, depth: number): void {
  g.gain.setValueAtTime(g.gain.value * (1 - depth), t);
  g.gain.linearRampToValueAtTime(g.gain.value, t + 0.22);
}

/** Vinyl: sparse soft clicks over the whole track. */
function crackle(ctx: BaseAudioContext, out: AudioNode, noise: AudioBuffer, len: number, rnd: () => number): void {
  const hp = biquad(ctx, "highpass", 2500, 0.5);
  const g = ctx.createGain();
  g.gain.value = 0.06;
  hp.connect(g).connect(out);
  for (let t = 0; t < len; t += 0.03 + rnd() * 0.18) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const e = env(ctx, t, 0.4 + rnd() * 0.6, 0.0005, 0.0005, 0.008);
    s.connect(e).connect(hp);
    s.start(t, rnd() * 0.9);
    s.stop(t + 0.02);
  }
}

function noiseBuffer(ctx: BaseAudioContext, rnd: () => number): AudioBuffer {
  const b = ctx.createBuffer(1, SR, SR);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return b;
}

/** A room: two channels of noise dying away over `secs`, a little different left and right. */
function impulse(ctx: BaseAudioContext, secs: number, rnd: () => number): AudioBuffer {
  const n = Math.round(secs * SR);
  const b = ctx.createBuffer(2, n, SR);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (rnd() * 2 - 1) * (1 - i / n) ** 3;
  }
  return b;
}
