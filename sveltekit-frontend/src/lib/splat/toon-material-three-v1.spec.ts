// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
	buildToonGradientPixelsV1,
	chrIndexPixelsToRgbaV1,
	createToonMaterialV1,
	sanitizeNormalsV1,
	toonBandV1,
	toonLightV1
} from './toon-material-three-v1.js';

describe('toon-material-three-v1', () => {
	it('quantizes N.L into the requested bands', () => {
		expect([-1, 0, 0.1, 0.4, 0.6, 0.9, 1, 2].map((d) => toonBandV1(d, 4))).toEqual([0, 0, 0, 1 / 3, 2 / 3, 1, 1, 1]);
		expect(new Set(buildToonGradientPixelsV1(4))).toEqual(new Set([0, 85, 170, 255]));
		expect(() => toonBandV1(0.5, 1)).toThrow('INVALID_TOON_BANDS');
	});

	it('never produces NaN from a degenerate normal or light', () => {
		expect(toonLightV1([0, 0, 0], [0, 1, 0], 4)).toBe(0);
		expect(toonLightV1([0, 1, 0], [NaN, 0, 0], 4)).toBe(0);
		expect(toonLightV1([0, 5, 0], [0, 2, 0], 4)).toBe(1);

		const normals = new Float32Array([0, 0, 0, NaN, 1, 0, 1, 0, 0]);
		expect(sanitizeNormalsV1(normals)).toBe(2);
		expect(Array.from(normals)).toEqual([0, 1, 0, 0, 1, 0, 1, 0, 0]);
	});

	it('colours CHR palette indices and builds an unfiltered gradient material', () => {
		const palette = [0x000000, 0x112233, 0x445566, 0xffffff] as const;
		expect(Array.from(chrIndexPixelsToRgbaV1(new Uint8Array([1, 3]), palette))).toEqual([0x11, 0x22, 0x33, 255, 255, 255, 255, 255]);
		expect(() => chrIndexPixelsToRgbaV1(new Uint8Array([4]), palette)).toThrow('PALETTE_INDEX_OUT_OF_RANGE');

		const material = createToonMaterialV1({ bands: 3 });
		expect(material.gradientMap?.magFilter).toBe(THREE.NearestFilter);
		expect(material.gradientMap?.generateMipmaps).toBe(false);
		material.dispose();
	});
});
