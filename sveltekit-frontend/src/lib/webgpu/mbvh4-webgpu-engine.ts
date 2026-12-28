/**
 * mbvh4-webgpu-engine.ts
 *
 * WebGPU Hardware Accelerator for 4-Wide Quad BVH (MBVH4 / QBVH).
 * Dispatches parallel WGSL compute shaders for high-throughput ray-box slab intersection
 * and stackless nibble-bitmask hierarchy traversal.
 *
 * `traverseRays` picks leaf boxes; `traceTriangles` intersects the triangles in the leaves.
 *
 * Backs:
 *   1. 3D Courtroom evidence & character picking (courtroom-scene.svelte.ts)
 *   2. N64 4KB Texture LOD promotion (N64TextureLODSystem.ts)
 *
 * Transparently falls back to CPU stackless bitstack traversal (traverseMbvh4Stackless)
 * when WebGPU is unavailable or execution occurs in a Node/SSR environment.
 */

import {
  MBVH4_NODE_STRIDE_BYTES,
  assertMbvh4SupportedDepth,
  packMbvh4Nodes,
  traverseMbvh4Stackless,
  type MBVH4NodeInput,
  type Mbvh4TraversalResult,
  type Vec3,
} from './mbvh4-accelerator.js';
import { raycastBvh, type RtHit, type RtScene } from './mbvh4-raytracer-v1.js';
import { ShaderCacheManager } from './shader-cache-manager.js';
import traversalWgsl from './shaders/mbvh4_traversal.wgsl?raw';
import { WebGPUInit } from './webgpu-init.js';

export interface RayQueryInput {
  origin: Vec3;
  tMin: number;
  dir: Vec3;
  tMax: number;
}

export interface Mbvh4GpuHitResult {
  hitLeafId: number;
  closestT: number;
  promotedLodTier: number;
  nodesVisited: number;
}

/**
 * Packs ray queries into std430 / WebGPU storage buffer format (32 bytes per ray):
 * [origin.x, origin.y, origin.z, tMin, invDir.x, invDir.y, invDir.z, tMax]
 */
export function packRayQueries(rays: readonly RayQueryInput[]): Float32Array {
  const numRays = rays.length;
  const out = new Float32Array(numRays * 8);

  for (let i = 0; i < numRays; i++) {
    const r = rays[i];
    const offset = i * 8;
    out[offset + 0] = r.origin[0];
    out[offset + 1] = r.origin[1];
    out[offset + 2] = r.origin[2];
    out[offset + 3] = r.tMin;

    out[offset + 4] = r.dir[0] !== 0 ? 1.0 / r.dir[0] : 1e30;
    out[offset + 5] = r.dir[1] !== 0 ? 1.0 / r.dir[1] : 1e30;
    out[offset + 6] = r.dir[2] !== 0 ? 1.0 / r.dir[2] : 1e30;
    out[offset + 7] = r.tMax;
  }

  return out;
}

/**
 * Executes batch MBVH4 traversal on CPU as reference and fallback.
 */
export function batchTraverseMbvh4Cpu(
  nodes: readonly MBVH4NodeInput[],
  rays: readonly RayQueryInput[]
): Mbvh4GpuHitResult[] {
  return rays.map((ray) => {
    const res: Mbvh4TraversalResult = traverseMbvh4Stackless(
      nodes,
      ray.origin,
      ray.dir,
      ray.tMin,
      ray.tMax
    );
    return {
      hitLeafId: res.hitLeafId,
      closestT: res.closestT,
      promotedLodTier: res.promotedLodTier,
      nodesVisited: res.nodesVisited,
    };
  });
}

export interface Mbvh4TriangleTrace {
  backend: 'webgpu' | 'cpu';
  /** Why the CPU ran instead of the GPU; `null` on the GPU path. */
  fallbackReason: string | null;
  /** One entry per ray, `null` on a miss. */
  hits: (RtHit | null)[];
}

/** Longest `dispatchWorkgroups` dimension WebGPU guarantees, times the workgroup size. */
const MAX_RAYS_PER_DISPATCH = 65_535 * 64;

