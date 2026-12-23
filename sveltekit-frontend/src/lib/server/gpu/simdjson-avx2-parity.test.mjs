// TILE-04: scalar versus AVX2 parity in the shipped addon builds. Correctness only; timing is in
// scripts/atlas/bench-simdjson-dispatch-v1.mjs.
// node --test src/lib/server/gpu/simdjson-avx2-parity.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const root = resolve(fileURLToPath(import.meta.url), '../../../../../..');
const builds = ['build-x64-fallback', 'build-x64-cuda']
	.map((name) => [name, resolve(root, `simd-bridge/cpp/${name}/Release/tensorrt_bridge.node`)])
	.filter(([, path]) => existsSync(path));

/** Seeded generator so every "random" case replays. */
function mulberry32(seed) {
	return () => {
		let t = (seed += 0x6d2b79f5);
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const BOUNDARIES = [0, 1, 7, 8, 15, 16, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 257, 4095, 4096, 4097];

function jsonCorpus() {
	const random = mulberry32(20261223);
	const ints = (n, limit) => Array.from({ length: n }, () => Math.floor(random() * limit));
	const docs = [];
	for (const n of BOUNDARIES) {
		docs.push(JSON.stringify({ s: 'a'.repeat(n) }));
		docs.push(JSON.stringify({ s: `${'a'.repeat(n)}é€🧪"\\\n` }));
		docs.push(JSON.stringify({ nibbles: ints(n, 16), bitset: ints(n, 256), ordinals: ints(n, 65536) }));
		docs.push(`${' '.repeat(n)}{"a":1}`);
		docs.push(`{"s":"${'a'.repeat(n)}`); // truncated: must be rejected by both
	}
	docs.push('', '{a:1}', '[1,]', 'NaN', '{"x":1e400}', '{"n":9007199254740993}', '{"x":-0}');
	return docs;
}

const CHILD = `
const addon = require(process.argv[1]);
const docs = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const run = (fn) => { try { return { ok: true, value: fn() }; } catch { return { ok: false }; } };
process.stdout.write(JSON.stringify({
  backend: addon.simdJsonBackend(),
  results: docs.map((d) => ({ valid: run(() => addon.simdJsonValidate(d)), parsed: run(() => addon.simdJsonParse(d)) })),
}));`;

function underImplementation(path, implementation, docs) {
	const child = spawnSync(process.execPath, ['-e', CHILD, path], {
		input: JSON.stringify(docs),
		encoding: 'utf8',
		env: { ...process.env, SIMDJSON_FORCE_IMPLEMENTATION: implementation },
		maxBuffer: 64 * 1024 * 1024,
		timeout: 60_000,
	});
	assert.equal(child.status, 0, child.stderr);
	return JSON.parse(child.stdout);
}

function maskOracle(lut, domainMask) {
	const out = [];
	for (let i = 0; i < lut.length; i++) if (lut[i] >= 1 && lut[i] <= 10 && (domainMask >>> lut[i]) & 1) out.push(i);
	return out;
}

describe('TILE-04 scalar vs AVX2 parity', { skip: builds.length ? false : 'no addon build' }, () => {
	for (const [name, path] of builds) {
		it(`${name}: forced AVX2 and forced scalar simdjson agree on every document`, () => {
			const docs = jsonCorpus();
			const avx2 = underImplementation(path, 'haswell', docs);
			const scalar = underImplementation(path, 'fallback', docs);
			// Fail if the override was ignored and the same kernel ran twice.
			assert.match(avx2.backend, /haswell/i);
			assert.match(scalar.backend, /fallback/i);
			assert.deepEqual(avx2.results, scalar.results);
			docs.forEach((doc, i) => {
				let reference;
				try { reference = JSON.parse(doc); } catch { reference = undefined; }
				assert.equal(avx2.results[i].parsed.ok, reference !== undefined && !/1e400/.test(doc), `accept/reject ${i}`);
				if (!avx2.results[i].parsed.ok) return;
				const value = JSON.parse(avx2.results[i].parsed.value);
				// Recorded difference, identical on both kernels: minify writes the integer -0 as 0.
				// The bridge's default path keeps such documents on V8 (V8_FIDELITY_RE).
				if (doc === '{"x":-0}') assert.ok(Object.is(value.x, 0) && Object.is(reference.x, -0));
				else assert.deepEqual(value, reference, `doc ${i}`);
			});
		});

		it(`${name}: NES LUT mask AVX2 and scalar kernels match the JS oracle`, (t) => {
			const addon = require(path);
			if (addon.nesLutSupportsAvx2?.() !== 1) return t.skip('CPU or build reports no AVX2');
			const random = mulberry32(7);
			// Both kernels reject an empty array; filterNesLutMask returns before calling them.
			for (const kernel of [addon.nesLutFilterMaskAvx2, addon.nesLutFilterMaskScalar]) {
				assert.throws(() => kernel(new Uint8Array(0), 2), /NES_LUT_FILTER_FAILED/);
			}
			for (const length of BOUNDARIES.filter((n) => n > 0)) {
				for (let round = 0; round < 20; round++) {
					const lut = Uint8Array.from({ length }, () => Math.floor(random() * (round % 2 ? 256 : 11)));
					const mask = Math.floor(random() * 0x10000) & ~1;
					if (mask === 0) continue;
					const avx2 = addon.nesLutFilterMaskAvx2(lut, mask);
					const scalar = addon.nesLutFilterMaskScalar(lut, mask);
					const expected = maskOracle(lut, mask);
					const label = `length ${length} mask ${mask}`;
					assert.deepEqual(Array.from(scalar.indices), expected, `scalar ${label}`);
					assert.deepEqual(Array.from(avx2.indices), expected, `avx2 ${label}`);
					assert.equal(avx2.count, expected.length, label);
					if (length >= 32) assert.equal(avx2.backend, 'avx2', label);
				}
			}
		});
	}
});
