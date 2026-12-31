// node --test simd-bridge/raytracer-napi/parity.test.mjs   (build the addon first)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { nativePrimaryRays, nativeRender, renderSceneNative, toNativeInput } from './index.mjs';
import { loadOwner, soupScene } from './load-owner.mjs';

/** Largest allowed absolute difference per linear RGB channel. */
const TOLERANCE = 1e-6;

// three is installed in the frontend package only.
const THREE = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('three');
const owner = await loadOwner();
const room = owner.createDemoRoomScene();
const pack = (scene) => owner.packMbvh4Nodes(scene.nodes);

const cases = [
  ['room pathtrace', room, { mode: 'pathtrace', width: 96, height: 72, samples: 8, maxBounces: 4, seed: 5 }],
  ['room pathtrace, high seed', room, { mode: 'pathtrace', width: 64, height: 48, samples: 16, maxBounces: 8, seed: 0xfffffff1 }],
  ['room raytrace', room, { mode: 'raytrace', width: 160, height: 120 }],
  ['soup 3000 pathtrace', soupScene(owner, 3000, 42), { mode: 'pathtrace', width: 64, height: 48, samples: 4, maxBounces: 4, seed: 9 }],
  ['soup 500 raytrace', soupScene(owner, 500, 7), { mode: 'raytrace', width: 96, height: 72 }],
  ['empty scene', { scene: owner.createRtScene([], []), camera: room.camera }, { mode: 'pathtrace', width: 8, height: 6, samples: 2 }],
];

for (const [name, { scene, camera }, options] of cases) {
  test(`parity: ${name}`, async (t) => {
    const reference = await owner.renderScene(scene, camera, options);
    const result = await renderSceneNative(scene, pack(scene), camera, options);
    assert.equal(result.pixels.length, reference.pixels.length);
    assert.equal(result.samples, reference.samples);
    assert.equal(result.maxBounces, reference.maxBounces);
    let max = 0;
    let differing = 0;
    for (let i = 0; i < reference.pixels.length; i++) {
      const delta = Math.abs(reference.pixels[i] - result.pixels[i]);
      if (delta !== 0) differing++;
      if (!(delta <= max)) max = delta;
    }
    t.diagnostic(`channels=${reference.pixels.length} differing=${differing} maxAbsDiff=${max}`);
    assert.ok(max <= TOLERANCE, `maxAbsDiff ${max} > ${TOLERANCE}`);
  });
}

// The TS tracer has no orthographic model: the reference takes its rays from THREE and runs them
// through the owner's own BVH, shading, integrator and RNG.
function threeOrthoRay(camera, width, height) {
  const halfHeight = camera.orthographicHeight / 2;
  const halfWidth = halfHeight * (width / height);
  const three = new THREE.OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, 0.1, 100);
  three.position.set(...camera.position);
  three.up.set(...(camera.up ?? [0, 1, 0]));
  three.lookAt(new THREE.Vector3(...camera.target));
  three.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  return (px, py) => {
    raycaster.setFromCamera(new THREE.Vector2(2 * (px / width) - 1, 1 - 2 * (py / height)), three);
    return { origin: raycaster.ray.origin.toArray(), dir: raycaster.ray.direction.toArray() };
  };
}

function orthoReference(scene, camera, options) {
  const { width, height, samples, maxBounces, seed, sky, toLight, pathtrace } = toNativeInput(
    scene, new ArrayBuffer(0), camera, options
  );
  const ray = threeOrthoRay(camera, width, height);
  const pixels = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (let s = 0; s < samples; s++) {
        const random = owner.createRng(owner.streamSeed(seed, x, y, s));
        const px = x + (pathtrace ? random() : 0.5);
        const { origin, dir } = ray(px, y + (pathtrace ? random() : 0.5));
        const color = pathtrace
          ? owner.tracePath(scene, origin, dir, sky, maxBounces, random)
          : owner.shadeDirect(scene, origin, dir, sky, toLight, owner.raycastBvh(scene, origin, dir));
        for (let c = 0; c < 3; c++) sum[c] += color[c];
      }
      for (let c = 0; c < 3; c++) pixels[(y * width + x) * 3 + c] = sum[c] / samples;
    }
  }
  return pixels;
}

const soup = soupScene(owner, 3000, 42);
const orthoFront = { projection: 'orthographic', position: [0, 1.6, 6], target: [0, 1.4, 0], orthographicHeight: 3.6 };
const orthoOblique = { projection: 'orthographic', position: [7, 6, 9], target: [0, 0, 0], orthographicHeight: 9 };
const orthoTopDown = { projection: 'orthographic', position: [0, 2.9, 0], target: [0, 0, 0], up: [0, 0, -1], orthographicHeight: 6.5 };

for (const [name, scene, camera, options] of [
  ['room front pathtrace', room.scene, orthoFront, { mode: 'pathtrace', width: 96, height: 72, samples: 8, maxBounces: 4, seed: 5 }],
  ['room front raytrace', room.scene, orthoFront, { mode: 'raytrace', width: 160, height: 120 }],
  ['room top-down pathtrace', room.scene, orthoTopDown, { mode: 'pathtrace', width: 80, height: 80, samples: 4, seed: 11 }],
  ['soup oblique pathtrace', soup.scene, orthoOblique, { mode: 'pathtrace', width: 64, height: 48, samples: 4, seed: 9 }],
]) {
  test(`orthographic parity: ${name}`, async (t) => {
    const reference = orthoReference(scene, camera, options);
    const { pixels } = await renderSceneNative(scene, pack(scene), camera, options);
    assert.equal(pixels.length, reference.length);
    let max = 0;
    let differing = 0;
    for (let i = 0; i < reference.length; i++) {
      const delta = Math.abs(reference[i] - pixels[i]);
      if (delta !== 0) differing++;
      if (!(delta <= max)) max = delta;
    }
    t.diagnostic(`channels=${reference.length} differing=${differing} maxAbsDiff=${max}`);
    assert.ok(max <= TOLERANCE, `maxAbsDiff ${max} > ${TOLERANCE}`);
    assert.ok(new Set(pixels).size > 10, 'image is not uniform');
  });
}

