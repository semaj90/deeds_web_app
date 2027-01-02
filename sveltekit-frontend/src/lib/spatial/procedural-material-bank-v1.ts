/**
 * TEX-01 / TEX-02 / TEX-06: Deterministic CI4 (4bpp) Procedural Material Bank,
 * Exact 32-byte `MaterialDescriptor32B_v1` Codec, and `128×128 → 64×64 → 32×32 → 16×16`
 * SNES/N64 TMEM LOD Texture Pyramid.
 *
 * Reuses `chr3d-world-tile-codec-v1.ts` (`packSpatialMatrixV1`, `unpackSpatialMatrixV1`)
 * and `sha256-sync-v1.ts` (`sha256BytesHexSync`). Zero DOM, zero DB writes, zero GPU handles —
 * safe for SvelteKit 2 SSR manifest serialization and CSR on-demand texture expansion.
 */
import { buildRetroPbrMaterialAssetV1, type NormalV1 } from './retro-pbr-material-texel-v1.js';
import { sha256BytesHexSync } from '$lib/reconstruction/sha256-sync-v1.js';
import {
	packSpatialMatrixV1,
	unpackSpatialMatrixV1
} from './chr3d-world-tile-codec-v1.js';

export const MATERIAL_DESCRIPTOR_BYTES_V1 = 32;
export const N64_TMEM_BYTES_V1 = 4096; // 4 KiB RDP TMEM total

export type ProceduralMaterialKindV1 =
	| 'asphalt'
	| 'concrete'
	| 'shared_glass'
	| 'painted_metal'
	| 'vegetation'
	| 'emissive_panel'
	| 'brick'
	| 'road_markings'
	| 'brushed_steel'
	| 'ocean_swell';

export type PixelEncodingKindV1 = '2bpp' | '4bpp' | '8bpp' | 'rgba8';
export type RenderModeIdV1 = 'pbr' | 'toon' | 'n64_memory' | 'technical_evidence';

export interface ProceduralMaterialSpecV1 {
	readonly materialOrdinal: number;
	readonly textureOrdinal: number;
	readonly id: ProceduralMaterialKindV1;
	readonly label: string;
	readonly generatorKind: number; // u8
	readonly width: 32 | 64 | 128;
	readonly height: 32 | 64 | 128;
	readonly defaultSeed: number;
	readonly paletteOrdinal: number;
	readonly uvScaleU: number; // fixed 8.8 or integer repeat encoded in u16
	readonly uvScaleV: number;
	readonly roughness: number; // 0..255
	readonly metallic: number; // 0..255
	readonly emissive: number; // 0..255
	readonly opacity: number; // 0..255
	readonly shaderKind: number; // u8 (0=pbr, 1=toon, 2=n64, 3=emissive, 4=glass)
	readonly paletteHex: readonly string[]; // exactly 16 entries (64 B RGBA8)
}

export interface MaterialDescriptorV1 {
	readonly materialOrdinal: number; // u32 @0
	readonly textureOrdinal: number; // u32 @4
	readonly seed: number; // u32 @8
	readonly paletteOrdinal: number; // u16 @12
	readonly width: number; // u16 @14
	readonly height: number; // u16 @16
	readonly uvScaleU: number; // u16 @18
	readonly uvScaleV: number; // u16 @20
	readonly roughness: number; // u8 @22
	readonly metallic: number; // u8 @23
	readonly emissive: number; // u8 @24
	readonly opacity: number; // u8 @25
	readonly generatorKind: number; // u8 @26
	readonly shaderKind: number; // u8 @27
	readonly flags: number; // u16 @28
	readonly reserved: number; // u16 @30 (MUST be 0)
}

