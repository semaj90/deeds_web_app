/**
 * CPU reference raytracer and bounded path tracer over the MBVH4 owner (`mbvh4-accelerator.ts`).
 *
 * Output is a derived, demonstrative render: nothing here reads or writes evidence data.
 * Rendering is deterministic: each (seed, pixel, sample) has its own random stream.
 */

import {
  assertMbvh4SupportedDepth,
  buildMbvh4FromTriangles,
  traverseMbvh4Leaves,
  type MBVH4NodeInput,
  type Vec3,
} from './mbvh4-accelerator.js';

export const RECONSTRUCTION_LABEL = 'Demonstrative reconstruction — not original footage';

export const RENDER_LIMITS = {
  maxWidth: 480,
  maxHeight: 360,
  maxSamples: 64,
  maxBounces: 8,
  maxTriangles: 20_000,
} as const;

export interface RtMaterial {
  albedo: Vec3;
  emission?: Vec3;
}

export interface RtTriangle {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  material: number;
}

export interface RtScene {
  positions: Float64Array;
  materialIds: Uint32Array;
  materials: readonly RtMaterial[];
  nodes: readonly MBVH4NodeInput[];
}

export interface RtHit {
  triangle: number;
  t: number;
}

export interface RtCamera {
  position: Vec3;
  target: Vec3;
  verticalFovDegrees: number;
}

export interface RenderOptions {
  mode: 'raytrace' | 'pathtrace';
  width: number;
  height: number;
  /** Path tracing only; clamped to 1..maxSamples. */
  samples?: number;
  /** Path tracing only: scattering events per path, clamped to 0..maxBounces. */
  maxBounces?: number;
  seed?: number;
  sky?: Vec3;
  /** Raytrace mode only: direction towards the light. */
  lightDirection?: Vec3;
  /**
   * Raytrace mode only: precomputed hits of the `primaryRays` of this camera and size, row-major.
   * Shading and shadow rays still run here on the CPU.
   */
  primaryHits?: readonly (RtHit | null)[];
  signal?: AbortSignal;
  onRow?: (completedRows: number, pixels: Float32Array) => void;
}

export interface RenderResult {
  width: number;
  height: number;
  samples: number;
  maxBounces: number;
  /** Linear RGB, row-major, top row first. */
  pixels: Float32Array;
}

const EPSILON = 1e-6;
const SURFACE_OFFSET = 1e-5;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: Vec3): Vec3 => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

export function createRtScene(
  triangles: readonly RtTriangle[],
  materials: readonly RtMaterial[]
): RtScene {
  if (triangles.length > RENDER_LIMITS.maxTriangles) {
    throw new RangeError(`RT_TOO_MANY_TRIANGLES:${triangles.length}`);
  }
  const positions = new Float64Array(triangles.length * 9);
  const materialIds = new Uint32Array(triangles.length);
  triangles.forEach((triangle, i) => {
    if (!materials[triangle.material]) throw new RangeError(`RT_UNKNOWN_MATERIAL:${triangle.material}`);
    positions.set([...triangle.a, ...triangle.b, ...triangle.c], i * 9);
    materialIds[i] = triangle.material;
  });
  const nodes = buildMbvh4FromTriangles(positions);
  assertMbvh4SupportedDepth(nodes);
  return { positions, materialIds, materials, nodes };
}

/** Double-sided Moller-Trumbore. Returns the distance, or Infinity on a miss. */
export function intersectTriangle(
  positions: ArrayLike<number>,
  triangle: number,
  origin: Vec3,
  dir: Vec3,
  tMin: number,
  tMax: number
): number {
  const o = triangle * 9;
  const ax = positions[o]!;
  const ay = positions[o + 1]!;
  const az = positions[o + 2]!;
  const e1: Vec3 = [positions[o + 3]! - ax, positions[o + 4]! - ay, positions[o + 5]! - az];
  const e2: Vec3 = [positions[o + 6]! - ax, positions[o + 7]! - ay, positions[o + 8]! - az];
  const p = cross(dir, e2);
  const det = dot(e1, p);
  if (Math.abs(det) < 1e-12) return Infinity;
  const inv = 1 / det;
  const s: Vec3 = [origin[0] - ax, origin[1] - ay, origin[2] - az];
  const u = dot(s, p) * inv;
  if (u < -EPSILON || u > 1 + EPSILON) return Infinity;
  const q = cross(s, e1);
  const v = dot(dir, q) * inv;
  if (v < -EPSILON || u + v > 1 + EPSILON) return Infinity;
  const t = dot(e2, q) * inv;
  return t >= tMin && t <= tMax ? t : Infinity;
}

