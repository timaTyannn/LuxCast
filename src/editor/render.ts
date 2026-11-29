/**
 * One frame on the GPU (WebGPU, WGSL): the background (a colour, a gradient or a picture), the
 * recording's soft shadow, the recording itself inside a rounded frame (seen through the camera:
 * zoomed and moved), then the cursor and the click rings as sprites on top. The preview draws into
 * the page's canvas, the export into its own canvas of the video's size: the same code, so the file is
 * what the preview shows.
 *
 * The video comes as an external texture (no copy: the decoder's own frame), so the recording's
 * colours (BT.709) become the screen's on the GPU.
 */

type Rgb = [number, number, number];

/** A soft patch of colour on a mesh background: its centre (0 … 1 of the frame), radius, colour. */
export interface Blob {
  x: number;
  y: number;
  r: number;
  c: Rgb;
}

/** The background. A mesh: up to four soft patches of colour over a base, as modern wallpapers. */
export type Bg = { kind: "color"; c: Rgb } | { kind: "gradient"; a: Rgb; b: Rgb } | { kind: "image"; bitmap: ImageBitmap } | { kind: "mesh"; base: Rgb; blobs: Blob[] };

/** A sprite: a picture from the atlas (a cursor) or a click ring, in the frame's px. */
export interface Sprite {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Atlas cell (u0, v0, u1, v1), for a picture. */
  uv?: [number, number, number, number];
  alpha: number;
  ring?: boolean;
  /** The cursor's halo (drawn by the shader). */
  halo?: boolean;
}

export interface Scene {
  W: number;
  H: number;
  /** The recording's place in the frame (px) and its corner radius. */
  frame: { x: number; y: number; w: number; h: number; r: number };
  /** 0 … 1 */
  shadow: number;
  /** The part of the recording seen (0 … 1 of its size): the camera. */
  crop: { x: number; y: number; w: number; h: number };
  /** The same a moment before (the motion blur's shutter), and in how many steps to smear between. */
  cropBefore: { x: number; y: number; w: number; h: number };
  blurSteps: number;
  /** Screen px → the frame's own place (0 … 1), row by row: the 3D tilt's inverse homography. */
  hinv: number[];
  /** Parts of the recording hidden under a mosaic (0 … 1 of its size: x0, y0, x1, y1), at most 8. */
  blurs: Array<[number, number, number, number]>;
  sprites: Sprite[];
  /** Drawn with Canvas 2D over everything (the notes, the camera), W × H; none when nothing is there. */
  layer: ((g: OffscreenCanvasRenderingContext2D) => void) | null;
}

