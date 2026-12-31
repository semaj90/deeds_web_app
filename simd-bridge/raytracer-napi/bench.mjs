// node simd-bridge/raytracer-napi/bench.mjs
import { cpus } from 'node:os';
import { renderSceneNative } from './index.mjs';
import { loadOwner, soupScene } from './load-owner.mjs';

const owner = await loadOwner();
const cases = [
  ['room 480x360 16spp 4b', owner.createDemoRoomScene(), { mode: 'pathtrace', width: 480, height: 360, samples: 16, maxBounces: 4 }],
  ['soup20k 320x240 8spp 4b', soupScene(owner, 20_000, 42), { mode: 'pathtrace', width: 320, height: 240, samples: 8, maxBounces: 4 }],
];

async function median(run, repeats = 3) {
  const times = [];
  for (let i = 0; i < repeats; i++) {
    const start = process.hrtime.bigint();
    await run();
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  return times.sort((a, b) => a - b)[repeats >> 1];
}

console.log(`cpu: ${cpus()[0].model.trim()}, ${cpus().length} logical; median of 3, ms`);
for (const [name, { scene, camera }, options] of cases) {
  const nodes = owner.packMbvh4Nodes(scene.nodes);
  const tsAsShipped = await median(() => owner.renderScene(scene, camera, options));
  // renderScene yields to the event loop every 16 ms; freezing its clock removes the timer waits.
  const now = performance.now;
  performance.now = () => 0;
  const tsNoYield = await median(() => owner.renderScene(scene, camera, options));
  performance.now = now;
  const one = await median(() => renderSceneNative(scene, nodes, camera, options, 1));
  const all = await median(() => renderSceneNative(scene, nodes, camera, options, 0));
  console.log(
    `${name}: ts=${tsAsShipped.toFixed(0)} tsNoYield=${tsNoYield.toFixed(0)} ` +
      `native1=${one.toFixed(0)} nativeAll=${all.toFixed(0)} | ` +
      `speedup vs tsNoYield: 1 thread ${(tsNoYield / one).toFixed(1)}x, all ${(tsNoYield / all).toFixed(1)}x`
  );
}
