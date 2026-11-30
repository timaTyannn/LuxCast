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
] as const;
export type MusicStyle = (typeof MUSIC_STYLES)[number]["id"];

const SR = 48_000;

/** A small seeded generator (xorshift): the same seed, the same take. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9;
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
  drums: "none" | "pop" | "four" | "lofi" | "soft" | "cine" | "synth" | "boombap";
  chords: "pad" | "ep" | "stab" | "piano" | "organ" | "nylon";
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
  warm: { bpm: [92, 100], progs: [[MAJ.I, MAJ.IV, MAJ.vi, MAJ.V], [MAJ.I, MAJ.iii, MAJ.IV, MAJ.V]], per: 1, drums: "soft", chords: "nylon", pad: false, arp: false, bells: true, bass: "long", swing: 0, crackle: false, keys: [55, 62] },
};

/** `seconds` of music in `style`: 48 kHz stereo, 16-bit, interleaved; peaks at −1 dBFS. */
export async function compose(style: MusicStyle, seconds: number, seed: number): Promise<Int16Array> {
  const st = STYLES[style];
  const rnd = rng(seed);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  const len = Math.min(240, Math.max(8, seconds));
  const bpm = Math.round(st.bpm[0] + rnd() * (st.bpm[1] - st.bpm[0]));
  const beat = 60 / bpm;
  const bar = beat * 4;
  const root = st.keys[0] + Math.floor(rnd() * (st.keys[1] - st.keys[0] + 1));
  const prog = pick(st.progs);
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
