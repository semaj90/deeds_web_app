// Adapter from the owner's `RtScene`/`RenderOptions` to the native addon. Defaults and clamps
// mirror `renderScene` in mbvh4-raytracer-v1.ts. Not supported: primaryHits, signal, onRow.
import { createRequire } from 'node:module';

const native = createRequire(import.meta.url)('./build/Release/atlas_raytracer.node');

export const nativeRender = native.render;
export const nativePrimaryRays = native.primaryRays;

const capped = (value, fallback, min, max) =>
  Math.min(max, Math.max(min, value === undefined || !Number.isFinite(value) ? fallback : Math.trunc(value)));

const normalize = (a) => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/**
 * `camera` is the owner's `RtCamera` (perspective), or
 * `{ projection: 'orthographic', position, target, orthographicHeight, up? }` (native only).
 * `nodes` is the owner's `packMbvh4Nodes(scene.nodes)`; passing it in keeps this module free of a
 * second packer. `threads` 0 means one per logical core.
 */
export function toNativeInput(scene, nodes, camera, options, threads = 0) {
  const path = options.mode === 'pathtrace';
  const projection = camera.projection ?? 'perspective';
  if (projection !== 'perspective' && projection !== 'orthographic') {
    throw new RangeError(`RT_NATIVE_PROJECTION:${projection}`);
  }
  const materials = new Float64Array(scene.materials.length * 6);
  scene.materials.forEach((material, i) => {
    materials.set(material.albedo, i * 6);
    materials.set(material.emission ?? [0, 0, 0], i * 6 + 3);
  });
  return {
    positions: scene.positions,
    materialIds: scene.materialIds,
    materials,
    nodes,
    position: [...camera.position],
    target: [...camera.target],
    orthographic: projection === 'orthographic',
    verticalFovDegrees: camera.verticalFovDegrees,
    orthographicHeight: camera.orthographicHeight,
    up: [...(camera.up ?? [0, 1, 0])],
    pathtrace: path,
    width: options.width,
    height: options.height,
    samples: path ? capped(options.samples, 8, 1, 64) : 1,
    maxBounces: path ? capped(options.maxBounces, 3, 0, 8) : 0,
    seed: (options.seed ?? 1) >>> 0,
    sky: [...(options.sky ?? [0.05, 0.07, 0.1])],
    toLight: normalize(options.lightDirection ?? [0.4, 0.8, 0.6]),
    threads,
  };
}

export async function renderSceneNative(scene, nodes, camera, options, threads = 0) {
  const input = toNativeInput(scene, nodes, camera, options, threads);
  const pixels = await native.render(input);
  return {
    width: input.width,
    height: input.height,
    samples: input.samples,
    maxBounces: input.maxBounces,
    pixels,
  };
}