// Material ordinals are stable across scene packets. Append new recipes.
export const PROCEDURAL_MATERIAL_BANK_V1: readonly ProceduralMaterialSpecV1[] = Object.freeze([
	{
		materialOrdinal: 1, textureOrdinal: 1, id: 'asphalt', label: 'Asphalt',
		generatorKind: 0, width: 64, height: 64, defaultSeed: 101, paletteOrdinal: 0,
		uvScaleU: 4, uvScaleV: 4, roughness: 230, metallic: 8, emissive: 0, opacity: 255, shaderKind: 0,
		paletteHex: ['#1c1f24', '#22262c', '#282d34', '#2f353d', '#353c45', '#3d444e', '#444c57', '#4c5561', '#252930', '#2b3038', '#333942', '#3a404a', '#181b1f', '#525b68', '#5e6876', '#6b7584']
	},
	{
		materialOrdinal: 2, textureOrdinal: 2, id: 'concrete', label: 'Concrete',
		generatorKind: 1, width: 32, height: 32, defaultSeed: 202, paletteOrdinal: 1,
		uvScaleU: 2, uvScaleV: 2, roughness: 215, metallic: 6, emissive: 0, opacity: 255, shaderKind: 0,
		paletteHex: ['#6a6e72', '#73777b', '#7c8085', '#858a8e', '#8e9398', '#979ca1', '#a0a5aa', '#a9aeb3', '#616569', '#5a5e62', '#82868b', '#91969a', '#b2b7bc', '#bbc0c5', '#787c80', '#9ca1a6']
	},
	{
		materialOrdinal: 3, textureOrdinal: 3, id: 'shared_glass', label: 'Shared Glass',
		generatorKind: 2, width: 32, height: 32, defaultSeed: 303, paletteOrdinal: 2,
		uvScaleU: 1, uvScaleV: 1, roughness: 36, metallic: 115, emissive: 0, opacity: 204, shaderKind: 4,
		paletteHex: ['#225894', '#2b67a8', '#3476bc', '#4894d6', '#56a3e2', '#64b2ed', '#6eb8ee', '#80c6f5', '#96d1f8', '#adddf9', '#c4e8fc', '#e4f6ff', '#1c4879', '#3b84c8', '#75bef2', '#d2f0fd']
	},
	{
		materialOrdinal: 4, textureOrdinal: 4, id: 'painted_metal', label: 'Painted Metal',
		generatorKind: 3, width: 32, height: 32, defaultSeed: 404, paletteOrdinal: 3,
		uvScaleU: 1, uvScaleV: 1, roughness: 96, metallic: 165, emissive: 0, opacity: 255, shaderKind: 0,
		paletteHex: ['#6e1814', '#7e1e19', '#8f251f', '#a12d25', '#b3352c', '#c43d33', '#d4483d', '#e0564a', '#5c1410', '#842822', '#9b3029', '#b83c33', '#cb4a40', '#793b34', '#9a544a', '#d87066']
	},
	{
		materialOrdinal: 5, textureOrdinal: 5, id: 'vegetation', label: 'Vegetation',
		generatorKind: 4, width: 64, height: 64, defaultSeed: 505, paletteOrdinal: 4,
		uvScaleU: 2, uvScaleV: 2, roughness: 224, metallic: 0, emissive: 0, opacity: 255, shaderKind: 1,
		paletteHex: ['#1d381b', '#234421', '#2a5127', '#325f2f', '#3b6d37', '#457b40', '#4f8949', '#5a9753', '#162c14', '#2e582b', '#386734', '#488142', '#64a25c', '#71ae68', '#264924', '#3f743b']
	},
	{
		materialOrdinal: 6, textureOrdinal: 6, id: 'emissive_panel', label: 'Emissive Panels',
		generatorKind: 5, width: 32, height: 32, defaultSeed: 606, paletteOrdinal: 5,
		uvScaleU: 1, uvScaleV: 1, roughness: 50, metallic: 20, emissive: 230, opacity: 255, shaderKind: 3,
		paletteHex: ['#7d5824', '#996c2d', '#b58137', '#cf9642', '#e4ac52', '#f2c16b', '#f8d388', '#fde3a8', '#fff0c8', '#fff8e2', '#d79e47', '#eac06e', '#a47532', '#63441b', '#ffe8b4', '#ffffff']
	},
	{
		materialOrdinal: 7, textureOrdinal: 7, id: 'brick', label: 'Brick',
		generatorKind: 6, width: 64, height: 64, defaultSeed: 707, paletteOrdinal: 6,
		uvScaleU: 2, uvScaleV: 2, roughness: 235, metallic: 0, emissive: 0, opacity: 255, shaderKind: 1,
		paletteHex: ['#4b4844', '#58544f', '#65605a', '#6e2c22', '#7d3428', '#8c3c2f', '#9b4436', '#aa4d3d', '#b85645', '#5f251d', '#742e24', '#86382c', '#954234', '#a44a3b', '#3f3c38', '#c06250']
	},
	{
		materialOrdinal: 8, textureOrdinal: 8, id: 'road_markings', label: 'Road Markings',
		generatorKind: 7, width: 64, height: 64, defaultSeed: 808, paletteOrdinal: 7,
		uvScaleU: 2, uvScaleV: 2, roughness: 210, metallic: 0, emissive: 10, opacity: 255, shaderKind: 0,
		paletteHex: ['#1f2329', '#252a31', '#2c323b', '#343b45', '#3d4550', '#d6a428', '#e3b437', '#f0c446', '#cfc9be', '#ded9cf', '#ece8df', '#f7f5f0', '#b88c20', '#454e5a', '#9c968b', '#ffd562']
	},
	{
		materialOrdinal: 9, textureOrdinal: 9, id: 'brushed_steel', label: 'Brushed Steel',
		generatorKind: 8, width: 32, height: 32, defaultSeed: 909, paletteOrdinal: 8,
		uvScaleU: 1, uvScaleV: 1, roughness: 78, metallic: 230, emissive: 0, opacity: 255, shaderKind: 0,
		paletteHex: ['#5c6168', '#666c74', '#707780', '#7b828b', '#868e97', '#929aa4', '#9ea6b0', '#aab2bc', '#b6bec8', '#c2cad3', '#ced6de', '#dae1e8', '#52575e', '#767d86', '#8c949e', '#e4eaf0']
	},
	{
		materialOrdinal: 10, textureOrdinal: 10, id: 'ocean_swell', label: 'Ocean Swell',
		generatorKind: 9, width: 64, height: 64, defaultSeed: 1010, paletteOrdinal: 9,
		uvScaleU: 1, uvScaleV: 1, roughness: 96, metallic: 0, emissive: 0, opacity: 255, shaderKind: 0,
		paletteHex: ['#092733', '#0d3343', '#104151', '#145064', '#195d72', '#206b7b', '#29798a', '#338994', '#41999d', '#50a8a8', '#65b7b0', '#7cc6bb', '#97d4c8', '#b3e1d4', '#d1ecde', '#f1f7ec']
	}
]);

