/**
 * NES-inspired deduplicated 8x8 tile dictionary codec (NES-TILE-01).
 *
 * Supports:
 * - 2bpp NES PPU dual-bitplane tiles (16 bytes per 8x8 tile: plane 0 [0..7], plane 1 [8..15])
 * - 4bpp CI4 packed nibble tiles (32 bytes per 8x8 tile)
 *
 * Deduplicates identical 8x8 tiles into a compact tile dictionary + Uint16 tileMap,
 * proving exact lossless round-trip reconstruction of indexed procedural materials.
 */
export const NES_TILE_DICT_REVISION_V1 = 'atlas-nes-tile-dictionary-v1' as const;
export const NES_TILE_SIZE_V1 = 8 as const;
export const NES_TILE_2BPP_BYTES_V1 = 16 as const;
export const CI4_TILE_4BPP_BYTES_V1 = 32 as const;

export type TileBppV1 = 2 | 4;

export function packNesTile2bppV1(indices8x8: Uint8Array): Uint8Array {
	if (indices8x8.length !== 64) throw new RangeError('NES_TILE_EXPECTED_64_PIXELS');
	const out = new Uint8Array(NES_TILE_2BPP_BYTES_V1);
	for (let y = 0; y < 8; y++) {
		let p0 = 0;
		let p1 = 0;
		for (let x = 0; x < 8; x++) {
			const v = indices8x8[y * 8 + x]!;
			if (v > 3) throw new RangeError(`NES_TILE_2BPP_OUT_OF_RANGE:${v}`);
			const bit = 7 - x;
			p0 |= (v & 1) << bit;
			p1 |= ((v >>> 1) & 1) << bit;
		}
		out[y] = p0;
		out[y + 8] = p1;
	}
	return out;
}

export function unpackNesTile2bppV1(bytes16: Uint8Array): Uint8Array {
	if (bytes16.length !== NES_TILE_2BPP_BYTES_V1) throw new RangeError('NES_TILE_EXPECTED_16_BYTES');
	const out = new Uint8Array(64);
	for (let y = 0; y < 8; y++) {
		const p0 = bytes16[y]!;
		const p1 = bytes16[y + 8]!;
		for (let x = 0; x < 8; x++) {
			const bit = 7 - x;
			out[y * 8 + x] = ((p0 >>> bit) & 1) | (((p1 >>> bit) & 1) << 1);
		}
	}
	return out;
}

export function packCi4Tile4bppV1(indices8x8: Uint8Array): Uint8Array {
	if (indices8x8.length !== 64) throw new RangeError('CI4_TILE_EXPECTED_64_PIXELS');
	const out = new Uint8Array(CI4_TILE_4BPP_BYTES_V1);
	for (let i = 0; i < 32; i++) {
		const lo = indices8x8[i * 2]!;
		const hi = indices8x8[i * 2 + 1]!;
		if (lo > 15 || hi > 15) throw new RangeError('CI4_TILE_4BPP_OUT_OF_RANGE');
		out[i] = lo | (hi << 4);
	}
	return out;
}

export function unpackCi4Tile4bppV1(bytes32: Uint8Array): Uint8Array {
	if (bytes32.length !== CI4_TILE_4BPP_BYTES_V1) throw new RangeError('CI4_TILE_EXPECTED_32_BYTES');
	const out = new Uint8Array(64);
	for (let i = 0; i < 32; i++) {
		const b = bytes32[i]!;
		out[i * 2] = b & 15;
		out[i * 2 + 1] = (b >>> 4) & 15;
	}
	return out;
}

export interface DeduplicatedTileDictionaryV1 {
	readonly revision: typeof NES_TILE_DICT_REVISION_V1;
	readonly width: number;
	readonly height: number;
	readonly tilesX: number;
	readonly tilesY: number;
	readonly bpp: TileBppV1;
	readonly bytesPerTile: 16 | 32;
	readonly rawTileCount: number;
	readonly uniqueTileCount: number;
	readonly dedupRatio: number;
	readonly dictionaryBytes: number;
	readonly tileMapBytes: number;
	readonly totalPackedBytes: number;
	readonly rawRgba8Bytes: number;
	readonly savingsVsRgba8Pct: number;
	readonly tiles: readonly Uint8Array[];
	readonly tileMap: Uint16Array;
}

