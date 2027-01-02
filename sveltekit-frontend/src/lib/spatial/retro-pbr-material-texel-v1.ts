/** Experimental derived material payload. NOT a canonical PSW1/CHR3D section. */
import { packSpatialMatrixV1, WORLD_PACKET_TARGET_BYTES_V1, WORLD_PACKET_MAX_BYTES_V1 } from './chr3d-world-tile-codec-v1.js';

export const RETRO_PBR_MATERIAL_REVISION_V1 = 'atlas-retro-pbr-material-experimental-v1' as const;
export const RETRO_PBR_PALETTE_BYTES_V1 = 128; // 16 RGBA8 sRGB + 16 RGBA8 tangent normals
export type NormalV1 = readonly [number, number, number];
type TexelV1 = { color: number; normal: number; roughness: number; ao: number };

export function packMaterialTexelV1(color: number, normal: number, roughness: number, ao: number): number {
	for (const v of [color, normal, roughness, ao]) {
		if (!Number.isInteger(v) || v < 0 || v > 15) throw new RangeError('Expected uint4');
	}
	return color | (normal << 4) | (roughness << 8) | (ao << 12);
}

export function unpackMaterialTexelV1(v: number): TexelV1 {
	if (!Number.isInteger(v) || v < 0 || v > 65535) throw new RangeError('Expected uint16');
	return { color: v & 15, normal: (v >>> 4) & 15, roughness: (v >>> 8) & 15, ao: (v >>> 12) & 15 };
}

