import assert from 'node:assert/strict';
import turbovec from './wrapper.js';

assert.equal(typeof turbovec.computeDhash64, 'function', 'dHash N-API export must be present');
assert.equal(typeof turbovec.batchHammingSearchTopK, 'function', 'Hamming N-API export must be present');

const gray9x8 = new Uint8Array(72);
for (let row = 0; row < 8; row++) {
  for (let col = 0; col < 9; col++) gray9x8[row * 9 + col] = col;
}
assert.equal(turbovec.computeDhash64(gray9x8), 'ffffffffffffffff');
assert.throws(() => turbovec.computeDhash64(new Uint8Array(71)));

// BigUint64Array views with nonzero byteOffset must retain their intended bytes.
const query = new BigUint64Array([99n, 0n, 88n]).subarray(1, 2);
const corpus = new BigUint64Array([77n, 0n, 1n, 3n, 0x8000000000000000n, 66n]).subarray(1, 5);
const matches = turbovec.batchHammingSearchTopK(query, corpus, 1, 4);
assert.deepEqual(matches.map(({ index, distance }) => [index, distance]), [
  [0, 0],
  [1, 1],
  [3, 1],
  [2, 2],
]);
assert.throws(() => turbovec.batchHammingSearchTopK(new Uint8Array(7), new Uint8Array(8), 1, 1));

// Revision-bound LSB0 bitset operations via Node-API addon
assert.equal(typeof turbovec.bitsetOpLe, 'function', 'bitsetOpLe N-API export must be present');
assert.equal(typeof turbovec.pack13dFeatureBatch, 'function', 'pack13dFeatureBatch N-API export must be present');

const wordsA = new BigUint64Array(3); // 192 bits >= universe_size 130
wordsA[0] = (1n << 0n) | (1n << 63n);
wordsA[1] = (1n << 0n) | (1n << 63n); // bit 64 and bit 127
const wordsB = new BigUint64Array(3);
wordsB[0] = 1n << 63n;
wordsB[1] = 1n << 0n; // bit 64
wordsB[2] = 1n << 1n; // bit 129 (valid for universe_size=130)

const andRes = turbovec.bitsetOpLe('AND', 'sha256:c1', 'sha256:d1', 130, wordsA, wordsB);
assert.equal(andRes.popcount, 2);
assert.deepEqual(Array.from(andRes.activeOrdinals), [63, 64]);

const orRes = turbovec.bitsetOpLe('OR', 'sha256:c1', 'sha256:d1', 130, wordsA, wordsB);
assert.equal(orRes.popcount, 5);
assert.deepEqual(Array.from(orRes.activeOrdinals), [0, 63, 64, 127, 129]);

const badTail = new BigUint64Array(3);
badTail[2] = 1n << 2n; // bit 130 (unused tail bit for universe_size=130)
assert.throws(
  () => turbovec.bitsetOpLe('AND', 'sha256:c1', 'sha256:d1', 130, badTail, wordsB),
  /BITSET_NONZERO_UNUSED_TAIL_BITS/
);

// 13D feature packing: missing (bit=0) vs numeric zero (bit=1) and NaN/Inf rejection
const packed = turbovec.pack13dFeatureBatch(
  'sha256:c1',
  [42],
  [0.0, 0.85, null, null, null, null, null, null, null, null, null, null, 0.42]
);
const maskView = new DataView(
  packed.validityMasksU16Le.buffer,
  packed.validityMasksU16Le.byteOffset,
  packed.validityMasksU16Le.byteLength
);
assert.equal(maskView.getUint16(0, true), (1 << 0) | (1 << 1) | (1 << 12));
const f32View = new DataView(
  packed.featuresF32Le.buffer,
  packed.featuresF32Le.byteOffset,
  packed.featuresF32Le.byteLength
);
assert.equal(f32View.getFloat32(0, true), 0.0);
assert.ok(Math.abs(f32View.getFloat32(4, true) - 0.85) < 1e-6);
assert.throws(
  () => turbovec.pack13dFeatureBatch('sha256:c1', [1], [Number.NaN, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  /NONFINITE_FEATURE_VALUE/
);

console.log('turbovec_native_smoke=PASS dhash=64-bit hamming=stable byteOffset=PASS invalid-length=PASS bitset=PASS pack13d=PASS');