export interface RenderModeContractV1 {
	readonly id: RenderModeIdV1;
	readonly label: string;
	readonly maxCi4Size: 16 | 32 | 64 | 128;
	readonly toonBands: number;
	readonly useProceduralGlass: boolean;
	readonly wireframeOverlay: boolean;
	readonly mutatesTransforms: false;
	readonly mutatesObjectIds: false;
	readonly mutatesEvidenceProvenance: false;
}

export const RENDER_MODES_V1: readonly RenderModeContractV1[] = Object.freeze([
	{ id: 'pbr', label: 'PBR Reconstruction', maxCi4Size: 128, toonBands: 0, useProceduralGlass: true, wireframeOverlay: false, mutatesTransforms: false, mutatesObjectIds: false, mutatesEvidenceProvenance: false },
	{ id: 'toon', label: 'Toon Shader', maxCi4Size: 64, toonBands: 4, useProceduralGlass: true, wireframeOverlay: false, mutatesTransforms: false, mutatesObjectIds: false, mutatesEvidenceProvenance: false },
	{ id: 'n64_memory', label: 'N64 Memory Mode', maxCi4Size: 32, toonBands: 3, useProceduralGlass: false, wireframeOverlay: false, mutatesTransforms: false, mutatesObjectIds: false, mutatesEvidenceProvenance: false },
	{ id: 'technical_evidence', label: 'Technical Evidence', maxCi4Size: 32, toonBands: 0, useProceduralGlass: false, wireframeOverlay: true, mutatesTransforms: false, mutatesObjectIds: false, mutatesEvidenceProvenance: false }
]);