function unit(v: NormalV1): NormalV1 {
	if (v.length !== 3) throw new RangeError('Expected three normal components');
	const length = Math.hypot(...v);
	if (!Number.isFinite(length) || length <= 1e-12 || v[2] < 0) throw new RangeError('Expected nonzero finite tangent normal on +Z hemisphere');
	return [v[0] / length, v[1] / length, v[2] / length];
}
function dot(a: NormalV1, b: NormalV1): number {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function nearest(v: NormalV1, centers: readonly NormalV1[]): number {
	let best = 0;
	for (let i = 1; i < centers.length; i++) if (dot(v, centers[i]!) > dot(v, centers[best]!)) best = i;
	return best;
}
export function decodeNormalPaletteEntryV1(bytes: Uint8Array, index: number): NormalV1 {
	if (bytes.length !== 64 || !Number.isInteger(index) || index < 0 || index > 15) throw new RangeError('Invalid normal palette');
	const p = index * 4;
	return unit([bytes[p]! / 127.5 - 1, bytes[p + 1]! / 127.5 - 1, bytes[p + 2]! / 127.5 - 1]);
}

/** Deterministic spherical k-means: farthest-first seeds, stable ties, bounded iterations.
 * Determinism is for the same ordered input on this TS implementation. Duplicate centers
 * are valid when there are fewer than sixteen distinct directions.
 * Assign indices AFTER RGBA8 quantization, to measure what the shader actually receives.
 */
export function buildNormalPaletteV1(normals: readonly NormalV1[], iterations = 12) {
	if (!normals.length || normals.length > 16384 || !Number.isInteger(iterations) || iterations < 1 || iterations > 32)
		throw new RangeError('Invalid normal sample count or iterations');
	const samples = normals.map(unit);
	const centers: NormalV1[] = [samples[0]!];
	while (centers.length < 16) {
		let candidate = samples[0]!, worst = Infinity;
		for (const n of samples) {
			const similarity = dot(n, centers[nearest(n, centers)]!);
			if (similarity < worst) { worst = similarity; candidate = n; }
		}
		centers.push(candidate);
	}
	for (let step = 0; step < iterations; step++) {
		const sums = Array.from({ length: 16 }, () => [0, 0, 0] as [number, number, number]);
		for (const n of samples) {
			const sum = sums[nearest(n, centers)]!;
			sum[0] += n[0]; sum[1] += n[1]; sum[2] += n[2];
		}
		for (let k = 0; k < 16; k++) if (Math.hypot(...sums[k]!) > 1e-12) centers[k] = unit(sums[k]!);
	}
	const palette = new Uint8Array(64);
	centers.forEach((n, i) => palette.set([...n.map(x => Math.round((x + 1) * 127.5)), 255], i * 4));
	const decoded = centers.map((_, i) => decodeNormalPaletteEntryV1(palette, i));
	const indices = Uint8Array.from(samples, n => nearest(n, decoded));
	const errors = samples.map((n, i) => Math.acos(Math.max(-1, Math.min(1, dot(n, decoded[indices[i]!]!)))) * 180 / Math.PI);
	const sorted = [...errors].sort((a, b) => a - b);
	return { palette, indices, angularErrorDegrees: {
		mean: errors.reduce((a, b) => a + b, 0) / errors.length,
		p95: sorted[Math.ceil(0.95 * sorted.length) - 1]!,
		max: sorted[sorted.length - 1]!
	} };
}

export interface RetroPbrMaterialAssetV1 {
	readonly revision: typeof RETRO_PBR_MATERIAL_REVISION_V1;
	readonly width: number;
	readonly height: number;
	readonly colorPalette: Uint8Array; // opaque sRGB RGBA8
	readonly normalPalette: Uint8Array; // non-color tangent-space RGB UNORM, A=255
	readonly texelsLE: Uint8Array; // top-left row major, always little endian
	readonly payloadBytes: number; // bytes only, excludes envelope, mip levels and GPU padding
	readonly provenance: 'generated-material';
}

export function validateRetroPbrMaterialV1(asset: RetroPbrMaterialAssetV1): void {
	const { width, height, colorPalette, normalPalette, texelsLE } = asset;
	if (asset.revision !== RETRO_PBR_MATERIAL_REVISION_V1 || asset.provenance !== 'generated-material' ||
		!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 16384 ||
		colorPalette.length !== 64 || normalPalette.length !== 64 || texelsLE.length !== width * height * 2 ||
		asset.payloadBytes !== texelsLE.length + RETRO_PBR_PALETTE_BYTES_V1) throw new RangeError('Invalid Retro-PBR asset');
	for (let i = 0; i < 16; i++) {
		if (colorPalette[i * 4 + 3] !== 255 || normalPalette[i * 4 + 3] !== 255) throw new RangeError('Expected opaque palettes');
		decodeNormalPaletteEntryV1(normalPalette, i);
	}
}
function quantizeChannel(value: number): number {
	if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('Expected linear unit interval');
	return Math.round(value * 15);
}

/** The caller supplies independently authored normal and scalar channels; never infer normals from evidence colors. */
export function buildRetroPbrMaterialAssetV1(input: {
	width: number; height: number; colorPalette: Uint8Array; colorIndices: Uint8Array;
	normals: readonly NormalV1[]; roughness: ArrayLike<number>; ao: ArrayLike<number>;
}) {
	const { width, height, colorIndices, normals, roughness, ao } = input;
	const count = width * height;
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || count > 16384 ||
		[colorIndices.length, normals.length, roughness.length, ao.length].some(n => n !== count))
		throw new RangeError('Channel size mismatch');
	const normal = buildNormalPaletteV1(normals);
	const cells = Array.from(colorIndices, (c, i) => packMaterialTexelV1(c, normal.indices[i]!, quantizeChannel(roughness[i]!), quantizeChannel(ao[i]!)));
	const texelsLE = packSpatialMatrixV1(cells, { width, height, bitsPerCell: 16 });
	const asset: RetroPbrMaterialAssetV1 = {
		revision: RETRO_PBR_MATERIAL_REVISION_V1, width, height,
		colorPalette: input.colorPalette.slice(), normalPalette: normal.palette, texelsLE,
		payloadBytes: texelsLE.byteLength + RETRO_PBR_PALETTE_BYTES_V1, provenance: 'generated-material'
	};
	validateRetroPbrMaterialV1(asset);
	return { asset, angularErrorDegrees: normal.angularErrorDegrees };
}

