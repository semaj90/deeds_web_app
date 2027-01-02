/**
 * Channel-aware texture LOD pyramid generator using existing Sharp 0.34.5 (TEX-LOD-01).
 *
 * - albedo: Lanczos3 downscaling (color-space aware)
 * - pixel_art / mask: nearest-neighbor (preserves sharp palette/mask boundaries)
 * - normal: downscaled then per-pixel renormalized onto the +Z tangent hemisphere
 * - roughness / ao: linear data-space Lanczos3 grayscale
 */
import { createHash } from 'node:crypto';
import sharp from 'sharp';

export const SHARP_TEXTURE_LOD_REVISION_V1 = 'atlas-sharp-texture-lod-v1' as const;
export const SHARP_MAX_INPUT_PIXELS_V1 = 16_000_000;

export type TextureLodChannelKindV1 = 'albedo' | 'normal' | 'roughness' | 'ao' | 'mask' | 'pixel_art';
export type TextureLodTierV1 = 'near' | 'medium' | 'far' | 'retro' | 'impostor';

export interface TextureLodLevelV1 {
	readonly size: number;
	readonly width: number;
	readonly height: number;
	readonly tier: TextureLodTierV1;
	readonly channelKind: TextureLodChannelKindV1;
	readonly kernel: 'lanczos3' | 'nearest';
	readonly bytes: number;
	readonly sha256: string;
	readonly pngBuffer: Buffer;
}

export function classifyTextureLodTierV1(size: number): TextureLodTierV1 {
	if (size >= 512) return 'near';
	if (size >= 256) return 'medium';
	if (size >= 128) return 'far';
	if (size >= 64) return 'retro';
	return 'impostor';
}

function sha256Prefixed(bytes: Buffer): string {
	return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** Generate one channel-aware PNG LOD using Sharp without enlarging above source dimensions. */
export async function createTextureLodV1(
	input: Buffer,
	size: number,
	channelKind: TextureLodChannelKindV1 = 'albedo'
): Promise<TextureLodLevelV1> {
	if (!Number.isInteger(size) || size < 1 || size > 4096) {
		throw new RangeError(`TEX_LOD_INVALID_SIZE:${size}`);
	}
	const kernel: 'lanczos3' | 'nearest' =
		channelKind === 'mask' || channelKind === 'pixel_art' ? 'nearest' : 'lanczos3';

	if (channelKind === 'normal') {
		const { data, info } = await sharp(input, { limitInputPixels: SHARP_MAX_INPUT_PIXELS_V1 })
			.resize(size, size, { fit: 'inside', kernel: 'lanczos3', withoutEnlargement: true })
			.ensureAlpha()
			.raw()
			.toBuffer({ resolveWithObject: true });

		// Renormalize every downsampled tangent-space normal onto the +Z hemisphere.
		const out = Buffer.allocUnsafe(data.length);
		for (let i = 0; i < data.length; i += 4) {
			const nx = data[i]! / 127.5 - 1;
			const ny = data[i + 1]! / 127.5 - 1;
			const nz = Math.max(0.01, data[i + 2]! / 127.5 - 1);
			const len = Math.hypot(nx, ny, nz) || 1;
			out[i] = Math.round(((nx / len) + 1) * 127.5);
			out[i + 1] = Math.round(((ny / len) + 1) * 127.5);
			out[i + 2] = Math.round(((nz / len) + 1) * 127.5);
			out[i + 3] = 255;
		}
		const pngBuffer = await sharp(out, {
			raw: { width: info.width, height: info.height, channels: 4 }
		})
			.png()
			.toBuffer();
		return {
			size,
			width: info.width,
			height: info.height,
			tier: classifyTextureLodTierV1(Math.max(info.width, info.height)),
			channelKind,
			kernel,
			bytes: pngBuffer.byteLength,
			sha256: sha256Prefixed(pngBuffer),
			pngBuffer
		};
	}

	let pipeline = sharp(input, { limitInputPixels: SHARP_MAX_INPUT_PIXELS_V1 }).resize(size, size, {
		fit: 'inside',
		kernel,
		withoutEnlargement: true
	});
	if (channelKind === 'roughness' || channelKind === 'ao') {
		pipeline = pipeline.toColorspace('b-w');
	}
	const { data: pngBuffer, info } = await pipeline.png().toBuffer({ resolveWithObject: true });

	return {
		size,
		width: info.width,
		height: info.height,
		tier: classifyTextureLodTierV1(Math.max(info.width, info.height)),
		channelKind,
		kernel,
		bytes: pngBuffer.byteLength,
		sha256: sha256Prefixed(pngBuffer),
		pngBuffer
	};
}

/** Generate a sorted descending texture LOD ladder (e.g. [256, 128, 64, 32]). */
export async function buildTextureLodPyramidV1(
	input: Buffer,
	sizes: readonly number[] = [256, 128, 64, 32],
	channelKind: TextureLodChannelKindV1 = 'albedo'
): Promise<{
	revision: typeof SHARP_TEXTURE_LOD_REVISION_V1;
	channelKind: TextureLodChannelKindV1;
	sourceSha256: string;
	levels: TextureLodLevelV1[];
}> {
	const uniqueDesc = [...new Set(sizes)].sort((a, b) => b - a);
	const levels: TextureLodLevelV1[] = [];
	for (const size of uniqueDesc) {
		levels.push(await createTextureLodV1(input, size, channelKind));
	}
	return {
		revision: SHARP_TEXTURE_LOD_REVISION_V1,
		channelKind,
		sourceSha256: sha256Prefixed(input),
		levels
	};
}
