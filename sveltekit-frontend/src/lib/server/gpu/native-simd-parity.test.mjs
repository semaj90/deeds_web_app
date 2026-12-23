// AVX2 vs scalar parity for the SIMD kernels in the build the shared loader picks.
// Plain node:test (low memory): node --test src/lib/server/gpu/native-simd-parity.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadTensorrtBridge } from './native-addon-paths.mjs';

const { addon, path, failures } = loadTensorrtBridge();
const skip = addon?.nesLutSupportsAvx2?.() ? false : `no AVX2 bridge: ${JSON.stringify(failures)}`;

let seed = 0x2545f491;
const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const floats = (n) => Float32Array.from({ length: n }, () => next() * 2 - 1);
const close = (a, b) => {
	assert.equal(a.length, b.length);
	a.forEach((value, i) => assert.ok(Math.abs(value - b[i]) < 1e-5, `index ${i}: ${value} vs ${b[i]}`));
};

describe(`native SIMD parity (${path})`, { skip }, () => {
	// dim 771 leaves a 3-element tail after 8-wide lanes.
	for (const dim of [768, 771]) {
		it(`batchCosineTopKMasked matches scalar at dim ${dim}`, () => {
			const n = 500;
			const k = 20;
			const query = floats(dim);
			const corpus = floats(n * dim);
			const mask = Uint32Array.from({ length: Math.ceil(n / 32) }, () => (next() * 2 ** 32) >>> 0);
			const run = (forceScalar) =>
				addon.batchCosineTopKMasked(query, corpus, n, dim, k, mask, new Int32Array(k), new Float32Array(k), forceScalar);
			const simd = run(0);
			const scalar = run(1);
			assert.match(simd.backend, /avx2/);
			assert.doesNotMatch(scalar.backend, /avx2/);
			assert.equal(simd.evaluatedCount, scalar.evaluatedCount);
			assert.deepEqual(Array.from(simd.indices), Array.from(scalar.indices));
			close(Array.from(simd.scores), Array.from(scalar.scores));
		});
	}

	it('nesLutFilterMask AVX2 matches scalar, including the tail', () => {
		const lut = Uint8Array.from({ length: 1003 }, (_, i) =>
			// Mostly domain bytes 0..11, with high bytes to exercise the signed-compare range check.
			Math.floor(next() * (i % 5 === 0 ? 256 : 12)));
		for (const domainMask of [0x02, 0x2a, 0x7fe]) {
			const { backend: simd, ...a } = addon.nesLutFilterMaskAvx2(lut, domainMask);
			const { backend: scalar, ...b } = addon.nesLutFilterMaskScalar(lut, domainMask);
			assert.match(simd, /avx2/);
			assert.equal(scalar, 'scalar');
			// An empty result on both sides would prove nothing. Bit 0 (unresolved) is never selectable.
			assert.ok(a.count > 0, `no matches: ${JSON.stringify(a)}`);
			assert.deepEqual(a, b);
		}
	});

	it('rotate4dQuaternions matches forced scalar', () => {
		const n = 257;
		const vectors = floats(n * 4);
		const unit = () => {
			const q = floats(4);
			const norm = Math.hypot(...q);
			return q.map((v) => v / norm);
		};
		const left = unit();
		const right = unit();
		const run = (forceScalar) => {
			const out = addon.rotate4dQuaternions(vectors, left, right, n, 0, forceScalar);
			return Array.from(out.vectors ?? out);
		};
		const simd = run(0);
		assert.equal(simd.length, n * 4);
		close(simd, run(1));
	});
});
