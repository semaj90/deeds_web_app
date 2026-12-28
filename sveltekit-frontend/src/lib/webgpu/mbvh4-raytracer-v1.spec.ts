// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertMbvh4SupportedDepth, buildMbvh4FromTriangles, type Vec3 } from './mbvh4-accelerator.js';
import {
  RENDER_LIMITS,
  createDemoRoomScene,
  createRng,
  createRtScene,
  raycastBruteForce,
  raycastBvh,
  renderScene,
  toRgbaBytes,
  type RtScene,
  type RtTriangle,
} from './mbvh4-raytracer-v1.js';
import { Mbvh4WebGpuEngine, batchTraverseMbvh4Cpu } from './mbvh4-webgpu-engine.js';
import { WebGPUInit } from './webgpu-init.js';

const materials = [{ albedo: [0.5, 0.5, 0.5] as Vec3 }];

function randomScene(count: number, seed: number, flat = false): RtScene {
  const random = createRng(seed);
  const point = (centre: Vec3): Vec3 => [
    centre[0] + random() * 2 - 1,
    centre[1] + random() * 2 - 1,
    flat ? centre[2] : centre[2] + random() * 2 - 1,
  ];
  const triangles: RtTriangle[] = Array.from({ length: count }, () => {
    const centre: Vec3 = [
      random() * 10 - 5,
      random() * 10 - 5,
      flat ? Math.floor(random() * 5) - 2 : random() * 10 - 5,
    ];
    return { a: point(centre), b: point(centre), c: point(centre), material: 0 };
  });
  return createRtScene(triangles, materials);
}

/** Aims most rays at real triangles; every fourth ray is axis aligned. */
function compareRays(scene: RtScene, seed: number, rays: number): number {
  const random = createRng(seed);
  const count = scene.materialIds.length;
  let hits = 0;
  for (let i = 0; i < rays; i++) {
    const target = Math.floor(random() * count) * 9;
    const aim: Vec3 = [0, 1, 2].map(
      (axis) =>
        (scene.positions[target + axis]! +
          scene.positions[target + 3 + axis]! +
          scene.positions[target + 6 + axis]!) /
        3
    ) as unknown as Vec3;
    let origin: Vec3 = [random() * 24 - 12, random() * 24 - 12, random() * 24 - 12];
    let dir: Vec3 = [aim[0] - origin[0], aim[1] - origin[1], aim[2] - origin[2]];
    if (i % 4 === 0) {
      const axis = i % 3;
      origin = [aim[0], aim[1], aim[2]];
      const moved = [...origin];
      moved[axis] = -20;
      origin = moved as unknown as Vec3;
      dir = [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0];
    }
    const expected = raycastBruteForce(scene, origin, dir);
    expect(raycastBvh(scene, origin, dir)).toEqual(expected);
    if (expected) hits++;
  }
  return hits;
}

describe('MBVH4 triangle builder', () => {
  it('builds a valid tree holding each triangle exactly once', () => {
    for (const count of [1, 4, 5, 17, 333]) {
      const scene = randomScene(count, count);
      assertMbvh4SupportedDepth(scene.nodes);
      const leaves: number[] = [];
      for (const node of scene.nodes) {
        node.childIndices.forEach((child, lane) => {
          if (node.validChildMask & (1 << lane) && child < 0) leaves.push(~child);
        });
      }
      expect(leaves.sort((a, b) => a - b)).toEqual(Array.from({ length: count }, (_, i) => i));
    }
  });

  it('rejects malformed and non-finite input', () => {
    expect(buildMbvh4FromTriangles([])).toEqual([]);
    expect(() => buildMbvh4FromTriangles([0, 0, 0])).toThrow(/SOUP_LENGTH/);
    expect(() => buildMbvh4FromTriangles([0, 0, 0, 1, 0, 0, 0, Number.NaN, 0])).toThrow(/NON_FINITE/);
  });
});

describe('BVH hits equal brute-force hits', () => {
  it.each([1, 3, 4, 5, 16, 17, 64, 500])('random soup of %i triangles', (count) => {
    expect(compareRays(randomScene(count, 100 + count), 7, 400)).toBeGreaterThan(100);
  });

  it('flat axis-aligned triangles (zero-thickness boxes)', () => {
    expect(compareRays(randomScene(200, 9, true), 11, 600)).toBeGreaterThan(150);
  });

  it('coincident triangles resolve to the lowest index', () => {
    const tri: RtTriangle = { a: [-1, -1, 0], b: [1, -1, 0], c: [0, 1, 0], material: 0 };
    const scene = createRtScene(Array.from({ length: 9 }, () => tri), materials);
    expect(raycastBvh(scene, [0, 0, 5], [0, 0, -1])).toEqual({ triangle: 0, t: 5 });
  });

  it('honours tMin and tMax and returns null on a miss', () => {
    const scene = createRtScene([{ a: [-1, -1, 0], b: [1, -1, 0], c: [0, 1, 0], material: 0 }], materials);
    expect(raycastBvh(scene, [0, 0, 5], [0, 0, -1], 0, 4)).toBeNull();
    expect(raycastBvh(scene, [0, 0, 5], [0, 0, -1], 6)).toBeNull();
    expect(raycastBvh(scene, [0, 0, 5], [0, 0, 1])).toBeNull();
    expect(raycastBvh(createRtScene([], materials), [0, 0, 5], [0, 0, -1])).toBeNull();
  });
});