function hash2d(x: number, y: number, seed: number): number {
	let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
	h = ((h ^ (h >>> 13)) * 1274126177) | 0;
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hexPaletteToRgbaBytesV1(paletteHex: readonly string[]): Uint8Array {
	if (paletteHex.length !== 16) throw new RangeError(`PALETTE_MUST_HAVE_16_COLORS:${paletteHex.length}`);
	const out = new Uint8Array(64);
	for (let i = 0; i < 16; i++) {
		const clean = paletteHex[i]!.replace('#', '');
		if (clean.length !== 6) throw new RangeError(`PALETTE_HEX_INVALID:${paletteHex[i]}`);
		out[i * 4] = parseInt(clean.slice(0, 2), 16);
		out[i * 4 + 1] = parseInt(clean.slice(2, 4), 16);
		out[i * 4 + 2] = parseInt(clean.slice(4, 6), 16);
		out[i * 4 + 3] = 255;
	}
	return out;
}

/** Deterministic 4bpp palette index matrix (`0..15`) for any material kind, resolution, and seed. */
export function generateMaterialIndicesV1(
	kind: ProceduralMaterialKindV1,
	size: 16 | 32 | 64 | 128,
	seed: number
): Uint8Array {
	const out = new Uint8Array(size * size);
	const phase = kind === 'ocean_swell' ? Math.PI * 2 * hash2d(0, 0, seed) : 0;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const n = hash2d(x, y, seed);
			let idx = 0;
			switch (kind) {
				case 'asphalt': {
					const speck = n > 0.94 ? 14 : n > 0.85 ? 11 : Math.floor(n * 8);
					idx = speck;
					break;
				}
				case 'concrete': {
					const seam = x === 0 || y === 0 ? 9 : 0;
					idx = seam || Math.min(15, Math.floor(n * 8 + ((x + y) & 1)));
					break;
				}
				case 'shared_glass': {
					const diag = (x + y) / Math.max(1, (size - 1) * 2);
					const glint = Math.abs(diag - 0.46) < 0.06 ? 11 : Math.abs(diag - 0.46) < 0.12 ? 9 : 0;
					idx = glint || Math.min(15, Math.floor(diag * 10 + n * 1.2));
					break;
				}
				case 'painted_metal': {
					const wear = n > 0.93 ? 13 : n > 0.88 ? 14 : 0;
					const streak = Math.floor(hash2d(x >> 2, y, seed + 17) * 4);
					idx = wear || Math.min(12, 2 + streak + (n > 0.5 ? 2 : 0));
					break;
				}
				case 'vegetation': {
					const cluster = hash2d(x >> 1, y >> 1, seed + 31);
					idx = Math.min(15, Math.floor(cluster * 10 + n * 5));
					break;
				}
				case 'emissive_panel': {
					const border = x <= 1 || y <= 1 || x >= size - 2 || y >= size - 2;
					const bar = x % Math.max(4, size >> 2) === 0;
					const d = Math.hypot((x - size / 2) / (size / 2), (y - size / 2) / (size / 2));
					idx = border ? 13 : bar ? 1 : Math.min(15, Math.max(4, Math.floor((1 - Math.min(1, d)) * 11 + 4)));
					break;
				}
				case 'brick': {
					const rowH = Math.max(4, size >> 3);
					const colW = rowH * 2;
					const row = Math.floor(y / rowH);
					const mortarY = y % rowH === 0;
					const offsetX = (x + (row & 1) * (colW >> 1)) % size;
					const mortarX = offsetX % colW === 0;
					if (mortarY || mortarX) idx = Math.floor(n * 3);
					else idx = 3 + Math.min(12, Math.floor(hash2d(Math.floor(offsetX / colW), row, seed) * 7 + n * 3));
					break;
				}
				case 'road_markings': {
					const stripeX = Math.abs(x - size / 2) < Math.max(2, size * 0.08);
					const dash = y % Math.max(8, size >> 2) < Math.max(5, size * 0.16);
					const crosswalk = y >= size * 0.72 && y <= size * 0.9 && (x % Math.max(4, size >> 3)) < Math.max(2, size >> 4);
					idx = crosswalk ? 9 + Math.floor(n * 3) : stripeX && dash ? 5 + Math.floor(n * 3) : Math.floor(n * 5);
					break;
				}
				case 'brushed_steel': {
					const streak = hash2d(x >> 3, y, seed + 53);
					idx = Math.min(15, Math.floor(streak * 11 + n * 4));
					break;
				}
				case 'ocean_swell': {
					// Integer wave frequencies make this original texture wrap across both axes.
					const u = Math.PI * 2 * (x + 0.5) / size;
					const v = Math.PI * 2 * (y + 0.5) / size;
					const swell = 0.58 * Math.sin(u + 3 * v + phase)
						+ 0.27 * Math.sin(3 * u - 2 * v + phase * 1.7)
						+ 0.15 * Math.sin(7 * u + 5 * v + phase * 2.3);
					const foam = Math.max(0, (swell - 0.64) * 2.4);
					idx = Math.min(15, Math.max(0, Math.round(6 + 5 * swell + 8 * foam)));
					break;
				}
			}
			out[y * size + x] = idx & 0x0f;
		}
	}
	return out;
}

