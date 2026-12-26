/**
 * Surface toon shading on Three.js MeshToonMaterial. Presentation only: it changes how a scene looks,
 * never its geometry, evidence references or source class.
 */
import * as THREE from 'three';

export const TOON_GRADIENT_TEXELS_V1 = 256;
export const MIN_TOON_BANDS_V1 = 2;
export const MAX_TOON_BANDS_V1 = 8;

function assertBands(bands: number): void {
	if (!Number.isInteger(bands) || bands < MIN_TOON_BANDS_V1 || bands > MAX_TOON_BANDS_V1) {
		throw new RangeError('INVALID_TOON_BANDS');
	}
}

/** Q(d) = round(d * (k - 1)) / (k - 1), with d = clamp(N.L, 0, 1). */
export function toonBandV1(dotNL: number, bands: number): number {
	assertBands(bands);
	const d = Number.isFinite(dotNL) ? Math.min(1, Math.max(0, dotNL)) : 0;
	return Math.round(d * (bands - 1)) / (bands - 1);
}

/** CPU reference for one surface point. A zero-length or non-finite vector is unlit, never NaN. */
export function toonLightV1(normal: readonly [number, number, number], light: readonly [number, number, number], bands: number): number {
	const lengths = Math.hypot(...normal) * Math.hypot(...light);
	if (!(lengths > 0) || !Number.isFinite(lengths)) return toonBandV1(0, bands);
	return toonBandV1((normal[0] * light[0] + normal[1] * light[1] + normal[2] * light[2]) / lengths, bands);
}

/** Replaces zero-length or non-finite xyz normals with +Y, in place. Returns how many were replaced. */
export function sanitizeNormalsV1(normals: Float32Array): number {
	if (normals.length % 3 !== 0) throw new RangeError('INVALID_NORMAL_BUFFER');
	let replaced = 0;
	for (let i = 0; i < normals.length; i += 3) {
		const length = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
		if (length > 0 && Number.isFinite(length)) continue;
		normals.set([0, 1, 0], i);
		replaced++;
	}
	return replaced;
}

/** Three.js samples the gradient map at u = N.L * 0.5 + 0.5, so the texels span N.L from -1 to 1. */
export function buildToonGradientPixelsV1(bands: number): Uint8Array {
	assertBands(bands);
	return Uint8Array.from({ length: TOON_GRADIENT_TEXELS_V1 }, (_, i) => {
		const dotNL = ((i + 0.5) / TOON_GRADIENT_TEXELS_V1) * 2 - 1;
		return Math.round(toonBandV1(dotNL, bands) * 255);
	});
}

/** Expands 0..3 CHR palette indices (see chrBankToIndexPixelsV1) to RGBA using four 0xRRGGBB colours. */
export function chrIndexPixelsToRgbaV1(indices: Uint8Array, palette: readonly [number, number, number, number]): Uint8Array {
	const out = new Uint8Array(indices.length * 4);
	for (let i = 0; i < indices.length; i++) {
		const colour = palette[indices[i]!];
		if (colour === undefined) throw new RangeError('PALETTE_INDEX_OUT_OF_RANGE');
		out.set([(colour >> 16) & 0xff, (colour >> 8) & 0xff, colour & 0xff, 0xff], i * 4);
	}
	return out;
}

export function createToonMaterialV1(options: { bands?: number; color?: number; map?: THREE.Texture } = {}): THREE.MeshToonMaterial {
	const gradientMap = new THREE.DataTexture(buildToonGradientPixelsV1(options.bands ?? 4), TOON_GRADIENT_TEXELS_V1, 1, THREE.RedFormat);
	gradientMap.minFilter = THREE.NearestFilter;
	gradientMap.magFilter = THREE.NearestFilter;
	gradientMap.generateMipmaps = false;
	gradientMap.needsUpdate = true;
	return new THREE.MeshToonMaterial({ color: options.color ?? 0xffffff, map: options.map ?? null, gradientMap });
}