const MAIN = /* wgsl */ `
struct U {
  size: vec2f,
  mode: f32,
  shadow: f32,
  c0: vec4f,
  c1: vec4f,
  frame: vec4f,
  crop: vec4f,
  cover: vec4f,
  radius: f32,
  scale: f32,
  steps: f32,
  blurCount: f32,
  blobPos: array<vec4f, 4>,
  blobCol: array<vec4f, 4>,
  cropBefore: vec4f,
  hinv0: vec4f,
  hinv1: vec4f,
  hinv2: vec4f,
  blurs: array<vec4f, 8>,
};

// a hidden part: its point moved to the middle of its mosaic block (about 12 blocks across the part)
fn hide(rec: vec2f) -> vec2f {
  var p = rec;
  let n = i32(u.blurCount);
  for (var i = 0; i < 8; i++) {
    if (i >= n) { break; }
    let b = u.blurs[i];
    if (p.x >= b.x && p.x <= b.z && p.y >= b.y && p.y <= b.w) {
      let blk = max(b.zw - b.xy, vec2f(0.0001)) / 12.0;
      let s = max(blk.x, blk.y);
      p = b.xy + (floor((p - b.xy) / s) + 0.5) * s;
    }
  }
  return p;
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var bgTex: texture_2d<f32>;
@group(0) @binding(3) var vid: texture_external;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

// a little noise (±1.5 levels) so wide soft gradients show no bands
fn grain(p: vec2f) -> f32 {
  return (fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5) * (3.0 / 255.0);
}

fn rounded(p: vec2f, c: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p - c) - half + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = pos.xy;
  var col: vec3f;
  if (u.mode < 0.5) {
    col = u.c0.rgb;
  } else if (u.mode < 1.5) {
    // top-left to bottom-right, as the swatches
    let t = clamp(dot(p / u.size, vec2f(0.5, 0.5)), 0.0, 1.0);
    col = mix(u.c0.rgb, u.c1.rgb, t) + grain(p);
  } else if (u.mode < 2.5) {
    col = textureSampleLevel(bgTex, samp, p / u.size * u.cover.xy + u.cover.zw, 0.0).rgb;
  } else {
    // a mesh: soft patches of colour over the base, round whatever the frame's proportion
    let q = p / u.size;
    let aspect = u.size.x / u.size.y;
    col = u.c0.rgb;
    for (var i = 0; i < 4; i++) {
      let b = u.blobPos[i];
      if (b.z <= 0.0) { continue; }
      let d = (q - b.xy) * vec2f(aspect, 1.0);
      let w = exp(-dot(d, d) / (b.z * b.z));
      col = mix(col, u.blobCol[i].rgb, clamp(w, 0.0, 1.0));
    }
    col += grain(p);
  }
  let c = u.frame.xy + u.frame.zw * 0.5;
  let half = u.frame.zw * 0.5;
  // the screen point in the frame's own flat place (through the 3D tilt; plain when there is none)
  let pp = vec3f(p, 1.0);
  let hq = vec3f(dot(u.hinv0.xyz, pp), dot(u.hinv1.xyz, pp), dot(u.hinv2.xyz, pp));
  let raw = hq.xy / hq.z;
  let local = u.frame.xy + raw * u.frame.zw;
  let d = rounded(local, c, half, u.radius);
  let fw = max(fwidth(d), 0.001);
  // the shadow: the frame's rounded box, 18 px lower at 1080 p, blurred over 48 px
  if (u.shadow > 0.0) {
    let blur = 48.0 * u.scale;
    let ds = rounded(local - vec2f(0.0, 18.0 * u.scale), c, half, u.radius);
    let a = u.shadow * 0.75 * (1.0 - smoothstep(-blur * 0.4, blur, ds));
    col = mix(col, vec3f(0.0), a);
  }
  // the recording, through the camera, with a one-pixel soft edge
  let inside = clamp(0.5 - d / fw, 0.0, 1.0);
  let uv = clamp(raw, vec2f(0.0), vec2f(1.0));
  // the motion blur: the picture taken along the camera's way over the shutter (one step when it stands)
  let n = max(1, i32(u.steps));
  var v = vec3f(0.0);
  for (var i = 0; i < n; i++) {
    let k = (f32(i) + 0.5) / f32(n);
    let cr = mix(u.cropBefore, u.crop, k);
    v += textureSampleBaseClampToEdge(vid, samp, hide(cr.xy + uv * cr.zw)).rgb;
  }
  v = v / f32(n);
  col = mix(col, v, inside);
  return vec4f(col, 1.0);
}
`;

const SPRITES = /* wgsl */ `
struct S { size: vec2f, pad: vec2f };
@group(0) @binding(0) var<uniform> s: S;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var atlas: texture_2d<f32>;

struct In {
  @location(0) rect: vec4f,
  @location(1) uv: vec4f,
  @location(2) misc: vec4f,
};
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) local: vec2f,
  @location(2) misc: vec4f,
};

@vertex fn vs(@builtin(vertex_index) i: u32, inst: In) -> Out {
  var corners = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0));
  let k = corners[i];
  let px = inst.rect.xy + k * inst.rect.zw;
  var o: Out;
  o.pos = vec4f(px / s.size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  o.uv = mix(inst.uv.xy, inst.uv.zw, k);
  o.local = k * 2.0 - 1.0;
  o.misc = inst.misc;
  return o;
}

@fragment fn fs(o: Out) -> @location(0) vec4f {
  let alpha = o.misc.x;
  // sampled and measured before the branch (both need uniform control flow)
  let t = textureSample(atlas, samp, o.uv);
  let r = length(o.local);
  let aa = max(fwidth(r), 0.001);
  if (o.misc.y > 1.5) {
    // the cursor's halo: a soft apricot disc, 38 % at its middle (premultiplied)
    let a = (1.0 - smoothstep(0.35, 1.0, r)) * 0.38 * alpha;
    return vec4f(vec3f(0.878, 0.616, 0.412) * a, a);
  }
  if (o.misc.y > 0.5) {
    // a click ring: paper 18 % inside, a paper line at the edge (premultiplied)
    let fill = (1.0 - smoothstep(1.0 - aa, 1.0, r)) * 0.18;
    let line = smoothstep(0.86 - aa, 0.86, r) * (1.0 - smoothstep(1.0 - aa, 1.0, r)) * 0.9;
    let a = max(fill, line) * alpha;
    return vec4f(vec3f(0.929, 0.91, 0.882) * a, a);
  }
  return vec4f(t.rgb * t.a, t.a) * alpha;
}
`;

const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
export { hex };

/** The atlas: 1024 × 1024, cells of 128. */
export const ATLAS = 1024;
export const CELL = 128;