describe('CPU renderer', () => {
  const { scene, camera } = createDemoRoomScene();
  const base = { mode: 'pathtrace', width: 24, height: 18, samples: 4, maxBounces: 3 } as const;

  it('is deterministic for a seed and changes with the seed', async () => {
    const first = await renderScene(scene, camera, { ...base, seed: 5 });
    const second = await renderScene(scene, camera, { ...base, seed: 5 });
    const other = await renderScene(scene, camera, { ...base, seed: 6 });
    expect(second.pixels).toEqual(first.pixels);
    expect(other.pixels).not.toEqual(first.pixels);
    expect(first.pixels.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    expect(first.pixels.some((v) => v > 0.1)).toBe(true);
  });

  it('raytrace mode renders a non-uniform opaque image with one sample', async () => {
    const result = await renderScene(scene, camera, { ...base, mode: 'raytrace' });
    expect(result.samples).toBe(1);
    const bytes = toRgbaBytes(result.pixels);
    expect(bytes).toHaveLength(24 * 18 * 4);
    expect(new Set(bytes.filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(4);
    expect(bytes[3]).toBe(255);
  });

  it('caps samples and bounces and rejects oversized images', async () => {
    const result = await renderScene(scene, camera, {
      ...base,
      width: 2,
      height: 2,
      samples: 1e9,
      maxBounces: 1e9,
    });
    expect(result.samples).toBe(RENDER_LIMITS.maxSamples);
    expect(result.maxBounces).toBe(RENDER_LIMITS.maxBounces);
    await expect(renderScene(scene, camera, { ...base, width: 4096 })).rejects.toThrow(/RT_INVALID_SIZE/);
    await expect(renderScene(scene, camera, { ...base, height: 0 })).rejects.toThrow(/RT_INVALID_SIZE/);
  });

  it('stops on abort, before the first row and mid-render', async () => {
    const early = new AbortController();
    early.abort();
    await expect(renderScene(scene, camera, { ...base, signal: early.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });

    const later = new AbortController();
    const rows: number[] = [];
    await expect(
      renderScene(scene, camera, {
        ...base,
        signal: later.signal,
        onRow: (row) => {
          rows.push(row);
          if (row === 2) later.abort();
        },
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(rows).toEqual([1, 2]);
  });
});

describe('MBVH4 WGSL kernel (static checks only, not a GPU compile)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not use the reserved identifier `meta`', () => {
    for (const file of ['shaders/mbvh4_traversal.wgsl', 'mbvh4-webgpu-engine.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source).not.toMatch(/\bmeta: vec4|\.meta\./);
    }
  });

  it('falls back to CPU when pipeline validation fails instead of returning zeros', async () => {
    const destroy = vi.fn();
    const device = {
      createBuffer: () => ({ destroy }),
      queue: { writeBuffer: vi.fn(), submit: vi.fn() },
      pushErrorScope: vi.fn(),
      popErrorScope: async () => ({ message: 'fake validation error' }),
      createShaderModule: () => ({}),
      createComputePipeline: () => ({}),
    };
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('GPUBufferUsage', { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, MAP_READ: 8 });
    vi.spyOn(WebGPUInit, 'getInstance').mockReturnValue({
      initialize: async () => ({ hasWebGPU: true }),
      getDevice: () => device,
    } as unknown as WebGPUInit);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const nodes = createDemoRoomScene().scene.nodes;
    const rays = [{ origin: [0, 1, 5] as Vec3, tMin: 0, dir: [0, 0, -1] as Vec3, tMax: 100 }];
    const hits = await Mbvh4WebGpuEngine.getInstance().traverseRays(nodes, rays);

    expect(hits).toEqual(batchTraverseMbvh4Cpu(nodes, rays));
    expect(String(warn.mock.calls[0]?.[1])).toContain('MBVH4_PIPELINE_INVALID');
    expect(destroy).not.toHaveBeenCalled(); // no buffers before a valid pipeline
    expect(device.queue.submit).not.toHaveBeenCalled();
  });
});
