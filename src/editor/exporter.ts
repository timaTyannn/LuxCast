/**
 * The export, the page's half: the recording's H.264 samples (read by the shell) are decoded by
 * WebCodecs on the video card, as fast as it goes, not in real time; every frame of the video is drawn
 * by the same renderer as the preview (scene.ts) at the export's size and either encoded to H.264 by
 * WebCodecs (MP4: the shell puts it in the file and adds the sound) or read back as RGBA (GIF: the shell
 * makes the palette and the file).
 */
import { invoke } from "@tauri-apps/api/core";
import { areaOf, keptRanges, outDuration, outSize, toRecording } from "./model.ts";
import type { Renderer } from "./render.ts";
import { sceneAt, type Ctx } from "./scene.ts";

export interface Choice {
  format: "mp4" | "gif";
  /** The video's height (its width follows the aspect). */
  height: number;
  fps: number;
}

export interface Done {
  path: string;
  bytes: number;
  seconds: number;
  frames: number;
  /** Where the time went (ms): for the developers' checks. */
  stats: Record<string, number>;
}

interface Sample {
  offset: number;
  size: number;
  pts_us: number;
  key: boolean;
}
interface Track {
  codec: string;
  width: number;
  height: number;
  avcc: number[];
  samples: Sample[];
}


/** The H.264 profile and level for a size and rate (High; 4.2, 5.1 or 5.2). */
export function avcCodec(w: number, h: number, fps: number): string[] {
  const mbps = Math.ceil(w / 16) * Math.ceil(h / 16) * fps;
  const levels: Array<[number, string]> = [
    [522_240, "64002a"],
    [983_040, "640033"],
    [2_073_600, "640034"],
  ];
  const fit = levels.filter(([max]) => mbps <= max).map(([, l]) => `avc1.${l}`);
  return fit.length ? fit : ["avc1.640034"];
}