interface Parts {
  device: GPUDevice;
  format: GPUTextureFormat;
  main: GPURenderPipeline;
  sprites: GPURenderPipeline;
  sampler: GPUSampler;
  ubo: GPUBuffer;
  subo: GPUBuffer;
  inst: GPUBuffer;
  atlas: GPUTexture;
  bgTex: GPUTexture;
}

export class Renderer {
  readonly device: GPUDevice;
  readonly format: GPUTextureFormat;
  private main: GPURenderPipeline;
  private sprites: GPURenderPipeline;
  private sampler: GPUSampler;
  private ubo: GPUBuffer;
  private subo: GPUBuffer;
  private inst: GPUBuffer;
  private atlas: GPUTexture;
  private bgTex: GPUTexture;
  /** The 2D layer (scene.layer): its canvas, its texture, its one sprite. */
  private layerCanvas: OffscreenCanvas | null = null;
  private layerTex: GPUTexture | null = null;
  private layerInst: GPUBuffer;

  private constructor(p: Parts) {
    this.device = p.device;
    this.format = p.format;
    this.main = p.main;
    this.sprites = p.sprites;
    this.sampler = p.sampler;
    this.ubo = p.ubo;
    this.subo = p.subo;
    this.inst = p.inst;
    this.atlas = p.atlas;
    this.bgTex = p.bgTex;
    this.layerInst = p.device.createBuffer({ size: 48, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  }

  /** The 2D layer drawn and copied to its texture (made again when the size changes). */
  private paintLayer(sc: Scene): GPUTexture | null {
    if (!sc.layer) return null;
    const W = Math.max(1, Math.round(sc.W));
    const H = Math.max(1, Math.round(sc.H));
    if (!this.layerCanvas || this.layerCanvas.width !== W || this.layerCanvas.height !== H) {
      this.layerCanvas = new OffscreenCanvas(W, H);
      this.layerTex?.destroy();
      this.layerTex = this.device.createTexture({ size: [W, H], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    }
    const g = this.layerCanvas.getContext("2d");
    if (!g || !this.layerTex) return null;
    g.clearRect(0, 0, W, H);
    g.save();
    sc.layer(g);
    g.restore();
    this.device.queue.copyExternalImageToTexture({ source: this.layerCanvas }, { texture: this.layerTex, premultipliedAlpha: false }, [W, H]);
    return this.layerTex;
  }

  /** The GPU, or null when WebGPU is not here (an old video card or driver). */
  static async create(): Promise<Renderer | null> {
    const gpu = navigator.gpu;
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const format = gpu.getPreferredCanvasFormat();
    const blend = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };
    const mainMod = device.createShaderModule({ code: MAIN });
    const main = device.createRenderPipeline({ layout: "auto", vertex: { module: mainMod, entryPoint: "vs" }, fragment: { module: mainMod, entryPoint: "fs", targets: [{ format }] }, primitive: { topology: "triangle-list" } });
    const spMod = device.createShaderModule({ code: SPRITES });
    const sprites = device.createRenderPipeline({
      layout: "auto",
      vertex: {
        module: spMod,
        entryPoint: "vs",
        buffers: [
          {
            arrayStride: 48,
            stepMode: "instance",
            attributes: [
              { shaderLocation: 0, offset: 0, format: "float32x4" },
              { shaderLocation: 1, offset: 16, format: "float32x4" },
              { shaderLocation: 2, offset: 32, format: "float32x4" },
            ],
          },
        ],
      },
      fragment: { module: spMod, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-list" },
    });
    const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear" });
    const ubo = device.createBuffer({ size: 448, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const subo = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const inst = device.createBuffer({ size: 48 * 64, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    const atlas = device.createTexture({ size: [ATLAS, ATLAS], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    const bgTex = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    return new Renderer({ device, format, main, sprites, sampler, ubo, subo, inst, atlas, bgTex });
  }

  /** A canvas to draw into (the preview's, or the export's offscreen one). */
  attach(canvas: HTMLCanvasElement | OffscreenCanvas): GPUCanvasContext {
    const ctx = canvas.getContext("webgpu");
    if (!ctx) throw new Error("no WebGPU context");
    ctx.configure({ device: this.device, format: this.format, alphaMode: "opaque" });
    return ctx;
  }

  /** The cursors' atlas (a 1024 × 1024 picture with cells of 128). */
  setAtlas(source: ImageBitmap | OffscreenCanvas | HTMLCanvasElement): void {
    this.device.queue.copyExternalImageToTexture({ source }, { texture: this.atlas, premultipliedAlpha: false }, [Math.min(ATLAS, source.width), Math.min(ATLAS, source.height)]);
  }

  private bg: Bg = { kind: "color", c: [0.04, 0.04, 0.04] };

  setBackground(bg: Bg): void {
    this.bg = bg;
    if (bg.kind === "image") {
      this.bgTex.destroy();
      this.bgTex = this.device.createTexture({ size: [bg.bitmap.width, bg.bitmap.height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.device.queue.copyExternalImageToTexture({ source: bg.bitmap }, { texture: this.bgTex }, [bg.bitmap.width, bg.bitmap.height]);
    }
  }

  /** Draws `scene` with the frame `video` into `ctx`. */
  draw(ctx: GPUCanvasContext, video: HTMLVideoElement | VideoFrame, sc: Scene): void {
    const d = this.device;
    const bg = this.bg;
    const u = new Float32Array(112);
    u.set([sc.W, sc.H, bg.kind === "color" ? 0 : bg.kind === "gradient" ? 1 : bg.kind === "image" ? 2 : 3, sc.shadow], 0);
    const c0 = bg.kind === "color" ? bg.c : bg.kind === "gradient" ? bg.a : bg.kind === "mesh" ? bg.base : [0, 0, 0];
    const c1 = bg.kind === "gradient" ? bg.b : c0;
    u.set([...c0, 1], 4);
    u.set([...c1, 1], 8);
    u.set([sc.frame.x, sc.frame.y, sc.frame.w, sc.frame.h], 12);
    u.set([sc.crop.x, sc.crop.y, sc.crop.w, sc.crop.h], 16);
    if (bg.kind === "image") {
      // cover: the picture fills the frame, centred, cut where it is longer
      const s = Math.max(sc.W / bg.bitmap.width, sc.H / bg.bitmap.height);
      const sx = sc.W / (bg.bitmap.width * s);
      const sy = sc.H / (bg.bitmap.height * s);
      u.set([sx, sy, (1 - sx) / 2, (1 - sy) / 2], 20);
    } else u.set([1, 1, 0, 0], 20);
    u.set([sc.frame.r, sc.H / 1080, sc.blurSteps, Math.min(8, sc.blurs.length)], 24);
    sc.blurs.slice(0, 8).forEach((b, i) => u.set(b, 76 + i * 4));
    u.set([sc.cropBefore.x, sc.cropBefore.y, sc.cropBefore.w, sc.cropBefore.h], 60);
    const hi = sc.hinv;
    u.set([hi[0], hi[1], hi[2], 0], 64);
    u.set([hi[3], hi[4], hi[5], 0], 68);
    u.set([hi[6], hi[7], hi[8], 0], 72);
    if (bg.kind === "mesh") {
      bg.blobs.slice(0, 4).forEach((b, i) => {
        u.set([b.x, b.y, b.r, 0], 28 + i * 4);
        u.set([...b.c, 1], 44 + i * 4);
      });
    }
    d.queue.writeBuffer(this.ubo, 0, u);
    const ext = d.importExternalTexture({ source: video });
    const group = d.createBindGroup({
      layout: this.main.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ubo } },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: this.bgTex.createView() },
        { binding: 3, resource: ext },
      ],
    });
    const layerTex = this.paintLayer(sc);
    d.queue.writeBuffer(this.subo, 0, new Float32Array([sc.W, sc.H, 0, 0]));
    const enc = d.createCommandEncoder();
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    pass.setPipeline(this.main);
    pass.setBindGroup(0, group);
    pass.draw(3);
    const n = Math.min(64, sc.sprites.length);
    if (n) {
      const data = new Float32Array(n * 12);
      sc.sprites.slice(0, n).forEach((sp, i) => {
        data.set([sp.x, sp.y, sp.w, sp.h, ...(sp.uv ?? [0, 0, 0, 0]), sp.alpha, sp.halo ? 2 : sp.ring ? 1 : 0, 0, 0], i * 12);
      });
      d.queue.writeBuffer(this.inst, 0, data);
      const sg = d.createBindGroup({
        layout: this.sprites.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.subo } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: this.atlas.createView() },
        ],
      });
      pass.setPipeline(this.sprites);
      pass.setBindGroup(0, sg);
      pass.setVertexBuffer(0, this.inst);
      pass.draw(6, n);
    }
    if (layerTex) {
      // the layer: one sprite over the whole frame
      d.queue.writeBuffer(this.layerInst, 0, new Float32Array([0, 0, sc.W, sc.H, 0, 0, 1, 1, 1, 0, 0, 0]));
      const lg = d.createBindGroup({
        layout: this.sprites.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.subo } },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: layerTex.createView() },
        ],
      });
      pass.setPipeline(this.sprites);
      pass.setBindGroup(0, lg);
      pass.setVertexBuffer(0, this.layerInst);
      pass.draw(6, 1);
    }
    pass.end();
    d.queue.submit([enc.finish()]);
  }
}