/** Oracle for the BVH path. Equal distances resolve to the lowest triangle index. */
export function raycastBruteForce(
  scene: RtScene,
  origin: Vec3,
  dir: Vec3,
  tMin = 0,
  tMax = Infinity
): RtHit | null {
  let best = -1;
  let bestT = tMax;
  for (let i = 0; i < scene.materialIds.length; i++) {
    const t = intersectTriangle(scene.positions, i, origin, dir, tMin, bestT);
    if (t !== Infinity && (best < 0 || t < bestT)) {
      best = i;
      bestT = t;
    }
  }
  return best < 0 ? null : { triangle: best, t: bestT };
}

export function raycastBvh(
  scene: RtScene,
  origin: Vec3,
  dir: Vec3,
  tMin = 0,
  tMax = Infinity
): RtHit | null {
  let best = -1;
  let bestT = tMax;
  traverseMbvh4Leaves(scene.nodes, origin, dir, tMin, tMax, (leafId) => {
    const t = intersectTriangle(scene.positions, leafId, origin, dir, tMin, bestT);
    if (t !== Infinity && (best < 0 || t < bestT || leafId < best)) {
      best = leafId;
      bestT = t;
    }
    return bestT;
  });
  return best < 0 ? null : { triangle: best, t: bestT };
}

/** mulberry32: small seeded generator returning [0, 1). */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), z | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

function streamSeed(seed: number, x: number, y: number, sample: number): number {
  let h = seed >>> 0;
  for (const value of [x, y, sample]) {
    h = Math.imul(h ^ (value + 0x9e3779b9), 0x85ebca6b) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
  }
  return h;
}

/** Geometric normal of a triangle, flipped to face the incoming ray. */
function facingNormal(scene: RtScene, triangle: number, dir: Vec3): Vec3 {
  const p = scene.positions;
  const o = triangle * 9;
  const a: Vec3 = [p[o]!, p[o + 1]!, p[o + 2]!];
  const n = normalize(
    cross(sub([p[o + 3]!, p[o + 4]!, p[o + 5]!], a), sub([p[o + 6]!, p[o + 7]!, p[o + 8]!], a))
  );
  return dot(n, dir) > 0 ? [-n[0], -n[1], -n[2]] : n;
}

function offsetPoint(origin: Vec3, dir: Vec3, t: number, normal: Vec3): Vec3 {
  return [
    origin[0] + dir[0] * t + normal[0] * SURFACE_OFFSET,
    origin[1] + dir[1] * t + normal[1] * SURFACE_OFFSET,
    origin[2] + dir[2] * t + normal[2] * SURFACE_OFFSET,
  ];
}

