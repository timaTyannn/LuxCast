/**
 * Checks of the editor's ground in the real WebView2, run by `LuxCast.exe --selftest gpu` in a hidden
 * window: WebGPU (the adapter, external video textures), WebCodecs (H.264 decode and encode on the video
 * card). The report goes to the shell, which prints it and ends.
 */
import { invoke } from "@tauri-apps/api/core";
import { runExport } from "./exporter.ts";
import { background, open, prepare } from "./load.ts";
import { compose } from "./musicgen.ts";
import { plainProject } from "./model.ts";
import { Renderer } from "./render.ts";

export async function run(what: string, id: string | null): Promise<void> {
  const report: Record<string, unknown> = { what, id, ua: navigator.userAgent };
  if (what === "export") {
    try {
      const r = await Renderer.create();
      if (!r) throw new Error("no WebGPU");
      const o = await open(id);
      report.zooms = o.ctx.project.zooms.length;
      report.cursorShapes = o.ctx.cells.size;
      await prepare(r, o);
      for (const choice of [{ format: "mp4", height: 1080, fps: 60, loudness: true }, { format: "gif", height: 360, fps: 15, loudness: false }] as const) {
        report[choice.format] = await runExport(r, o.ctx, o.info.id, choice, () => undefined, () => false);
      }
      // with a cut in the middle and another look
      o.ctx.project.cuts = [{ id: 1, t0: 1, t1: 2 }];
      o.ctx.project.look.trans = "slide";
      o.ctx.project.look.aspect = "1:1";
      report.cut = await runExport(r, o.ctx, o.info.id, { format: "mp4", height: 720, fps: 30, loudness: false }, () => undefined, () => false);
      // cropped to a 16:9 piece, in its own proportion: 1280 × 720
      o.ctx.project.cuts = [];
      o.ctx.project.look.aspect = "auto";
      o.ctx.project.crop = { x: 100, y: 50, w: 640, h: 360 };
      report.crop = await runExport(r, o.ctx, o.info.id, { format: "mp4", height: 720, fps: 60, loudness: false }, () => undefined, () => false);
      // a second at 2× and three notes over the whole picture, the camera in its corner when there is one
      o.ctx.project.crop = null;
      o.ctx.project.speeds = [{ id: 1, t0: 1, t1: 3, rate: 2 }];
      const m = o.info.meta;
      o.ctx.project.notes = [
        { id: 1, t0: 0.2, t1: 3.5, kind: "text", x: m.w * 0.5, y: m.h * 0.2, x2: 0, y2: 0, text: "Проверка", color: "paper", size: Math.round(m.h * 0.05) },
        { id: 2, t0: 0.2, t1: 3.5, kind: "arrow", x: m.w * 0.2, y: m.h * 0.8, x2: m.w * 0.45, y2: m.h * 0.55, text: "", color: "apricot", size: Math.round(m.h * 0.05) },
        { id: 3, t0: 0.2, t1: 3.5, kind: "box", x: m.w * 0.6, y: m.h * 0.5, x2: m.w * 0.9, y2: m.h * 0.85, text: "", color: "red", size: Math.round(m.h * 0.05) },
      ];
      // and the frame turned in 3D, the sound evened out, a part hidden, a card before and after
      o.ctx.project.look.tilt = 0.5;
      o.ctx.project.notes.push({ id: 4, t0: 0, t1: 4, kind: "blur", x: m.w * 0.05, y: m.h * 0.05, x2: m.w * 0.45, y2: m.h * 0.3, text: "", color: "paper", size: 10 });
      o.ctx.project.intro = { title: "LuxCast", sub: "Проверка заставки", dur: 1 };
      o.ctx.project.outro = { title: "Спасибо за просмотр", sub: "", dur: 1 };
      report.fx = await runExport(r, o.ctx, o.info.id, { format: "mp4", height: 720, fps: 30, loudness: true }, () => undefined, () => false);
      // a live background moving behind, a colour filter, 120 frames a second
      o.ctx.project.look.bg = "live:silk";
      o.ctx.project.look.filter = "film";
      r.setBackground(await background("live:silk"));
      report.live = await runExport(r, o.ctx, o.info.id, { format: "mp4", height: 1080, fps: 120, loudness: false }, () => undefined, () => false);
      // music composed here, saved beside the recording, mixed under the sound
      const pcm = await compose("upbeat", 8, 7);
      const clip = await invoke<{ file: string; dur_ms: number }>("music_save", new Uint8Array(pcm.buffer), { headers: { "x-id": o.info.id, "x-name": "test" } });
      o.ctx.project.music = { file: clip.file, name: "test", dur: clip.dur_ms / 1000, volume: 0.5, duck: 0.6, fadeIn: 1, fadeOut: 1, offset: 0 };
      report.musicFile = clip.file;
      report.music = await runExport(r, o.ctx, o.info.id, { format: "mp4", height: 720, fps: 30, loudness: true }, () => undefined, () => false);
      // without editing: the recording as captured, in its own proportion, all of it
      r.setBackground(await background("color:black"));
      report.raw = await runExport(r, { ...o.ctx, project: { ...plainProject(o.ctx.project), name: "raw" } }, o.info.id, { format: "mp4", height: 720, fps: 30, loudness: false }, () => undefined, () => false);
    } catch (e) {
      report.error = String(e instanceof Error ? `${e.name}: ${e.message}` : e);
    }
    await invoke("selftest_report", { report });
    return;
  }
  try {
    const gpu = navigator.gpu;
    report.webgpu = !!gpu;
    if (gpu) {
      const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
      report.adapter = adapter ? { info: adapter.info ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture, description: adapter.info.description } : null, features: [...adapter.features].slice(0, 20), maxTexture2D: adapter.limits.maxTextureDimension2D } : null;
      if (adapter) {
        const device = await adapter.requestDevice();
        report.importExternalTexture = typeof device.importExternalTexture === "function";
        report.canvasFormat = gpu.getPreferredCanvasFormat();
        device.destroy();
      }
    }
    report.videoEncoder = "VideoEncoder" in window;
    report.videoDecoder = "VideoDecoder" in window;
    if ("VideoEncoder" in window) {
      for (const [name, codec, w, h] of [["1080p60 hw", "avc1.640028", 1920, 1080], ["4k hw", "avc1.640033", 3840, 2160]] as Array<[string, string, number, number]>) {
        const r = await VideoEncoder.isConfigSupported({ codec, width: w, height: h, bitrate: 20_000_000, framerate: 60, hardwareAcceleration: "prefer-hardware", avc: { format: "annexb" } });
        report[`encode ${name}`] = r.supported;
      }
      const d = await VideoDecoder.isConfigSupported({ codec: "avc1.640028", codedWidth: 1920, codedHeight: 1080, hardwareAcceleration: "prefer-hardware" });
      report["decode 1080p hw"] = d.supported;
    }
    if ("AudioEncoder" in window) {
      const a = await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 });
      report["aac encode"] = a.supported;
    }
  } catch (e) {
    report.error = String(e);
  }
  await invoke("selftest_report", { report });
}