export function encodePixelPayloadSizeV1(
	size: 16 | 32 | 64 | 128,
	encoding: PixelEncodingKindV1
): { packedBytes: number; rgbaBytes: number; paletteBytes: number; reductionPct: number } {
	const px = size * size;
	const rgbaBytes = px * 4;
	const bpp = encoding === '2bpp' ? 2 : encoding === '4bpp' ? 4 : encoding === '8bpp' ? 8 : 32;
	const packedBytes = (px * bpp + 7) >> 3;
	const paletteBytes = encoding === '2bpp' ? 16 : encoding === '4bpp' ? 64 : encoding === '8bpp' ? 1024 : 0;
	const reductionPct = Number(((1 - (packedBytes + paletteBytes) / rgbaBytes) * 100).toFixed(1));
	return { packedBytes, rgbaBytes, paletteBytes, reductionPct };
}

export function packCi4IndicesV1(indices: Uint8Array, size: 16 | 32 | 64 | 128): Uint8Array {
	return packSpatialMatrixV1(Array.from(indices), { width: size, height: size, bitsPerCell: 4 });
}

export function unpackCi4IndicesV1(blob: Uint8Array, size: 16 | 32 | 64 | 128): Uint8Array {
	return Uint8Array.from(unpackSpatialMatrixV1(blob, { width: size, height: size, bitsPerCell: 4 }));
}

export function decodeCi4ToRgbaV1(indices: Uint8Array, paletteHex: readonly string[]): Uint8Array {
	const pal = hexPaletteToRgbaBytesV1(paletteHex);
	const out = new Uint8Array(indices.length * 4);
	for (let i = 0; i < indices.length; i++) {
		const p = (indices[i]! & 0x0f) * 4;
		out[i * 4] = pal[p]!;
		out[i * 4 + 1] = pal[p + 1]!;
		out[i * 4 + 2] = pal[p + 2]!;
		out[i * 4 + 3] = pal[p + 3]!;
	}
	return out;
}

export interface Ci4LodRungV1 {
	readonly size: 128 | 64 | 32 | 16;
	readonly lodTier: 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3';
	readonly packedBytes: number;
	readonly fitsN64Tmem4KiB: boolean;
	readonly packedBlob: Uint8Array;
	readonly sha256: string;
}

/**
 * SNES/N64 CI4 4bpp LOD texture ladder (`128² → 64² → 32² → 16²`, total `10,880 B` packed).
 * Downsamples by deterministic top-left sampling, keeping indices strictly in `0..15`.
 */
export function buildCi4LodPyramidV1(
	baseIndices128: Uint8Array,
	kind: ProceduralMaterialKindV1
): Ci4LodRungV1[] {
	if (baseIndices128.length !== 128 * 128) {
		throw new RangeError(`CI4_PYRAMID_REQUIRES_128x128:${kind}:${baseIndices128.length}`);
	}
	const downsample = (src: Uint8Array, srcSize: number): Uint8Array => {
		const dstSize = srcSize >> 1;
		const dst = new Uint8Array(dstSize * dstSize);
		for (let y = 0; y < dstSize; y++) {
			for (let x = 0; x < dstSize; x++) {
				// Deterministic representative pick (keeps crisp indexed palette edges, no blur smear)
				dst[y * dstSize + x] = src[(y * 2) * srcSize + (x * 2)]! & 0x0f;
			}
		}
		return dst;
	};

	const l0 = baseIndices128;
	const l1 = downsample(l0, 128);
	const l2 = downsample(l1, 64);
	const l3 = downsample(l2, 32);

	const rungs: Array<{ size: 128 | 64 | 32 | 16; lodTier: 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3'; data: Uint8Array }> = [
		{ size: 128, lodTier: 'LOD0', data: l0 },
		{ size: 64, lodTier: 'LOD1', data: l1 },
		{ size: 32, lodTier: 'LOD2', data: l2 },
		{ size: 16, lodTier: 'LOD3', data: l3 }
	];
	return rungs.map((r) => {
		const packedBlob = packCi4IndicesV1(r.data, r.size);
		return {
			size: r.size,
			lodTier: r.lodTier,
			packedBytes: packedBlob.byteLength,
			fitsN64Tmem4KiB: packedBlob.byteLength + 64 <= N64_TMEM_BYTES_V1,
			packedBlob,
			sha256: sha256BytesHexSync(packedBlob)
		};
	});
}

