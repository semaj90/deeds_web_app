import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
	packMaterialTexelV1, unpackMaterialTexelV1, buildNormalPaletteV1,
	buildRetroPbrMaterialAssetV1, planRetroPbrBudgetV1, validateRetroPbrMaterialV1,
	type NormalV1
} from './retro-pbr-material-texel-v1.js';
import { PROCEDURAL_MATERIAL_BANK_V1, generateMaterialIndicesV1, buildRetroPbrProceduralMaterialV1 } from './procedural-material-bank-v1.js';

test('65,536 exhaustive words and independent nibble values', () => {
	for (let word = 0; word < 65536; word++) {
		const x = unpackMaterialTexelV1(word);
		assert.equal(x.color, word % 16);
		assert.equal(x.normal, Math.floor(word / 16) % 16);
		assert.equal(x.roughness, Math.floor(word / 256) % 16);
		assert.equal(x.ao, Math.floor(word / 4096));
		assert.equal(packMaterialTexelV1(x.color, x.normal, x.roughness, x.ao), word);
	}
	assert.equal(packMaterialTexelV1(1, 2, 3, 4), 0x4321);
	for (const bad of [-1, 16, NaN, Infinity, 1.2]) assert.throws(() => packMaterialTexelV1(bad, 0, 0, 0));
	for (const bad of [-1, 65536, NaN, 0.5]) assert.throws(() => unpackMaterialTexelV1(bad));
});
test('deterministic normal quantization, constant and varied normals', () => {
	const flat = buildNormalPaletteV1([[0, 0, 1]]);
	assert.equal(flat.palette.length, 64);
	assert.ok(flat.angularErrorDegrees.max < 0.4);
	const normals: NormalV1[] = Array.from({ length: 256 }, (_, i) => [
		0.4 * Math.sin(i * 0.37), 0.4 * Math.cos(i * 0.21), 1
	]);
	const a = buildNormalPaletteV1(normals), b = buildNormalPaletteV1(normals);
	assert.deepEqual(a, b);
	assert.ok(a.indices.every(i => i < 16));
	assert.ok(a.angularErrorDegrees.p95 < 10);
	assert.throws(() => buildNormalPaletteV1([[0, 0, 0]]));
	assert.throws(() => buildNormalPaletteV1([[0, 0, -1]]));
	assert.throws(() => buildNormalPaletteV1([[NaN, 0, 1]]));
	assert.throws(() => buildNormalPaletteV1([]));
});
test('real bank adapter: 64x64 color indices, LE serialization, size and provenance', () => {
	const spec = PROCEDURAL_MATERIAL_BANK_V1.find(s => s.id === 'brick')!;
	const normals: NormalV1[] = Array.from({ length: 4096 }, () => [0, 0, 1]);
	const { asset } = buildRetroPbrProceduralMaterialV1(spec, 64, {
		normals, roughness: new Float32Array(4096).fill(0.4), ao: new Float32Array(4096).fill(1)
	});
	const indices = generateMaterialIndicesV1(spec.id, 64, spec.defaultSeed);
	assert.equal(asset.payloadBytes, 8320);
	assert.equal(asset.provenance, 'generated-material');
	for (let i = 0; i < indices.length; i++) {
		assert.equal(asset.texelsLE[2*i], indices[i]);
		assert.equal(asset.texelsLE[2*i+1], 0xf6);
	}
	assert.throws(() => validateRetroPbrMaterialV1({ ...asset, payloadBytes: 1 }));
	assert.throws(() => validateRetroPbrMaterialV1({ ...asset, normalPalette: new Uint8Array(64) }));
	assert.deepEqual(planRetroPbrBudgetV1(991680, asset.payloadBytes, 0), {
		totalBytes: 1000000, withinTarget: true, withinHardLimit: true, hardLimitRemaining: 48576
	});
	assert.equal(planRetroPbrBudgetV1(1048576, 1, 0).withinHardLimit, false);
	assert.equal(planRetroPbrBudgetV1(1000000, 1, 0).withinTarget, false);
	assert.throws(() => planRetroPbrBudgetV1(-1, 0, 0));
});
test('strict channel inputs and independent byte endian fixture', () => {
	const palette = new Uint8Array(64).fill(255);
	const input = { width: 1, height: 1, colorPalette: palette, colorIndices: Uint8Array.of(1),
		normals: [[0, 0, 1]] as NormalV1[], roughness: [3 / 15], ao: [4 / 15] };
	const { asset } = buildRetroPbrMaterialAssetV1(input);
	assert.deepEqual([...asset.texelsLE], [0x01, 0x43]);
	assert.throws(() => buildRetroPbrMaterialAssetV1({ ...input, roughness: [NaN] }));
	assert.throws(() => buildRetroPbrMaterialAssetV1({ ...input, ao: [1.001] }));
	assert.throws(() => buildRetroPbrMaterialAssetV1({ ...input, colorIndices: Uint8Array.of(16) }));
	assert.throws(() => buildRetroPbrMaterialAssetV1({ ...input, colorPalette: new Uint8Array(63) }));
});