/**
 * Packs a triangle soup (9 numbers per triangle) as `struct Triangle`: v0, e1, e2 (48 bytes).
 * Edges are subtracted here in f64, before the values are rounded to f32.
 */
export function packTriangles(positions: ArrayLike<number>): Float32Array<ArrayBuffer> {
  const count = positions.length / 9;
  const out = new Float32Array(count * 12);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const v0 = positions[i * 9 + axis]!;
      out[i * 12 + axis] = v0;
      out[i * 12 + 4 + axis] = positions[i * 9 + 3 + axis]! - v0;
      out[i * 12 + 8 + axis] = positions[i * 9 + 6 + axis]! - v0;
    }
  }
  return out;
}

export class Mbvh4WebGpuEngine {
  private static instance: Mbvh4WebGpuEngine | null = null;
  private device: GPUDevice | null = null;
  private isAvailable: boolean = false;
  private pipeline: GPUComputePipeline | null = null;

  private constructor() {}

  static getInstance(): Mbvh4WebGpuEngine {
    if (!Mbvh4WebGpuEngine.instance) {
      Mbvh4WebGpuEngine.instance = new Mbvh4WebGpuEngine();
    }
    return Mbvh4WebGpuEngine.instance;
  }

  async init(): Promise<boolean> {
    if (this.device) return true;

    try {
      if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
        this.isAvailable = false;
        return false;
      }

      const initSystem = WebGPUInit.getInstance();
      const capabilities = await initSystem.initialize();
      this.device = initSystem.getDevice();
      this.isAvailable = capabilities.hasWebGPU && this.device !== null;
      return this.isAvailable;
    } catch {
      this.isAvailable = false;
      return false;
    }
  }

  async traverseRays(
    nodes: readonly MBVH4NodeInput[],
    rays: readonly RayQueryInput[]
  ): Promise<Mbvh4GpuHitResult[]> {
    if (rays.length === 0 || nodes.length === 0) {
      return [];
    }

    assertMbvh4SupportedDepth(nodes);

    const hasGpu = await this.init();
    if (!hasGpu || !this.device) {
      return batchTraverseMbvh4Cpu(nodes, rays);
    }

    try {
      return await this.dispatchWebGpu(nodes, rays);
    } catch (err) {
      console.warn('WebGPU MBVH4 dispatch failed, falling back to CPU:', err);
      return batchTraverseMbvh4Cpu(nodes, rays);
    }
  }

  /**
   * Closest triangle per ray. Runs the WGSL kernel when it can, otherwise the CPU reference
   * (`raycastBvh`); `backend` says which one produced the hits.
   */
  async traceTriangles(
    scene: Pick<RtScene, 'positions' | 'materialIds' | 'nodes' | 'materials'>,
    rays: readonly RayQueryInput[]
  ): Promise<Mbvh4TriangleTrace> {
    const cpu = (reason: string): Mbvh4TriangleTrace => ({
      backend: 'cpu',
      fallbackReason: reason,
      hits: rays.map((ray) => raycastBvh(scene, ray.origin, ray.dir, ray.tMin, ray.tMax)),
    });

    if (rays.length === 0 || scene.nodes.length === 0) return cpu('nothing to dispatch');
    assertMbvh4SupportedDepth(scene.nodes);
    if (!(await this.init()) || !this.device) return cpu('WebGPU is unavailable');

    try {
      const results = await this.dispatchWebGpu(scene.nodes, rays, scene.positions);
      return {
        backend: 'webgpu',
        fallbackReason: null,
        hits: results.map((r) => (r.hitLeafId < 0 ? null : { triangle: r.hitLeafId, t: r.closestT })),
      };
    } catch (err) {
      console.warn('WebGPU MBVH4 dispatch failed, falling back to CPU:', err);
      return cpu(err instanceof Error ? err.message : String(err));
    }
  }

  private async getPipeline(device: GPUDevice): Promise<GPUComputePipeline> {
    if (this.pipeline) return this.pipeline;

    // One manager per device: its cached modules die with the device.
    const cache = new ShaderCacheManager();
    await cache.initialize(device);
    // WebGPU reports a bad shader/pipeline asynchronously instead of throwing; without this
    // scope the dispatch is a no-op and the zero-filled staging buffer reads as hits.
    device.pushErrorScope('validation');
    const compiling = cache.getShader('mbvh4_traversal', traversalWgsl, {
      type: 'compute',
      entryPoint: 'main',
    });
    const scope = device.popErrorScope();
    const [compiled, error] = await Promise.all([compiling, scope]);
    if (error) throw new Error(`MBVH4_PIPELINE_INVALID:${error.message}`);
    this.pipeline = compiled.pipeline as GPUComputePipeline;
    return this.pipeline;
  }

  /** With `positions`, leaf ids are triangle indices; without, a leaf hit is its box entry. */
  private async dispatchWebGpu(
    nodes: readonly MBVH4NodeInput[],
    rays: readonly RayQueryInput[],
    positions?: ArrayLike<number>
  ): Promise<Mbvh4GpuHitResult[]> {
    const device = this.device!;
    const numRays = rays.length;
    if (numRays > MAX_RAYS_PER_DISPATCH) throw new RangeError(`MBVH4_TOO_MANY_RAYS:${numRays}`);
    const pipeline = await this.getPipeline(device);

    const buffers: GPUBuffer[] = [];
    const createBuffer = (size: number, usage: GPUBufferUsageFlags): GPUBuffer => {
      const buffer = device.createBuffer({ size, usage });
      buffers.push(buffer);
      return buffer;
    };
    const upload = (data: ArrayBuffer, usage: GPUBufferUsageFlags): GPUBuffer => {
      const buffer = createBuffer(data.byteLength, usage | GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };

    try {
      const directions = new Float32Array(numRays * 4);
      rays.forEach((ray, i) => directions.set(ray.dir, i * 4));
      // Box mode still needs a bound triangle; one zeroed record satisfies the layout.
      const triangleData = positions ? packTriangles(positions) : new Float32Array(12);

      // Results: 16 bytes per ray (hit_leaf_id, closest_t, promoted_lod_tier, nodes_visited).
      const resultByteLength = numRays * 16;

      device.pushErrorScope('validation');
      const inputs = [
        upload(packMbvh4Nodes(nodes), GPUBufferUsage.STORAGE),
        upload(packRayQueries(rays).buffer as ArrayBuffer, GPUBufferUsage.STORAGE),
        createBuffer(resultByteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC),
        upload(triangleData.buffer, GPUBufferUsage.STORAGE),
        upload(directions.buffer, GPUBufferUsage.STORAGE),
        upload(new Uint32Array([positions ? 1 : 0, 0, 0, 0]).buffer, GPUBufferUsage.UNIFORM),
      ];
      const stagingBuffer = createBuffer(
        resultByteLength,
        GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST
      );

      const bindGroup = device.createBindGroup({
        label: 'mbvh4_bind_group',
        layout: pipeline.getBindGroupLayout(0),
        entries: inputs.map((buffer, binding) => ({ binding, resource: { buffer } })),
      });

      const commandEncoder = device.createCommandEncoder();
      const passEncoder = commandEncoder.beginComputePass();
      passEncoder.setPipeline(pipeline);
      passEncoder.setBindGroup(0, bindGroup);
      passEncoder.dispatchWorkgroups(Math.ceil(numRays / 64));
      passEncoder.end();
      commandEncoder.copyBufferToBuffer(inputs[2]!, 0, stagingBuffer, 0, resultByteLength);
      device.queue.submit([commandEncoder.finish()]);
      const error = await device.popErrorScope();
      if (error) throw new Error(`MBVH4_DISPATCH_INVALID:${error.message}`);

      await stagingBuffer.mapAsync(GPUMapMode.READ);
      const copy = stagingBuffer.getMappedRange().slice(0);
      stagingBuffer.unmap();

      const intView = new Int32Array(copy);
      const floatView = new Float32Array(copy);
      const uintView = new Uint32Array(copy);
      return rays.map((_, i) => ({
        hitLeafId: intView[i * 4]!,
        closestT: floatView[i * 4 + 1]!,
        promotedLodTier: uintView[i * 4 + 2]!,
        nodesVisited: uintView[i * 4 + 3]!,
      }));
    } finally {
      for (const buffer of buffers) buffer.destroy();
    }
  }
}