/** Exact 32-byte little-endian `MaterialDescriptor32B_v1` encoder (`256` materials = `8 KiB`). */
export function packMaterialDescriptor32bV1(d: MaterialDescriptorV1): Uint8Array {
	if (d.reserved !== 0) throw new RangeError(`MATERIAL_RESERVED_NONZERO:${d.reserved}`);
	const out = new Uint8Array(MATERIAL_DESCRIPTOR_BYTES_V1);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, d.materialOrdinal >>> 0, true);
	dv.setUint32(4, d.textureOrdinal >>> 0, true);
	dv.setUint32(8, d.seed >>> 0, true);
	dv.setUint16(12, d.paletteOrdinal & 0xffff, true);
	dv.setUint16(14, d.width & 0xffff, true);
	dv.setUint16(16, d.height & 0xffff, true);
	dv.setUint16(18, d.uvScaleU & 0xffff, true);
	dv.setUint16(20, d.uvScaleV & 0xffff, true);
	dv.setUint8(22, d.roughness & 0xff);
	dv.setUint8(23, d.metallic & 0xff);
	dv.setUint8(24, d.emissive & 0xff);
	dv.setUint8(25, d.opacity & 0xff);
	dv.setUint8(26, d.generatorKind & 0xff);
	dv.setUint8(27, d.shaderKind & 0xff);
	dv.setUint16(28, d.flags & 0xffff, true);
	dv.setUint16(30, 0, true);
	return out;
}

export function unpackMaterialDescriptor32bV1(blob: Uint8Array): MaterialDescriptorV1 {
	if (blob.byteLength !== MATERIAL_DESCRIPTOR_BYTES_V1) {
		throw new RangeError(`MATERIAL_DESCRIPTOR_LEN_INVALID:${blob.byteLength}`);
	}
	const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
	const reserved = dv.getUint16(30, true);
	if (reserved !== 0) throw new RangeError(`MATERIAL_RESERVED_NONZERO:${reserved}`);
	return {
		materialOrdinal: dv.getUint32(0, true),
		textureOrdinal: dv.getUint32(4, true),
		seed: dv.getUint32(8, true),
		paletteOrdinal: dv.getUint16(12, true),
		width: dv.getUint16(14, true),
		height: dv.getUint16(16, true),
		uvScaleU: dv.getUint16(18, true),
		uvScaleV: dv.getUint16(20, true),
		roughness: dv.getUint8(22),
		metallic: dv.getUint8(23),
		emissive: dv.getUint8(24),
		opacity: dv.getUint8(25),
		generatorKind: dv.getUint8(26),
		shaderKind: dv.getUint8(27),
		flags: dv.getUint16(28, true),
		reserved
	};
}

export function specToDescriptorV1(spec: ProceduralMaterialSpecV1, seed = spec.defaultSeed): MaterialDescriptorV1 {
	return {
		materialOrdinal: spec.materialOrdinal,
		textureOrdinal: spec.textureOrdinal,
		seed,
		paletteOrdinal: spec.paletteOrdinal,
		width: spec.width,
		height: spec.height,
		uvScaleU: spec.uvScaleU,
		uvScaleV: spec.uvScaleV,
		roughness: spec.roughness,
		metallic: spec.metallic,
		emissive: spec.emissive,
		opacity: spec.opacity,
		generatorKind: spec.generatorKind,
		shaderKind: spec.shaderKind,
		flags: 0,
		reserved: 0
	};
}

/**
 * SvelteKit 2 SSR-safe manifest (compact JSON only — zero GPU handles, zero raw RGBA buffers).
 * CSR expands textures lazily via `generateMaterialIndicesV1` + `decodeCi4ToRgbaV1`.
 */