/** Aggregate serialized sizes including caller-owned framing; not a PSW1 writer. */
export function planRetroPbrBudgetV1(worldBytes: number, materialBytes: number, framingBytes: number) {
	const totalBytes = worldBytes + materialBytes + framingBytes;
	if (![worldBytes, materialBytes, framingBytes, totalBytes].every(n => Number.isSafeInteger(n) && n >= 0))
		throw new RangeError('Invalid byte counts');
	return { totalBytes, withinTarget: totalBytes <= WORLD_PACKET_TARGET_BYTES_V1,
		withinHardLimit: totalBytes <= WORLD_PACKET_MAX_BYTES_V1,
		hardLimitRemaining: WORLD_PACKET_MAX_BYTES_V1 - totalBytes };
}

export interface RetroPbrUnpackedMapsV1 {
	readonly width: number;
	readonly height: number;
	readonly albedoRgba: Uint8Array;
	readonly normalRgba: Uint8Array;
	readonly roughnessRgba: Uint8Array;
	readonly aoRgba: Uint8Array;
}

/** CPU reference unpacker matching createRetroPbrTslMaterialV1 bit layout and color spaces:
 * - albedoRgba: sRGB RGBA8 from colorPalette
 * - normalRgba: linear tangent-space UNORM RGBA8 from normalPalette
 * - roughnessRgba / aoRgba: linear grayscale RGBA8 (uint4 * 255 / 15)
 */
export function unpackRetroPbrToMapsV1(asset: RetroPbrMaterialAssetV1): RetroPbrUnpackedMapsV1 {
	validateRetroPbrMaterialV1(asset);
	const count = asset.width * asset.height;
	const albedoRgba = new Uint8Array(count * 4);
	const normalRgba = new Uint8Array(count * 4);
	const roughnessRgba = new Uint8Array(count * 4);
	const aoRgba = new Uint8Array(count * 4);
	for (let i = 0; i < count; i++) {
		const word = asset.texelsLE[i * 2]! | (asset.texelsLE[i * 2 + 1]! << 8);
		const { color, normal, roughness, ao } = unpackMaterialTexelV1(word);
		const dst = i * 4;
		const cSrc = color * 4;
		albedoRgba[dst] = asset.colorPalette[cSrc]!;
		albedoRgba[dst + 1] = asset.colorPalette[cSrc + 1]!;
		albedoRgba[dst + 2] = asset.colorPalette[cSrc + 2]!;
		albedoRgba[dst + 3] = 255;
		const nSrc = normal * 4;
		normalRgba[dst] = asset.normalPalette[nSrc]!;
		normalRgba[dst + 1] = asset.normalPalette[nSrc + 1]!;
		normalRgba[dst + 2] = asset.normalPalette[nSrc + 2]!;
		normalRgba[dst + 3] = 255;
		const rByte = Math.round((roughness / 15) * 255);
		roughnessRgba[dst] = rByte;
		roughnessRgba[dst + 1] = rByte;
		roughnessRgba[dst + 2] = rByte;
		roughnessRgba[dst + 3] = 255;
		const aByte = Math.round((ao / 15) * 255);
		aoRgba[dst] = aByte;
		aoRgba[dst + 1] = aByte;
		aoRgba[dst + 2] = aByte;
		aoRgba[dst + 3] = 255;
	}
	return { width: asset.width, height: asset.height, albedoRgba, normalRgba, roughnessRgba, aoRgba };
}

/** Deterministic canonical byte layout for content hashing (revision + dims + palettes + LE texels). */
export function serializeRetroPbrCanonicalBytesV1(asset: RetroPbrMaterialAssetV1): Uint8Array {
	validateRetroPbrMaterialV1(asset);
	const revBytes = new TextEncoder().encode(asset.revision);
	const total = revBytes.byteLength + 1 + 8 + 64 + 64 + asset.texelsLE.byteLength;
	const out = new Uint8Array(total);
	const view = new DataView(out.buffer);
	let offset = 0;
	out.set(revBytes, offset);
	offset += revBytes.byteLength;
	out[offset++] = 0;
	view.setUint32(offset, asset.width, true);
	offset += 4;
	view.setUint32(offset, asset.height, true);
	offset += 4;
	out.set(asset.colorPalette, offset);
	offset += 64;
	out.set(asset.normalPalette, offset);
	offset += 64;
	out.set(asset.texelsLE, offset);
	return out;
}
