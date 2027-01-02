// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	MATERIAL_DESCRIPTOR_BYTES_V1,
	N64_CI4_TLUT_RGBA16_BYTES_V1,
	N64_TMEM_BYTES_V1,
	PROCEDURAL_MATERIAL_BANK_V1,
	RENDER_MODES_V1,
	buildCi4LodPyramidV1,
	buildMaterialBankManifestV1,
	buildTiny3dCi4TextureAssetV1,
	decodeCi4ToRgbaV1,
	encodePaletteToN64Rgba16BeV1,
	encodePixelPayloadSizeV1,
	generateMaterialIndicesV1,
	packCi4HighNibbleFirstV1,
	packCi4IndicesV1,
	swapCi4NibbleOrderV1,
	packMaterialDescriptor32bV1,
	specToDescriptorV1,
	unpackCi4IndicesV1,
	unpackMaterialDescriptor32bV1
} from './procedural-material-bank-v1.js';

describe('procedural-material-bank-v1 (TEX-01, TEX-02, TEX-06, 128² CI4 ladder)', () => {
	it('packs the material bank into 12,800 B pixels and 640 B palettes', () => {
		expect(PROCEDURAL_MATERIAL_BANK_V1).toHaveLength(10);
		const manifest = buildMaterialBankManifestV1();
		expect(manifest.totalPackedPixelBytes).toBe(12_800);
		expect(manifest.totalPaletteBytes).toBe(640);
		expect(manifest.totalBytes).toBe(13_440);
		expect(manifest.descriptorDict256Bytes).toBe(8_192); // 8 KiB for 256 materials
		expect(manifest.canonicalAuthority).toBe(false);
		expect(manifest.entries.every((e) => e.fitsN64Tmem4KiB)).toBe(true);

		// Deterministic regeneration check
		const a = generateMaterialIndicesV1('brick', 64, 707);
		const b = generateMaterialIndicesV1('brick', 64, 707);
		const c = generateMaterialIndicesV1('brick', 64, 708);
		expect(a).toEqual(b);
		expect(a).not.toEqual(c);
		expect(unpackCi4IndicesV1(packCi4IndicesV1(a, 64), 64)).toEqual(a);
		const brick = PROCEDURAL_MATERIAL_BANK_V1.find((m) => m.id === 'brick')!;
		expect(decodeCi4ToRgbaV1(a, brick.paletteHex).byteLength).toBe(64 * 64 * 4);
	});

	it('generates a seeded ocean texture and keeps all four levels byte-stable', () => {
		const ocean = PROCEDURAL_MATERIAL_BANK_V1.find((material) => material.id === 'ocean_swell')!;
		const samples = generateMaterialIndicesV1(ocean.id, 128, ocean.defaultSeed);
		expect(new Set(samples).size).toBeGreaterThan(8);
		expect(samples).not.toEqual(generateMaterialIndicesV1(ocean.id, 128, ocean.defaultSeed + 1));
		const levels = buildCi4LodPyramidV1(samples, ocean.id);
		expect(levels.map((level) => level.packedBytes)).toEqual([8192, 2048, 512, 128]);
		expect(levels).toEqual(buildCi4LodPyramidV1(generateMaterialIndicesV1(ocean.id, 128, ocean.defaultSeed), ocean.id));
		expect(unpackCi4IndicesV1(levels[0]!.packedBlob, 128)).toEqual(samples);
	});

	it('builds the SNES/N64 128²→64²→32²→16² CI4 LOD pyramid (10,880 B total) with exact TMEM flags', () => {
		const base128 = generateMaterialIndicesV1('brick', 128, 42);
		const rungs = buildCi4LodPyramidV1(base128, 'brick');
		expect(rungs.map((r) => r.size)).toEqual([128, 64, 32, 16]);
		expect(rungs.map((r) => r.packedBytes)).toEqual([8192, 2048, 512, 128]);
		expect(rungs.reduce((sum, r) => sum + r.packedBytes, 0)).toBe(10_880);
		expect(rungs.map((r) => r.fitsN64Tmem4KiB)).toEqual([false, true, true, true]);
		expect(rungs[0]!.packedBytes).toBe(N64_TMEM_BYTES_V1 * 2);
		expect(() => buildCi4LodPyramidV1(new Uint8Array(32 * 32), 'brick')).toThrow(/REQUIRES_128x128/);
	});

	it('round-trips 32-byte MaterialDescriptor32B_v1 little-endian and rejects nonzero reserved bytes', () => {
		const desc = specToDescriptorV1(PROCEDURAL_MATERIAL_BANK_V1[2]!, 42);
		const blob = packMaterialDescriptor32bV1(desc);
		expect(blob.byteLength).toBe(MATERIAL_DESCRIPTOR_BYTES_V1);
		expect(unpackMaterialDescriptor32bV1(blob)).toEqual(desc);

		const bad = new Uint8Array(blob);
		bad[30] = 1;
		expect(() => unpackMaterialDescriptor32bV1(bad)).toThrow(/RESERVED_NONZERO/);
		expect(() => packMaterialDescriptor32bV1({ ...desc, reserved: 1 })).toThrow(/RESERVED_NONZERO/);
	});

	it('keeps all 4 rendering modes strictly presentation-only and computes exact encoding budgets', () => {
		expect(RENDER_MODES_V1.map((m) => m.id)).toEqual(['pbr', 'toon', 'n64_memory', 'technical_evidence']);
		for (const mode of RENDER_MODES_V1) {
			expect(mode.mutatesTransforms).toBe(false);
			expect(mode.mutatesObjectIds).toBe(false);
			expect(mode.mutatesEvidenceProvenance).toBe(false);
		}
		expect(encodePixelPayloadSizeV1(64, '4bpp')).toMatchObject({ packedBytes: 2048, rgbaBytes: 16384, paletteBytes: 64 });
		expect(encodePixelPayloadSizeV1(128, '4bpp')).toMatchObject({ packedBytes: 8192, rgbaBytes: 65536, paletteBytes: 64 });
	});

	it('encodes Tiny3D/N64 big-endian RGBA16 (5-5-5-1) TLUT and enforces 4 KiB TMEM limit', () => {
		const palette = [
			'#ffffff', '#000000', '#ff0000', '#00ff00',
			'#0000ff', '#ffff00', '#ff00ff', '#00ffff',
			'#808080', '#404040', '#c0c0c0', '#ff000000',
			'#112233', '#445566', '#778899', '#aabbcc'
		];
		const tlut = encodePaletteToN64Rgba16BeV1(palette);
		expect(tlut.byteLength).toBe(N64_CI4_TLUT_RGBA16_BYTES_V1);
		const view = new DataView(tlut.buffer);
		expect(view.getUint16(0, false)).toBe(0xffff); // opaque white
		expect(view.getUint16(2, false)).toBe(0x0001); // opaque black
		expect(view.getUint16(4, false)).toBe(0xf801); // opaque red
		expect(view.getUint16(22, false)).toBe(0xf800); // transparent red (alpha=0)

		const brick = PROCEDURAL_MATERIAL_BANK_V1.find((m) => m.id === 'brick')!;
		const idx64 = generateMaterialIndicesV1('brick', 64, brick.defaultSeed);
		const asset = buildTiny3dCi4TextureAssetV1('brick', idx64, 64, brick.paletteHex);
		expect(asset.packedCi4Bytes).toBe(2048);
		expect(asset.tlutBytes).toBe(32);
		expect(asset.totalTmemBytes).toBe(2080);
		expect(asset.fitsN64Tmem4KiB).toBe(true);
		expect(asset.ci4NibbleOrder).toBe('LOW_NIBBLE_FIRST');
		expect(asset.canonicalAuthority).toBe(false);

		// Verify explicit LOW <-> HIGH nibble conversion matches Python masked_relief_glb_v1 `(even << 4) | odd`
		const hi = packCi4HighNibbleFirstV1(idx64, 64);
		expect(swapCi4NibbleOrderV1(packCi4IndicesV1(idx64, 64))).toEqual(hi);
		expect(swapCi4NibbleOrderV1(hi)).toEqual(asset.packedCi4);

		const idx128 = generateMaterialIndicesV1('brick', 128, brick.defaultSeed);
		expect(() => buildTiny3dCi4TextureAssetV1('brick', idx128, 128, brick.paletteHex)).toThrow(
			/EXCEEDS_N64_TMEM_4KIB/
		);
	});
});