export function buildMaterialBankManifestV1() {
	let totalPackedPixelBytes = 0;
	let totalPaletteBytes = 0;
	const entries = PROCEDURAL_MATERIAL_BANK_V1.map((spec) => {
		const idx = generateMaterialIndicesV1(spec.id, spec.width, spec.defaultSeed);
		const packed = packCi4IndicesV1(idx, spec.width);
		const desc = packMaterialDescriptor32bV1(specToDescriptorV1(spec));
		totalPackedPixelBytes += packed.byteLength;
		totalPaletteBytes += 64;
		return {
			id: spec.id,
			label: spec.label,
			width: spec.width,
			height: spec.height,
			packedPixelBytes: packed.byteLength,
			paletteBytes: 64,
			fitsN64Tmem4KiB: packed.byteLength + 64 <= N64_TMEM_BYTES_V1,
			pixelSha256: sha256BytesHexSync(packed),
			descriptorSha256: sha256BytesHexSync(desc)
		};
	});
	return {
		schema: 'atlas.material-bank-manifest.v1',
		materialCount: entries.length,
		totalPackedPixelBytes,
		totalPaletteBytes,
		totalBytes: totalPackedPixelBytes + totalPaletteBytes,
		descriptorDict256Bytes: 256 * MATERIAL_DESCRIPTOR_BYTES_V1,
		canonicalAuthority: false,
		entries
	};
}

export const N64_CI4_TLUT_RGBA16_BYTES_V1 = 32; // 16 entries * 2 bytes (big-endian RGBA 5-5-5-1)

/**
 * Encodes a 16-entry hex palette (`#RRGGBB` or `#RRGGBBAA`) into big-endian N64 `RGBA16` (5-5-5-1)
 * TLUT bytes (`32 B`) compatible with Tiny3D (HailToDodongo) / libdragon `CI4` textures.
 */
export function encodePaletteToN64Rgba16BeV1(paletteHex: readonly string[]): Uint8Array {
	if (paletteHex.length !== 16) {
		throw new RangeError(`N64_CI4_TLUT_REQUIRES_16_COLORS:${paletteHex.length}`);
	}
	const out = new Uint8Array(N64_CI4_TLUT_RGBA16_BYTES_V1);
	const view = new DataView(out.buffer);
	for (let i = 0; i < 16; i++) {
		const hex = paletteHex[i]!.trim().replace(/^#/, '');
		if (hex.length !== 6 && hex.length !== 8) {
			throw new RangeError(`INVALID_HEX_COLOR:${i}:${paletteHex[i]}`);
		}
		const r = Number.parseInt(hex.slice(0, 2), 16);
		const g = Number.parseInt(hex.slice(2, 4), 16);
		const b = Number.parseInt(hex.slice(4, 6), 16);
		const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) : 255;
		if ([r, g, b, a].some((v) => !Number.isFinite(v))) {
			throw new RangeError(`INVALID_HEX_COLOR:${i}:${paletteHex[i]}`);
		}
		const r5 = Math.round((r * 31) / 255) & 0x1f;
		const g5 = Math.round((g * 31) / 255) & 0x1f;
		const b5 = Math.round((b * 31) / 255) & 0x1f;
		const a1 = a >= 128 ? 1 : 0;
		view.setUint16(i * 2, (r5 << 11) | (g5 << 6) | (b5 << 1) | a1, false);
	}
	return out;
}

export interface Tiny3dCi4TextureAssetV1 {
	readonly schema: 'atlas.tiny3d-ci4-texture.v1';
	readonly id: string;
	readonly width: 16 | 32 | 64;
	readonly height: 16 | 32 | 64;
	readonly format: 'CI4';
	/** Explicit nibble convention distinguishing CHR3D/CPU (LOW_NIBBLE_FIRST) from N64 RDP hardware (HIGH_NIBBLE_FIRST). */
	readonly ci4NibbleOrder: 'LOW_NIBBLE_FIRST' | 'HIGH_NIBBLE_FIRST';
	readonly tlutFormat: 'RGBA16_BE_5551';
	readonly packedCi4Bytes: number;
	readonly tlutBytes: 32;
	readonly totalTmemBytes: number;
	readonly fitsN64Tmem4KiB: true;
	readonly ci4Sha256: string;
	readonly tlutSha256: string;
	readonly packedCi4: Uint8Array;
	readonly tlutRgba16Be: Uint8Array;
	readonly canonicalAuthority: false;
}