/** Cosine-weighted direction in the hemisphere around `normal`. */
function sampleHemisphere(normal: Vec3, random: () => number): Vec3 {
  const r1 = random();
  const phi = 2 * Math.PI * random();
  const radius = Math.sqrt(r1);
  const x = radius * Math.cos(phi);
  const y = radius * Math.sin(phi);
  const z = Math.sqrt(1 - r1);
  const tangent = normalize(cross(Math.abs(normal[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0], normal));
  const bitangent = cross(normal, tangent);
  return [
    tangent[0] * x + bitangent[0] * y + normal[0] * z,
    tangent[1] * x + bitangent[1] * y + normal[1] * z,
    tangent[2] * x + bitangent[2] * y + normal[2] * z,
  ];
}

function shadeDirect(
  scene: RtScene,
  origin: Vec3,
  dir: Vec3,
  sky: Vec3,
  toLight: Vec3,
  hit: RtHit | null
): Vec3 {
  if (!hit) return sky;
  const material = scene.materials[scene.materialIds[hit.triangle]!]!;
  const normal = facingNormal(scene, hit.triangle, dir);
  let diffuse = Math.max(0, dot(normal, toLight));
  if (diffuse > 0 && raycastBvh(scene, offsetPoint(origin, dir, hit.t, normal), toLight)) diffuse = 0;
  const light = 0.25 + 0.75 * diffuse;
  const emission = material.emission ?? [0, 0, 0];
  return [
    emission[0] + material.albedo[0] * light,
    emission[1] + material.albedo[1] * light,
    emission[2] + material.albedo[2] * light,
  ];
}

function tracePath(
  scene: RtScene,
  origin: Vec3,
  dir: Vec3,
  sky: Vec3,
  maxBounces: number,
  random: () => number
): Vec3 {
  const radiance: [number, number, number] = [0, 0, 0];
  const throughput: [number, number, number] = [1, 1, 1];
  let from = origin;
  let along = dir;
  for (let bounce = 0; ; bounce++) {
    const hit = raycastBvh(scene, from, along);
    if (!hit) {
      for (let c = 0; c < 3; c++) radiance[c] += throughput[c]! * sky[c]!;
      break;
    }
    const material = scene.materials[scene.materialIds[hit.triangle]!]!;
    for (let c = 0; c < 3; c++) radiance[c] += throughput[c]! * (material.emission?.[c] ?? 0);
    if (bounce >= maxBounces) break;
    const normal = facingNormal(scene, hit.triangle, along);
    for (let c = 0; c < 3; c++) throughput[c] *= material.albedo[c]!;
    from = offsetPoint(from, along, hit.t, normal);
    along = sampleHemisphere(normal, random);
  }
  return radiance;
}

function cappedInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  const n = value === undefined || !Number.isFinite(value) ? fallback : Math.trunc(value);
  return Math.min(max, Math.max(min, n));
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');
}

/** Ray through a point of the image, in pixel units from the top-left corner. */
function cameraRays(camera: RtCamera, width: number, height: number): (px: number, py: number) => Vec3 {
  const forward = normalize(sub(camera.target, camera.position));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const halfHeight = Math.tan((camera.verticalFovDegrees * Math.PI) / 360);
  const halfWidth = halfHeight * (width / height);
  return (px, py) => {
    const sx = (2 * (px / width) - 1) * halfWidth;
    const sy = (1 - 2 * (py / height)) * halfHeight;
    return normalize([
      forward[0] + right[0] * sx + up[0] * sy,
      forward[1] + right[1] * sx + up[1] * sy,
      forward[2] + right[2] * sx + up[2] * sy,
    ]);
  };
}

/** Pixel-centre ray directions from `camera.position`, row-major, top row first. */
export function primaryRays(camera: RtCamera, width: number, height: number): Vec3[] {
  const ray = cameraRays(camera, width, height);
  return Array.from({ length: width * height }, (_, i) =>
    ray((i % width) + 0.5, Math.floor(i / width) + 0.5)
  );
}

