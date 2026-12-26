import { describe, expect, it } from 'vitest';
import { unpackSpatialMatrixV1 } from './chr3d-world-tile-codec-v1.js';
import {
	esaWorldCoverClassToChr4BitV1,
	packTerrariumHeightGridV1,
	terrariumRgbToMetersV1,
	wgs84BboxToTilePlanV1,
} from './geo-tile-adapter-v1.js';

describe('geo-tile-adapter-v1', () => {
	it('decodes AWS Terrarium RGB elevations accurately and rejects invalid channels', () => {
		expect(terrariumRgbToMetersV1(128, 0, 0)).toBeCloseTo(0, 6);
		expect(terrariumRgbToMetersV1(128, 100, 128)).toBeCloseTo(100.5, 6);
		expect(terrariumRgbToMetersV1(127, 255, 0)).toBeCloseTo(-1, 6);
		expect(() => terrariumRgbToMetersV1(256, 0, 0)).toThrow(/TERRARIUM_CHANNEL_OUT_OF_RANGE/);
	});

	it('maps ESA WorldCover classes to 4-bit CHR3D nibbles and rejects unknown codes', () => {
		expect(esaWorldCoverClassToChr4BitV1(50)).toBe(5); // Built-up
		expect(esaWorldCoverClassToChr4BitV1(80)).toBe(8); // Water
		expect(esaWorldCoverClassToChr4BitV1(100)).toBe(11); // Moss/lichen
		expect(() => esaWorldCoverClassToChr4BitV1(99)).toThrow(/UNKNOWN_ESA_WORLDCOVER_CLASS/);
	});

	it('plans a Morton-ordered 300m SF neighborhood tagged inferred (sourceClass=1)', () => {
		const plan = wgs84BboxToTilePlanV1({
			minLon: -122.405,
			minLat: 37.785,
			maxLon: -122.4015,
			maxLat: 37.7877,
			tileSizeM: 64,
		});
		expect(plan.sourceClass).toBe(1);
		expect(plan.canonicalAuthority).toBe(false);
		expect(plan.widthM).toBeGreaterThan(250);
		expect(plan.heightM).toBeGreaterThan(250);
		expect(plan.tileCount).toBe(plan.tilesX * plan.tilesY);
		for (let i = 1; i < plan.tiles.length; i++) {
			expect(plan.tiles[i].mortonKey).toBeGreaterThan(plan.tiles[i - 1].mortonKey);
		}
	});

	it('packs Terrarium RGB pixels into a 16-bit CHR3D elevation plane', () => {
		const layer = packTerrariumHeightGridV1(
			[
				[128, 0, 0],   // 0m
				[128, 100, 0], // 100m
				[129, 0, 0],   // 256m
				[131, 232, 0], // 1000m
			],
			{ width: 2, height: 2, minElevationM: 0, maxElevationM: 1000 },
		);
		expect(layer.packedBytes).toBe(8);
		expect(layer.sourceClass).toBe(1);
		const unpacked = unpackSpatialMatrixV1(layer.packedBlob, { width: 2, height: 2, bitsPerCell: 16 });
		expect(unpacked[0]).toBe(0);
		expect(unpacked[3]).toBe(65535);
	});
});
