import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
	SHARP_TEXTURE_LOD_REVISION_V1,
	buildTextureLodPyramidV1,
	classifyTextureLodTierV1,
	createTextureLodV1
} from './sharp-texture-lod-v1.js';

async function makeSyntheticPng(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): Promise<Buffer> {
	const raw = Buffer.alloc(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const [r, g, b, a] = fill(x, y);
			const i = (y * width + x) * 4;
			raw[i] = r;
			raw[i + 1] = g;
			raw[i + 2] = b;
			raw[i + 3] = a;
		}
	}
	return sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

describe('sharp-texture-lod-v1 (TEX-LOD-01)', () => {
	it('builds albedo LOD pyramid with Lanczos3 and classifies tiers accurately', async () => {
		const src = await makeSyntheticPng(256, 256, (x, y) => [x & 255, y & 255, ((x ^ y) & 255), 255]);
		const pyramid = await buildTextureLodPyramidV1(src, [256, 128, 64, 32], 'albedo');
		expect(pyramid.revision).toBe(SHARP_TEXTURE_LOD_REVISION_V1);
		expect(pyramid.levels.map((l) => [l.width, l.height, l.tier, l.kernel])).toEqual([
			[256, 256, 'medium', 'lanczos3'],
			[128, 128, 'far', 'lanczos3'],
			[64, 64, 'retro', 'lanczos3'],
			[32, 32, 'impostor', 'lanczos3']
		]);
		expect(pyramid.levels.every((l) => l.sha256.startsWith('sha256:') && l.bytes > 0)).toBe(true);
		expect(classifyTextureLodTierV1(512)).toBe('near');
	});

	it('uses nearest-neighbor for masks and renormalizes tangent-space normals onto +Z hemisphere', async () => {
		const maskSrc = await makeSyntheticPng(64, 64, (x) => (x < 32 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
		const maskLod = await createTextureLodV1(maskSrc, 32, 'mask');
		expect(maskLod.kernel).toBe('nearest');
		expect(maskLod.width).toBe(32);

		// Checkerboard of tilted normals (+X and -X): naive averaging shrinks vector length; renormalizer restores unit length.
		const normalSrc = await makeSyntheticPng(64, 64, (x, y) =>
			((x + y) & 1) === 0 ? [220, 128, 190, 255] : [36, 128, 190, 255]
		);
		const normalLod = await createTextureLodV1(normalSrc, 16, 'normal');
		const { data } = await sharp(normalLod.pngBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
		for (let i = 0; i < data.length; i += 4) {
			const nx = data[i]! / 127.5 - 1;
			const ny = data[i + 1]! / 127.5 - 1;
			const nz = data[i + 2]! / 127.5 - 1;
			const len = Math.hypot(nx, ny, nz);
			expect(len).toBeGreaterThan(0.95);
			expect(len).toBeLessThan(1.05);
			expect(data[i + 2]!).toBeGreaterThan(128);
			expect(data[i + 3]!).toBe(255);
		}
	});

	it('rejects invalid LOD sizes', async () => {
		const src = await makeSyntheticPng(16, 16, () => [128, 128, 128, 255]);
		await expect(createTextureLodV1(src, 0)).rejects.toThrow(RangeError);
		await expect(createTextureLodV1(src, 8192)).rejects.toThrow(RangeError);
	});
});
