/**
 * The part of WebGPU the editor uses, typed here so no types package is needed (TypeScript's DOM types
 * do not carry WebGPU yet). Loose on purpose: descriptors are plain objects.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

interface GPUAdapterInfo {
  vendor: string;
  architecture: string;
  description: string;
}

interface GPUAdapter {
  readonly features: ReadonlySet<string>;
  readonly limits: { maxTextureDimension2D: number };
  readonly info?: GPUAdapterInfo;
  requestDevice(desc?: any): Promise<GPUDevice>;
}

interface GPU {
  requestAdapter(opts?: { powerPreference?: "high-performance" | "low-power" }): Promise<GPUAdapter | null>;
  getPreferredCanvasFormat(): GPUTextureFormat;
}

type GPUTextureFormat = string;
type GPUBufferUsageFlags = number;

interface GPUObject {
  label?: string;
}
interface GPUBuffer extends GPUObject {
  destroy(): void;
}
interface GPUTexture extends GPUObject {
  createView(desc?: any): GPUTextureView;
  destroy(): void;
  readonly width: number;
  readonly height: number;
}
type GPUTextureView = GPUObject;
type GPUSampler = GPUObject;
type GPUExternalTexture = GPUObject;
type GPUBindGroup = GPUObject;
interface GPUBindGroupLayout extends GPUObject {}
interface GPURenderPipeline extends GPUObject {
  getBindGroupLayout(index: number): GPUBindGroupLayout;
}
type GPUShaderModule = GPUObject;
interface GPUCommandBuffer extends GPUObject {}

interface GPURenderPassEncoder {
  setPipeline(p: GPURenderPipeline): void;
  setBindGroup(index: number, g: GPUBindGroup): void;
  setVertexBuffer(slot: number, b: GPUBuffer): void;
  draw(vertexCount: number, instanceCount?: number): void;
  end(): void;
}

interface GPUCommandEncoder {
  beginRenderPass(desc: any): GPURenderPassEncoder;
  copyTextureToBuffer(src: any, dst: any, size: any): void;
  finish(): GPUCommandBuffer;
}

interface GPUQueue {
  writeBuffer(b: GPUBuffer, offset: number, data: BufferSource | ArrayBufferView): void;
  writeTexture(dst: any, data: BufferSource | ArrayBufferView, layout: any, size: any): void;
  copyExternalImageToTexture(src: any, dst: any, size: any): void;
  submit(cmds: GPUCommandBuffer[]): void;
  onSubmittedWorkDone(): Promise<void>;
}

interface GPUDevice extends EventTarget {
  readonly queue: GPUQueue;
  readonly lost: Promise<{ reason: string; message: string }>;
  createBuffer(desc: { size: number; usage: GPUBufferUsageFlags; mappedAtCreation?: boolean }): GPUBuffer;
  createTexture(desc: any): GPUTexture;
  createSampler(desc?: any): GPUSampler;
  createShaderModule(desc: { code: string }): GPUShaderModule;
  createRenderPipeline(desc: any): GPURenderPipeline;
  createBindGroup(desc: any): GPUBindGroup;
  createCommandEncoder(): GPUCommandEncoder;
  importExternalTexture(desc: { source: HTMLVideoElement | VideoFrame }): GPUExternalTexture;
  destroy(): void;
}

interface GPUCanvasContext {
  configure(desc: { device: GPUDevice; format: GPUTextureFormat; alphaMode?: "opaque" | "premultiplied" }): void;
  getCurrentTexture(): GPUTexture;
}

interface Navigator {
  readonly gpu?: GPU;
}

interface HTMLCanvasElement {
  getContext(id: "webgpu"): GPUCanvasContext | null;
}

interface OffscreenCanvas {
  getContext(id: "webgpu"): GPUCanvasContext | null;
}

declare const GPUBufferUsage: { readonly UNIFORM: number; readonly COPY_DST: number; readonly VERTEX: number; readonly MAP_READ: number; readonly COPY_SRC: number; readonly STORAGE: number };
declare const GPUTextureUsage: { readonly TEXTURE_BINDING: number; readonly COPY_DST: number; readonly RENDER_ATTACHMENT: number; readonly COPY_SRC: number };