function tileHexKey(tile: Uint8Array): string {
	let key = '';
	for (let i = 0; i < tile.length; i++) {
		key += tile[i]!.toString(16).padStart(2, '0');
	}
	return key;
}

export function buildDeduplicatedTileDictionaryV1(
	indices: Uint8Array,
	width: number,
	height: number,
	bpp: TileBppV1 = 4
): DeduplicatedTileDictionaryV1 {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8 || width % 8 !== 0 || height % 8 !== 0) {
		throw new RangeError('NES_TILE_DICT_DIMENSIONS_MUST_BE_MULTIPLE_OF_8');
	}
	if (indices.length !== width * height) {
		throw new RangeError('NES_TILE_DICT_LENGTH_MISMATCH');
	}
	const tilesX = width / 8;
	const tilesY = height / 8;
	const rawTileCount = tilesX * tilesY;
	const tileMap = new Uint16Array(rawTileCount);
	const tiles: Uint8Array[] = [];
	const seen = new Map<string, number>();
	const scratch = new Uint8Array(64);
	const bytesPerTile: 16 | 32 = bpp === 2 ? 16 : 32;

	for (let ty = 0; ty < tilesY; ty++) {
		for (let tx = 0; tx < tilesX; tx++) {
			for (let py = 0; py < 8; py++) {
				const rowStart = (ty * 8 + py) * width + tx * 8;
				for (let px = 0; px < 8; px++) {
					const val = indices[rowStart + px]!;
					scratch[py * 8 + px] = bpp === 2 ? val & 3 : val & 15;
				}
			}
			const packed = bpp === 2 ? packNesTile2bppV1(scratch) : packCi4Tile4bppV1(scratch);
			const key = tileHexKey(packed);
			let dictIdx = seen.get(key);
			if (dictIdx === undefined) {
				dictIdx = tiles.length;
				if (dictIdx > 65535) throw new RangeError('NES_TILE_DICT_OVERFLOW_UINT16');
				seen.set(key, dictIdx);
				tiles.push(packed);
			}
			tileMap[ty * tilesX + tx] = dictIdx;
		}
	}

	const dictionaryBytes = tiles.length * bytesPerTile;
	const tileMapBytes = tileMap.byteLength;
	const totalPackedBytes = dictionaryBytes + tileMapBytes;
	const rawRgba8Bytes = width * height * 4;
	const savingsVsRgba8Pct = Math.round(((rawRgba8Bytes - totalPackedBytes) / rawRgba8Bytes) * 1000) / 10;

	return {
		revision: NES_TILE_DICT_REVISION_V1,
		width,
		height,
		tilesX,
		tilesY,
		bpp,
		bytesPerTile,
		rawTileCount,
		uniqueTileCount: tiles.length,
		dedupRatio: Math.round((tiles.length / rawTileCount) * 10000) / 10000,
		dictionaryBytes,
		tileMapBytes,
		totalPackedBytes,
		rawRgba8Bytes,
		savingsVsRgba8Pct,
		tiles,
		tileMap
	};
}

export function reconstructFromTileDictionaryV1(dict: DeduplicatedTileDictionaryV1): Uint8Array {
	const out = new Uint8Array(dict.width * dict.height);
	for (let ty = 0; ty < dict.tilesY; ty++) {
		for (let tx = 0; tx < dict.tilesX; tx++) {
			const tileBytes = dict.tiles[dict.tileMap[ty * dict.tilesX + tx]!]!;
			const pixels = dict.bpp === 2 ? unpackNesTile2bppV1(tileBytes) : unpackCi4Tile4bppV1(tileBytes);
			for (let py = 0; py < 8; py++) {
				const rowStart = (ty * 8 + py) * dict.width + tx * 8;
				for (let px = 0; px < 8; px++) {
					out[rowStart + px] = pixels[py * 8 + px]!;
				}
			}
		}
	}
	return out;
}
