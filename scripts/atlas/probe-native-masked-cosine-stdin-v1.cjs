// Local binary pipe only. No vector files or network access.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
// Resolve only existing local builds with the required CPU export. Never use
// an implicit GPU backend for this CPU tournament.
delete process.env.ATLAS_NATIVE_BACKEND_PATH;
let addon, addonPath;
for (const candidate of [
  'simd-bridge/cpp/build/Release/tensorrt_bridge.node',
  'simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node',
]) {
  const file = path.resolve(candidate);
  if (!fs.existsSync(file)) continue;
  const loaded = require(file);
  if (typeof loaded.batchCosineTopKMasked === 'function') {
    addon = loaded;
    addonPath = file;
    break;
  }
}
if (!addon) {
  process.stdout.write(JSON.stringify({ status: 'UNAVAILABLE', reason: 'MASKED_COSINE_EXPORT_MISSING' }));
  process.exit(0);
}
const input = fs.readFileSync(0);
const n = 512, dim = 768, queries = 16, k = 10;
if (input.length !== (n + queries) * dim * 4) throw Error('NATIVE_PIPE_LENGTH_MISMATCH');
const floats = new Float32Array((n + queries) * dim);
Buffer.from(floats.buffer).set(input);
const corpus = floats.subarray(0, n * dim);
const results = [];
const mask = new Uint32Array(Math.ceil(n / 32)).fill(0xffffffff);
const outIndices = new Int32Array(k), outScores = new Float32Array(k);
for (let i = 0; i < queries; i++) {
  const q = floats.subarray((n + i) * dim, (n + i + 1) * dim);
  mask.fill(0xffffffff);
  mask[0] &= ~1; // adversarial retired ordinal 0
  const lanes = [];
  for (const forceScalar of [1, 0]) {
    const start = process.hrtime.bigint();
    const r = addon.batchCosineTopKMasked(q, corpus, n, dim, k, mask, outIndices, outScores, forceScalar);
    lanes.push({ backend: r.backend, evaluated: r.evaluatedCount,
      ms: Number(process.hrtime.bigint() - start) / 1e6,
      indices: Array.from(r.indices), scores: Array.from(r.scores) });
  }
  results.push(lanes);
}
const addonSha256 = createHash('sha256').update(fs.readFileSync(addonPath)).digest('hex');
process.stdout.write(JSON.stringify({ status: 'PASS', addonPath, addonSha256, results }));