/** Runs one export. `progress(0…1)`; `cancelled()` is asked between frames. */
export async function runExport(r: Renderer, ctx: Ctx, id: string, choice: Choice, progress: (p: number) => void, cancelled: () => boolean): Promise<Done> {
  const { meta, project: p } = ctx;
  const dur = meta.duration_ms / 1000;
  const [W, H] = outSize(p.look.aspect, choice.height, areaOf(meta, p.crop));
  const fps = choice.fps;
  const kept = keptRanges(p.cuts, dur);
  const total = Math.max(1, Math.floor(outDuration(p.cuts, dur) * fps));
  const started = performance.now();
  const job = await invoke<{ job: string; path: string }>("export_begin", {
    id,
    opts: { format: choice.format, w: W, h: H, fps, name: p.name, kept, system: p.volume.system, mic: p.volume.mic, loop: true },
  });
  let failed: unknown = null;
  // waits end on the codecs' own events, never on timers (a hidden or minimised window slows timers
  // down to one a second)
  let wake: (() => void) | null = null;
  const poke = (): void => {
    const w = wake;
    wake = null;
    w?.();
  };
  const waitWake = (): Promise<void> => new Promise((res) => (wake = res));
  const stats: Record<string, number> = { draw: 0, bitmap: 0, encode: 0, encodeWait: 0, decodeWait: 0, samples: 0, flush: 0, gif: 0, encodeFlush: 0, send: 0 };
  const tick = (key: string, t0: number): void => void (stats[key] += performance.now() - t0);
  try {
    const track = await invoke<Track>("export_track", { id });
    const canvas = new OffscreenCanvas(W, H);
    const gpuCtx = r.attach(canvas);
    const gif = choice.format === "gif" ? new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true }) : null;

    // the encoder (MP4): chunks go to the shell in order
    let sent: Promise<unknown> = Promise.resolve();
    let encoder: VideoEncoder | null = null;
    if (!gif) {
      encoder = new VideoEncoder({
        output: (chunk) => {
          const b = new Uint8Array(chunk.byteLength);
          chunk.copyTo(b);
          const headers = { "x-job": job.job, "x-ts": String(chunk.timestamp), "x-key": chunk.type === "key" ? "1" : "0" };
          sent = sent.then(() => invoke("export_chunk", b, { headers }));
          sent.catch((e) => (failed ??= e));
        },
        error: (e) => {
          failed ??= e;
          poke();
        },
      });
      encoder.addEventListener("dequeue", poke);
      let config: VideoEncoderConfig | null = null;
      for (const hw of ["prefer-hardware", "no-preference"] as const) {
        for (const codec of avcCodec(W, H, fps)) {
          const c: VideoEncoderConfig = { codec, width: W, height: H, bitrate: Math.max(4_000_000, Math.round(W * H * fps * 0.2)), framerate: fps, hardwareAcceleration: hw, avc: { format: "annexb" }, latencyMode: "quality" };
          if ((await VideoEncoder.isConfigSupported(c)).supported) {
            config = c;
            break;
          }
        }
        if (config) break;
      }
      if (!config) throw new Error("H.264");
      encoder.configure(config);
    }

    // the decoder: frames in presentation order into a queue the loop below takes from
    const queue: VideoFrame[] = [];
    const decoder = new VideoDecoder({
      output: (f) => {
        queue.push(f);
        poke();
      },
      error: (e) => {
        failed ??= e;
        poke();
      },
    });
    decoder.addEventListener("dequeue", poke);
    decoder.configure({ codec: track.codec, codedWidth: track.width, codedHeight: track.height, description: new Uint8Array(track.avcc), hardwareAcceleration: "prefer-hardware", optimizeForLatency: false });

    // the samples' bytes, 90 at a time
    let win: { from: number; to: number; offsets: number[]; bytes: Uint8Array } | null = null;
    const sampleData = async (i: number): Promise<Uint8Array> => {
      if (!win || i < win.from || i >= win.to) {
        const to = Math.min(track.samples.length, i + 90);
        const t0 = performance.now();
        const buf = new Uint8Array(await invoke<ArrayBuffer>("export_samples", { id, from: i, to }));
        tick("samples", t0);
        const offsets: number[] = [];
        let o = 0;
        for (let k = i; k < to; k++) {
          offsets.push(o);
          o += track.samples[k].size;
        }
        win = { from: i, to, offsets, bytes: buf };
      }
      const k = i - win.from;
      return win.bytes.subarray(win.offsets[k], win.offsets[k] + track.samples[i].size);
    };

    let n = 0;
    // draws output frame `n` (video time n / fps) from the decoded `frame`
    const emit = async (frame: VideoFrame): Promise<void> => {
      const t = toRecording(n / fps, p.cuts, dur);
      let t0 = performance.now();
      r.draw(gpuCtx, frame, sceneAt(t, W, H, ctx, choice.fps));
      tick("draw", t0);
      t0 = performance.now();
      const bmp = canvas.transferToImageBitmap();
      tick("bitmap", t0);
      if (encoder) {
        t0 = performance.now();
        while (encoder.encodeQueueSize > 6 && !failed) await waitWake();
        tick("encodeWait", t0);
        t0 = performance.now();
        const vf = new VideoFrame(bmp, { timestamp: Math.round((n * 1e6) / fps), duration: Math.round(1e6 / fps) });
        encoder.encode(vf, { keyFrame: n % (fps * 2) === 0 });
        vf.close();
        tick("encode", t0);
      } else if (gif) {
        t0 = performance.now();
        gif.drawImage(bmp, 0, 0);
        const px = gif.getImageData(0, 0, W, H).data;
        await invoke("export_gif_frame", new Uint8Array(px.buffer, px.byteOffset, px.byteLength), { headers: { "x-job": job.job } });
        tick("gif", t0);
      }
      bmp.close();
      n += 1;
      if (n % 5 === 0) progress(n / total);
    };

    for (const [a, b] of kept) {
      if (n >= total) break;
      // from the key frame before the piece to the frame after it
      const a_us = a * 1e6;
      const b_us = b * 1e6;
      let first = 0;
      for (let i = 0; i < track.samples.length; i++) {
        if (track.samples[i].pts_us > a_us + 1) break;
        if (track.samples[i].key) first = i;
      }
      let last = track.samples.length;
      for (let i = first; i < track.samples.length; i++) {
        if (track.samples[i].pts_us > b_us + 1e6 / meta.fps) {
          last = i;
          break;
        }
      }
      // the output frames of this piece: until the video time where the next piece starts
      const pieceEnd = Math.min(total, Math.floor((toVideoEnd(kept, a) + (b - a)) * fps + 1e-6));
      let prev: VideoFrame | null = null;
      let si = first;
      let flushed = false;
      while (!flushed || queue.length) {
        if (failed) throw failed;
        if (cancelled()) throw new Error("cancel");
        while (si < last && decoder.decodeQueueSize < 6 && queue.length < 3) {
          const s = track.samples[si];
          decoder.decode(new EncodedVideoChunk({ type: s.key && si === first ? "key" : s.key ? "key" : "delta", timestamp: s.pts_us, data: await sampleData(si) }));
          si += 1;
        }
        if (si >= last && !flushed) {
          const t0 = performance.now();
          await decoder.flush();
          tick("flush", t0);
          flushed = true;
        }
        let worked = false;
        while (queue.length) {
          const f = queue.shift()!;
          worked = true;
          if (prev) {
            // the frames whose moment falls before this one's are drawn from the one before
            while (n < pieceEnd && toRecording(n / fps, p.cuts, dur) * 1e6 < f.timestamp - 500) await emit(prev);
            prev.close();
          }
          prev = f;
        }
        if (!worked && !flushed && !failed) {
          const t0 = performance.now();
          await waitWake();
          tick("decodeWait", t0);
        }
      }
      if (prev) {
        while (n < pieceEnd) await emit(prev);
        (prev as VideoFrame).close();
      }
    }
    decoder.close();
    if (encoder) {
      const t0 = performance.now();
      await encoder.flush();
      encoder.close();
      tick("encodeFlush", t0);
    }
    const t0 = performance.now();
    await sent;
    tick("send", t0);
    if (failed) throw failed;
    progress(1);
    const done = await invoke<{ path: string; bytes: number }>("export_finish", { job: job.job });
    for (const k of Object.keys(stats)) stats[k] = Math.round(stats[k]);
    return { ...done, seconds: (performance.now() - started) / 1000, frames: n, stats };
  } catch (e) {
    await invoke("export_cancel", { job: job.job }).catch(() => undefined);
    throw e;
  }
}

/** The video time where the kept piece starting at recording time `a` begins. */
function toVideoEnd(kept: Array<[number, number]>, a: number): number {
  let t = 0;
  for (const [x, y] of kept) {
    if (x >= a) return t;
    t += y - x;
  }
  return t;
}