/** Renders on the calling thread, yielding about every 16 ms so an abort can be delivered. */
export async function renderScene(
  scene: RtScene,
  camera: RtCamera,
  options: RenderOptions
): Promise<RenderResult> {
  const { width, height, mode, signal } = options;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > RENDER_LIMITS.maxWidth ||
    height > RENDER_LIMITS.maxHeight
  ) {
    throw new RangeError(`RT_INVALID_SIZE:${width}x${height}`);
  }
  const path = mode === 'pathtrace';
  const samples = path ? cappedInteger(options.samples, 8, 1, RENDER_LIMITS.maxSamples) : 1;
  const maxBounces = path ? cappedInteger(options.maxBounces, 3, 0, RENDER_LIMITS.maxBounces) : 0;
  const seed = options.seed ?? 1;
  const sky = options.sky ?? [0.05, 0.07, 0.1];
  const toLight = normalize(options.lightDirection ?? [0.4, 0.8, 0.6]);

  const ray = cameraRays(camera, width, height);
  const primaryHits = path ? undefined : options.primaryHits;
  if (primaryHits && primaryHits.length !== width * height) {
    throw new RangeError(`RT_PRIMARY_HITS_LENGTH:${primaryHits.length}`);
  }

  const pixels = new Float32Array(width * height * 3);
  let lastYield = performance.now();

  throwIfAborted(signal);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum: [number, number, number] = [0, 0, 0];
      for (let s = 0; s < samples; s++) {
        const random = createRng(streamSeed(seed, x, y, s));
        const px = x + (path ? random() : 0.5);
        const dir = ray(px, y + (path ? random() : 0.5));
        let color: Vec3;
        if (path) {
          color = tracePath(scene, camera.position, dir, sky, maxBounces, random);
        } else {
          const hit = primaryHits
            ? primaryHits[y * width + x]!
            : raycastBvh(scene, camera.position, dir);
          color = shadeDirect(scene, camera.position, dir, sky, toLight, hit);
        }
        for (let c = 0; c < 3; c++) sum[c] += color[c]!;
      }
      for (let c = 0; c < 3; c++) pixels[(y * width + x) * 3 + c] = sum[c]! / samples;

      if (performance.now() - lastYield > 16) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
      throwIfAborted(signal);
    }
    options.onRow?.(y + 1, pixels);
    throwIfAborted(signal);
  }
  return { width, height, samples, maxBounces, pixels };
}

/** Linear RGB to opaque sRGB bytes for `ImageData`. */
export function toRgbaBytes(pixels: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray((pixels.length / 3) * 4);
  for (let i = 0, o = 0; i < pixels.length; i += 3, o += 4) {
    for (let c = 0; c < 3; c++) {
      out[o + c] = Math.round(255 * Math.pow(Math.min(1, Math.max(0, pixels[i + c]!)), 1 / 2.2));
    }
    out[o + 3] = 255;
  }
  return out;
}

/** Synthetic room (floor, three walls, a ceiling lamp, two blocks and a marker). No evidence data. */
export function createDemoRoomScene(): { scene: RtScene; camera: RtCamera } {
  const materials: RtMaterial[] = [
    { albedo: [0.55, 0.5, 0.45] },
    { albedo: [0.7, 0.7, 0.72] },
    { albedo: [0.6, 0.15, 0.12] },
    { albedo: [0.15, 0.35, 0.55] },
    { albedo: [0.9, 0.75, 0.1] },
    { albedo: [0.8, 0.8, 0.8], emission: [9, 8, 6.5] },
  ];
  const triangles: RtTriangle[] = [];
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, material: number): void => {
    triangles.push({ a, b, c, material }, { a, b: c, c: d, material });
  };
  const box = (min: Vec3, max: Vec3, material: number): void => {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], material);
    quad([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], material);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], material);
    quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], material);
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], material);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], material);
  };

  quad([-3, 0, -3], [-3, 0, 3], [3, 0, 3], [3, 0, -3], 0);
  quad([-3, 0, -3], [3, 0, -3], [3, 3, -3], [-3, 3, -3], 1);
  quad([-3, 0, -3], [-3, 3, -3], [-3, 3, 3], [-3, 0, 3], 2);
  quad([3, 0, -3], [3, 0, 3], [3, 3, 3], [3, 3, -3], 3);
  quad([-0.8, 2.98, -1], [0.8, 2.98, -1], [0.8, 2.98, 0.4], [-0.8, 2.98, 0.4], 5);
  box([-1.8, 0, -1.8], [-0.4, 0.9, -0.8], 1);
  box([0.8, 0, -0.6], [1.6, 1.7, 0.2], 1);
  box([-0.2, 0, 0.8], [0.1, 0.3, 1.1], 4);

  return {
    scene: createRtScene(triangles, materials),
    camera: { position: [0, 1.8, 5.5], target: [0, 1.1, 0], verticalFovDegrees: 45 },
  };
}