/** Swap low/high 4-bit nibbles per byte to convert between CHR3D LOW_NIBBLE_FIRST and N64 RDP/Tiny3D HIGH_NIBBLE_FIRST. */
export function swapCi4NibbleOrderV1(packed: Uint8Array): Uint8Array {
	const out = new Uint8Array(packed.byteLength);
	for (let i = 0; i < packed.byteLength; i++) {
		const b = packed[i]!;
		out[i] = ((b & 0x0f) << 4) | ((b >>> 4) & 0x0f);
	}
	return out;
}

/** Pack CI4 indices in N64 RDP / Tiny3D hardware order: `(even << 4) | odd` (matches `masked_relief_glb_v1.py`). */
export function packCi4HighNibbleFirstV1(indices: Uint8Array, size: 16 | 32 | 64 | 128): Uint8Array {
	if (indices.length !== size * size) {
		throw new RangeError(`CI4_HIGH_NIBBLE_LENGTH_MISMATCH:${indices.length}!=${size * size}`);
	}
	const out = new Uint8Array((indices.length + 1) >> 1);
	for (let i = 0; i < out.byteLength; i++) {
		const even = indices[i * 2]! & 0x0f;
		const odd = (indices[i * 2 + 1] ?? 0) & 0x0f;
		out[i] = (even << 4) | odd;
	}
	return out;
}

/**
 * Builds a Tiny3D / N64 `4 KiB` TMEM-compliant `CI4` + big-endian `RGBA16` TLUT texture payload.
 * Fails closed if the combined pixel + TLUT footprint exceeds `N64_TMEM_BYTES_V1` (`4,096 B`).
 */
export function buildTiny3dCi4TextureAssetV1(
	id: string,
	indices: Uint8Array,
	size: 16 | 32 | 64 | 128,
	paletteHex: readonly string[]
): Tiny3dCi4TextureAssetV1 {
	const packedCi4 = packCi4IndicesV1(indices, size);
	const tlutRgba16Be = encodePaletteToN64Rgba16BeV1(paletteHex);
	const totalTmemBytes = packedCi4.byteLength + tlutRgba16Be.byteLength;
	if (totalTmemBytes > N64_TMEM_BYTES_V1 || size === 128) {
		throw new RangeError(
			`TINY3D_CI4_EXCEEDS_N64_TMEM_4KIB:${id}:${size}x${size}:${totalTmemBytes}`
		);
	}
	return {
		schema: 'atlas.tiny3d-ci4-texture.v1',
		id,
		width: size,
		height: size,
		format: 'CI4',
		ci4NibbleOrder: 'LOW_NIBBLE_FIRST',
		tlutFormat: 'RGBA16_BE_5551',
		packedCi4Bytes: packedCi4.byteLength,
		tlutBytes: 32,
		totalTmemBytes,
		fitsN64Tmem4KiB: true,
		ci4Sha256: sha256BytesHexSync(packedCi4),
		tlutSha256: sha256BytesHexSync(tlutRgba16Be),
		packedCi4,
		tlutRgba16Be,
		canonicalAuthority: false
	};
}

/** Experimental Retro-PBR derivative of the existing CI4 bank. No source mesh or
 * evidence identity is modified; author-supplied tangent normals/AO remain illustrative.
 */
export function buildRetroPbrProceduralMaterialV1(
	spec: ProceduralMaterialSpecV1,
	size: 16 | 32 | 64 | 128,
	channels: { normals: readonly NormalV1[]; roughness: ArrayLike<number>; ao: ArrayLike<number> },
	seed = spec.defaultSeed
) {
	if (![16, 32, 64, 128].includes(size)) throw new RangeError('Invalid material size');
	if (spec.paletteHex.some(hex => !/^#?[0-9a-fA-F]{6}$/.test(hex))) throw new RangeError('Invalid palette hex');
	return buildRetroPbrMaterialAssetV1({
		width: size, height: size, colorPalette: hexPaletteToRgbaBytesV1(spec.paletteHex),
		colorIndices: generateMaterialIndicesV1(spec.id, size, seed),
		normals: channels.normals, roughness: channels.roughness, ao: channels.ao
	});
}