test('primary rays: perspective equals the owner, orthographic equals THREE', (t) => {
  const width = 37;
  const height = 23;
  const rays = (camera) =>
    nativePrimaryRays(toNativeInput(room.scene, new ArrayBuffer(0), camera, { mode: 'raytrace', width, height }));

  const perspective = rays(room.camera);
  owner.primaryRays(room.camera, width, height).forEach((dir, i) => {
    assert.deepEqual([...perspective.subarray(i * 6, i * 6 + 6)], [...room.camera.position, ...dir]);
  });

  for (const camera of [orthoFront, orthoOblique, orthoTopDown]) {
    const actual = rays(camera);
    const expected = threeOrthoRay(camera, width, height);
    let max = 0;
    for (let i = 0; i < width * height; i++) {
      const { origin, dir } = expected((i % width) + 0.5, Math.floor(i / width) + 0.5);
      [...origin, ...dir].forEach((v, k) => (max = Math.max(max, Math.abs(v - actual[i * 6 + k]))));
      assert.deepEqual([...actual.subarray(i * 6 + 3, i * 6 + 6)], [...actual.subarray(3, 6)], 'parallel');
    }
    t.diagnostic(`orthographic rays maxAbsDiff=${max}`);
    assert.ok(max <= 1e-12, `ray diff ${max}`);
  }
});

test('output does not depend on the thread count', async () => {
  const options = { mode: 'pathtrace', width: 64, height: 48, samples: 4, seed: 3 };
  const nodes = pack(room.scene);
  const single = await renderSceneNative(room.scene, nodes, room.camera, options, 1);
  for (const threads of [2, 7, 64, 0]) {
    const many = await renderSceneNative(room.scene, nodes, room.camera, options, threads);
    assert.deepEqual(many.pixels, single.pixels, `threads=${threads}`);
  }
});

test('the main thread keeps running during a render, and inputs are copied', async () => {
  const options = { mode: 'pathtrace', width: 240, height: 180, samples: 16, seed: 2 };
  const scene = { ...room.scene, positions: room.scene.positions.slice() };
  const nodes = pack(scene);
  const expected = await renderSceneNative(scene, nodes, room.camera, options);
  let ticks = 0;
  const timer = setInterval(() => ticks++, 1);
  const pending = renderSceneNative(scene, nodes, room.camera, options, 1);
  scene.positions.fill(0);
  new Uint8Array(nodes).fill(0);
  const result = await pending;
  clearInterval(timer);
  assert.ok(ticks > 3, `ticks=${ticks}`);
  assert.deepEqual(result.pixels, expected.pixels);
});

test('rejects malformed buffers and out-of-bounds sizes', () => {
  const good = () => toNativeInput(room.scene, pack(room.scene), room.camera, { mode: 'pathtrace', width: 4, height: 4 });
  const rejects = (patch, code) => assert.throws(() => nativeRender({ ...good(), ...patch }), new RegExp(code));
  const corrupt = (word, value) => {
    const nodes = pack(room.scene);
    new Int32Array(nodes)[word] = value;
    return nodes;
  };

  rejects({ positions: new Float32Array(good().positions) }, 'BUFFER_TYPE:positions');
  rejects({ positions: good().positions.subarray(1) }, 'LENGTH:positions');
  rejects({ positions: good().positions.map((v, i) => (i === 0 ? NaN : v)) }, 'NON_FINITE');
  rejects({ materialIds: new Uint32Array(20_001) }, 'TOO_LARGE:materialIds');
  rejects({ materials: new Float64Array(7) }, 'LENGTH:materials');
  rejects({ materials: new Float64Array(6) }, 'UNKNOWN_MATERIAL');
  rejects({ nodes: new ArrayBuffer(127) }, 'LENGTH:nodes');
  rejects({ nodes: new Uint8Array(128) }, 'BUFFER_TYPE:nodes');
  rejects({ nodes: new ArrayBuffer(0) }, 'NODES_MISSING');
  rejects({ nodes: corrupt(24, 1_000_000) }, 'CHILD_INDEX');
  rejects({ nodes: corrupt(24, 0) }, 'TREE_SHAPE');
  rejects({ nodes: corrupt(24, ~1_000_000) }, 'LEAF_INDEX');
  rejects({ width: 481 }, 'RANGE:width');
  rejects({ height: 0 }, 'RANGE:height');
  rejects({ width: 2.5 }, 'RANGE:width');
  rejects({ samples: 65 }, 'RANGE:samples');
  rejects({ maxBounces: 9 }, 'RANGE:maxBounces');
  rejects({ threads: 65 }, 'RANGE:threads');
  rejects({ position: [0, 0] }, 'VEC3:position');
  rejects({ verticalFovDegrees: NaN }, 'NUMBER:verticalFovDegrees');
  rejects({ orthographic: true, orthographicHeight: 0 }, 'RANGE:orthographicHeight');
  rejects({ orthographic: true, orthographicHeight: 2, position: [0, 5, 0], target: [0, 0, 0] }, 'CAMERA_DEGENERATE');
  assert.throws(
    () => toNativeInput(room.scene, pack(room.scene), { ...room.camera, projection: 'fisheye' }, { mode: 'raytrace' }),
    /RT_NATIVE_PROJECTION/
  );
});
