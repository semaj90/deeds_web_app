// TILE-04 timing, kept apart from correctness. Read-only; CPU only.
// node scripts/atlas/bench-simdjson-dispatch-v1.mjs [out.json]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';

const addonPath = resolve('simd-bridge/cpp/build-x64-fallback/Release/tensorrt_bridge.node');
const CHILD = `
const addon = require(process.argv[1]);
const doc = JSON.stringify(Array.from({ length: 6000 }, (_, i) => ({ id: i, ref: 'src/lib/file-' + i + '.ts', scores: [i % 16, i % 256, 0.5], text: 'évidence '.repeat(4) })));
const lut = Uint8Array.from({ length: 1 << 20 }, (_, i) => (i * 7) % 11);
const time = (fn) => {
  for (let i = 0; i < 5; i++) fn();
  const samples = [];
  for (let i = 0; i < 60; i++) { const t = process.hrtime.bigint(); fn(); samples.push(Number(process.hrtime.bigint() - t) / 1e6); }
  samples.sort((a, b) => a - b);
  return { p50Ms: +samples[30].toFixed(4), p95Ms: +samples[56].toFixed(4) };
};
const bytes = Buffer.byteLength(doc);
const rate = (r, size) => ({ ...r, gbPerSecondP50: +(size / (r.p50Ms * 1e6)).toFixed(3) });
process.stdout.write(JSON.stringify({
  backend: addon.simdJsonBackend(), documentBytes: bytes, lutBytes: lut.length,
  validate: rate(time(() => addon.simdJsonValidate(doc)), bytes),
  minifyThenV8Parse: rate(time(() => JSON.parse(addon.simdJsonParse(doc))), bytes),
  v8ParseOnly: rate(time(() => JSON.parse(doc)), bytes),
  maskScalar: rate(time(() => addon.nesLutFilterMaskScalar(lut, 0b110)), lut.length),
  maskAvx2: rate(time(() => addon.nesLutFilterMaskAvx2(lut, 0b110)), lut.length),
}));`;

const runs = ['fallback', 'haswell', 'icelake'].map((implementation) => {
	const child = spawnSync(process.execPath, ['-e', CHILD, addonPath], {
		encoding: 'utf8', timeout: 180_000, env: { ...process.env, SIMDJSON_FORCE_IMPLEMENTATION: implementation },
	});
	if (child.status !== 0) return { implementation, error: child.stderr.slice(0, 400) };
	return { implementation, ...JSON.parse(child.stdout) };
});
const speedup = (op) => +(runs[0][op].p50Ms / runs[1][op].p50Ms).toFixed(2);
const report = {
	schema: 'atlas.simdjson-dispatch-benchmark.v1', measuredAt: new Date().toISOString(), addonPath,
	cpu: os.cpus()[0].model, node: process.version, samples: 60, warmup: 5,
	avx2OverScalarSpeedupP50: {
		validate: speedup('validate'), minifyThenV8Parse: speedup('minifyThenV8Parse'),
		mask: +(runs[1].maskScalar.p50Ms / runs[1].maskAvx2.p50Ms).toFixed(2),
	},
	runs,
};
if (process.argv[2]) writeFileSync(process.argv[2], `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
