/**
 * CHR3D-01..12: TypeScript mirror of `python/atlas_compute/chr3d_world_tile_codec_v1.py`.
 *
 * Bit-exact LSB0 packed spatial matrix codec (1/2/4/8/16-bit), hierarchical metatile DAG
 * validator, WebGPU `read_tile4` u32 LE parity reader, sparse evidence override layer, and
 * 1/4/8 MiB packet budget estimator. Zero dependencies; browser & Node compatible.
 */

export type BitsPerCellV1 = 1 | 2 | 4 | 8 | 16;

export const SUPPORTED_BITS_PER_CELL_V1: readonly BitsPerCellV1[] = [1, 2, 4, 8, 16];
export const ONE_MIB_BYTES_V1 = 1024 * 1024;
export const RESIDENT_BUDGET_4MIB_V1 = 4 * ONE_MIB_BYTES_V1;
export const RESIDENT_BUDGET_8MIB_V1 = 8 * ONE_MIB_BYTES_V1;

export const WGSL_READ_TILE4_V1 = `@group(0) @binding(0) var<storage, read> packed_tiles: array<u32>;
fn read_tile4(index: u32) -> u32 {
  let word = packed_tiles[index >> 3u];
  let shift = (index & 7u) * 4u;
  return (word >> shift) & 15u;
}`;

export interface SparseTileOverrideV1 {
	x: number;
	y: number;
	tileId: number;
	sourceRef: string;
	sourceRevision: string;
}

export interface MetatileDagResultV1 {
	schema: 'atlas.chr3d-metatile-dag.v1';
	metatileCount: number;
	primitiveTileCount: number;
	maxHierarchyDepth: number;
	acyclic: true;
	canonicalAuthority: false;
}

export interface WorldTileLayerResultV1 {
	schema: 'atlas.chr3d-world-tile-layer.v1';
	width: number;
	height: number;
	bitsPerCell: BitsPerCellV1;
	overridesApplied: number;
	packedBytes: number;
	within1MiBPacketBudget: boolean;
	within4MiBResidentBudget: boolean;
	canonicalAuthority: false;
	writesPerformed: false;
	packedBlob: Uint8Array;
}

export interface WorldPacketBudgetV1 {
	matrixBytes: number;
	texture4bppBytes: number;
	meshLibraryBytes: number;
	roomGrammarsBytes: number;
	metadataBytes: number;
	totalUncompressedBytes: number;
	within1MiB: boolean;
	within4MiB: boolean;
	within8MiB: boolean;
	pctOf1MiB: number;
}

export function expectedPackedBytesV1(width: number, height: number, bitsPerCell: BitsPerCellV1): number {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
		throw new Error(`INVALID_GRID_DIMENSIONS:${width}x${height}`);
	}
	if (!SUPPORTED_BITS_PER_CELL_V1.includes(bitsPerCell)) {
		throw new Error(`UNSUPPORTED_BITS_PER_CELL:${bitsPerCell}`);
	}
	return Math.floor((width * height * bitsPerCell + 7) / 8);
}

/** Pack a row-major W×H matrix into LSB0 bytes (`ceil(W*H*bits/8)`), rejecting overflows. */
export function packSpatialMatrixV1(
	cells: readonly number[],
	opts: { width: number; height: number; bitsPerCell: BitsPerCellV1 },
): Uint8Array {
	const { width, height, bitsPerCell } = opts;
	const totalCells = width * height;
	if (cells.length !== totalCells) {
		throw new Error(`CELL_COUNT_MISMATCH:expected=${totalCells}:actual=${cells.length}`);
	}
	const outLen = expectedPackedBytesV1(width, height, bitsPerCell);
	const maxVal = (1 << bitsPerCell) - 1;
	const out = new Uint8Array(outLen);

	if (bitsPerCell === 16) {
		const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
		for (let i = 0; i < totalCells; i++) {
			const v = cells[i];
			if (!Number.isInteger(v) || v < 0 || v > maxVal) {
				throw new Error(`CELL_VALUE_OUT_OF_RANGE:idx=${i}:val=${v}:max=${maxVal}`);
			}
			view.setUint16(i * 2, v, true);
		}
		return out;
	}
	if (bitsPerCell === 8) {
		for (let i = 0; i < totalCells; i++) {
			const v = cells[i];
			if (!Number.isInteger(v) || v < 0 || v > maxVal) {
				throw new Error(`CELL_VALUE_OUT_OF_RANGE:idx=${i}:val=${v}:max=${maxVal}`);
			}
			out[i] = v;
		}
		return out;
	}

	let bitPos = 0;
	for (let i = 0; i < totalCells; i++) {
		const v = cells[i];
		if (!Number.isInteger(v) || v < 0 || v > maxVal) {
			throw new Error(`CELL_VALUE_OUT_OF_RANGE:idx=${i}:val=${v}:max=${maxVal}`);
		}
		const byteIdx = bitPos >> 3;
		const shift = bitPos & 7;
		out[byteIdx] |= (v << shift) & 0xff;
		bitPos += bitsPerCell;
	}
	return out;
}

/** Decode LSB0 packed spatial matrix bytes and assert zeroed unused tail bits. */
export function unpackSpatialMatrixV1(
	blob: Uint8Array,
	opts: { width: number; height: number; bitsPerCell: BitsPerCellV1 },
): number[] {
	const { width, height, bitsPerCell } = opts;
	const expectedLen = expectedPackedBytesV1(width, height, bitsPerCell);
	if (blob.byteLength !== expectedLen) {
		throw new Error(`PACKED_LENGTH_MISMATCH:expected=${expectedLen}:actual=${blob.byteLength}`);
	}
	const totalCells = width * height;
	const mask = (1 << bitsPerCell) - 1;

	if (bitsPerCell === 16) {
		const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
		const out: number[] = new Array(totalCells);
		for (let i = 0; i < totalCells; i++) out[i] = view.getUint16(i * 2, true);
		return out;
	}
	if (bitsPerCell === 8) {
		return Array.from(blob);
	}

	const usedBits = totalCells * bitsPerCell;
	const tailBits = expectedLen * 8 - usedBits;
	if (tailBits > 0) {
		const lastUsedInFinalByte = 8 - tailBits;
		const tailMask = ((1 << tailBits) - 1) << lastUsedInFinalByte;
		if ((blob[expectedLen - 1] & tailMask) !== 0) {
			throw new Error('NONZERO_TAIL_BITS_IN_PACKED_MATRIX');
		}
	}

	const out: number[] = new Array(totalCells);
	let bitPos = 0;
	for (let i = 0; i < totalCells; i++) {
		const byteIdx = bitPos >> 3;
		const shift = bitPos & 7;
		out[i] = (blob[byteIdx] >> shift) & mask;
		bitPos += bitsPerCell;
	}
	return out;
}

/** Bit-exact TypeScript mirror of WGSL `read_tile4(index)` over 4-byte padded uint32 LE words. */
export function wgslReadTile4U32LeV1(blob: Uint8Array, index: number): number {
	const padLen = (4 - (blob.byteLength % 4)) % 4;
	const padded = new Uint8Array(blob.byteLength + padLen);
	padded.set(blob);
	const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
	const wordIdx = index >> 3;
	const word = view.getUint32(wordIdx * 4, true);
	const shift = (index & 7) * 4;
	return (word >>> shift) & 0xf;
}

/** Validate hierarchical metatile dictionary (CHR3D-04): rejects unknown refs & cycles. */
export function validateMetatileDagV1(
	metatiles: ReadonlyMap<number, readonly number[]>,
	primitiveTileIds: ReadonlySet<number>,
): MetatileDagResultV1 {
	const visiting = new Set<number>();
	const heights = new Map<number, number>();

	const dfs = (tid: number): number => {
		if (visiting.has(tid)) throw new Error(`METATILE_CYCLE_DETECTED:${tid}`);
		const cached = heights.get(tid);
		if (cached !== undefined) return cached;
		visiting.add(tid);
		let best = 1;
		for (const child of metatiles.get(tid) ?? []) {
			if (metatiles.has(child)) best = Math.max(best, 1 + dfs(child));
			else if (!primitiveTileIds.has(child)) throw new Error(`METATILE_UNKNOWN_CHILD_TILE:${tid}->${child}`);
		}
		visiting.delete(tid);
		heights.set(tid, best);
		return best;
	};

	let maxDepth = 0;
	for (const mtId of Array.from(metatiles.keys()).sort((a, b) => a - b)) {
		maxDepth = Math.max(maxDepth, dfs(mtId));
	}

	return {
		schema: 'atlas.chr3d-metatile-dag.v1',
		metatileCount: metatiles.size,
		primitiveTileCount: primitiveTileIds.size,
		maxHierarchyDepth: maxDepth,
		acyclic: true,
		canonicalAuthority: false,
	};
}

/** Apply evidence-bound sparse overrides (`W = Generate(D, S, M) + O`, CHR3D-07). */
export function applySparseEvidenceOverridesV1(
	baseCells: readonly number[],
	overrides: readonly SparseTileOverrideV1[],
	opts: { width: number; height: number; bitsPerCell: BitsPerCellV1 },
): WorldTileLayerResultV1 {
	const { width, height, bitsPerCell } = opts;
	const maxVal = (1 << bitsPerCell) - 1;
	const out = [...baseCells];
	let applied = 0;

	for (const ov of overrides) {
		if (!Number.isInteger(ov.x) || !Number.isInteger(ov.y) || ov.x < 0 || ov.x >= width || ov.y < 0 || ov.y >= height) {
			throw new Error(`OVERRIDE_OUT_OF_BOUNDS:${ov.x},${ov.y}`);
		}
		if (!Number.isInteger(ov.tileId) || ov.tileId < 0 || ov.tileId > maxVal) {
			throw new Error(`OVERRIDE_TILE_OUT_OF_RANGE:${ov.tileId}`);
		}
		if (!ov.sourceRef.trim() || !ov.sourceRevision.trim()) {
			throw new Error('OVERRIDE_MISSING_SOURCE_PROVENANCE');
		}
		out[ov.y * width + ov.x] = ov.tileId;
		applied++;
	}

	const packedBlob = packSpatialMatrixV1(out, opts);
	return {
		schema: 'atlas.chr3d-world-tile-layer.v1',
		width,
		height,
		bitsPerCell,
		overridesApplied: applied,
		packedBytes: packedBlob.byteLength,
		within1MiBPacketBudget: packedBlob.byteLength <= ONE_MIB_BYTES_V1,
		within4MiBResidentBudget: packedBlob.byteLength <= RESIDENT_BUDGET_4MIB_V1,
		canonicalAuthority: false,
		writesPerformed: false,
		packedBlob,
	};
}

/** Deterministic memory budget calculator (CHR3D-11 / CHR3D-12). */
export function estimateWorldPacketBudgetV1(opts: {
	gridSize: number;
	bitsPerCell: BitsPerCellV1;
	layerCount: number;
	sharedTextures?: number;
	textureDim?: number;
	meshLibraryBytes?: number;
	roomGrammarsBytes?: number;
	metadataBytes?: number;
}): WorldPacketBudgetV1 {
	const sharedTextures = opts.sharedTextures ?? 256;
	const textureDim = opts.textureDim ?? 16;
	const meshLibraryBytes = opts.meshLibraryBytes ?? 180_000;
	const roomGrammarsBytes = opts.roomGrammarsBytes ?? 32_000;
	const metadataBytes = opts.metadataBytes ?? 16_000;
	const matrixBytes = expectedPackedBytesV1(opts.gridSize, opts.gridSize, opts.bitsPerCell) * opts.layerCount;
	const texture4bppBytes = sharedTextures * Math.floor((textureDim * textureDim * 4 + 7) / 8);
	const total = matrixBytes + texture4bppBytes + meshLibraryBytes + roomGrammarsBytes + metadataBytes;
	return {
		matrixBytes,
		texture4bppBytes,
		meshLibraryBytes,
		roomGrammarsBytes,
		metadataBytes,
		totalUncompressedBytes: total,
		within1MiB: total <= ONE_MIB_BYTES_V1,
		within4MiB: total <= RESIDENT_BUDGET_4MIB_V1,
		within8MiB: total <= RESIDENT_BUDGET_8MIB_V1,
		pctOf1MiB: Math.round((10000 * total) / ONE_MIB_BYTES_V1) / 100,
	};
}

// ---------------------------------------------------------------------------
// PSW-02: Strict decimal 1 MB target + 10-bit XYZ + 32-byte building record
// ---------------------------------------------------------------------------
export const WORLD_PACKET_TARGET_BYTES_V1 = 1_000_000;
export const WORLD_PACKET_MAX_BYTES_V1 = ONE_MIB_BYTES_V1;

export type WorldSourceClassV1 = 0 | 1 | 2;
export const SOURCE_CLASS_SYNTHETIC_V1: WorldSourceClassV1 = 0;
export const SOURCE_CLASS_INFERRED_V1: WorldSourceClassV1 = 1;
export const SOURCE_CLASS_OBSERVED_V1: WorldSourceClassV1 = 2;

export const BUILDING_DESCRIPTOR_BYTES_V1 = 32;

export interface BuildingDescriptorV1 {
	buildingId: number;
	tileX: number;
	tileY: number;
	localXMm: number;
	localZMm: number;
	heightCm: number;
	floors: number;
	roofArchetype: number;
	facadeDictId: number;
	paletteId: number;
	sourceClass: WorldSourceClassV1;
	yawQ16: number;
	roomTemplateId: number;
	seed: number;
	flags?: number;
}

/** Pack mesh-relative 10-bit XYZ + 2-bit flags into one uint32 word (rejects overflow). */
export function packXyz10V1(x: number, y: number, z: number, flags = 0): number {
	const checks: ReadonlyArray<readonly [string, number, number]> = [
		['x', x, 1023],
		['y', y, 1023],
		['z', z, 1023],
		['flags', flags, 3],
	];
	for (const [name, val, limit] of checks) {
		if (!Number.isInteger(val) || val < 0 || val > limit) {
			throw new Error(`XYZ10_OUT_OF_RANGE:${name}=${val}:max=${limit}`);
		}
	}
	return ((x & 0x3ff) | ((y & 0x3ff) << 10) | ((z & 0x3ff) << 20) | ((flags & 0x3) << 30)) >>> 0;
}

/** Unpack one uint32 XYZ10 word into `[x, y, z, flags]`. */
export function unpackXyz10V1(word: number): [number, number, number, number] {
	if (!Number.isInteger(word) || word < 0 || word > 0xffffffff) {
		throw new Error(`XYZ10_WORD_OUT_OF_RANGE:${word}`);
	}
	const w = word >>> 0;
	return [w & 0x3ff, (w >>> 10) & 0x3ff, (w >>> 20) & 0x3ff, (w >>> 30) & 0x3];
}

/** Pack one fixed 32-byte procedural building descriptor (`<IhhHHHBBHBBHHII`). */
export function packBuildingDescriptor32bV1(rec: BuildingDescriptorV1): Uint8Array {
	if (rec.sourceClass !== 0 && rec.sourceClass !== 1 && rec.sourceClass !== 2) {
		throw new Error(`INVALID_SOURCE_CLASS:${rec.sourceClass}`);
	}
	const out = new Uint8Array(BUILDING_DESCRIPTOR_BYTES_V1);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, rec.buildingId >>> 0, true);
	dv.setInt16(4, rec.tileX, true);
	dv.setInt16(6, rec.tileY, true);
	dv.setUint16(8, rec.localXMm, true);
	dv.setUint16(10, rec.localZMm, true);
	dv.setUint16(12, rec.heightCm, true);
	dv.setUint8(14, rec.floors);
	dv.setUint8(15, rec.roofArchetype);
	dv.setUint16(16, rec.facadeDictId, true);
	dv.setUint8(18, rec.paletteId);
	dv.setUint8(19, rec.sourceClass);
	dv.setUint16(20, rec.yawQ16, true);
	dv.setUint16(22, rec.roomTemplateId, true);
	dv.setUint32(24, rec.seed >>> 0, true);
	dv.setUint32(28, (rec.flags ?? 0) >>> 0, true);
	return out;
}

/** Unpack one fixed 32-byte procedural building descriptor. */
export function unpackBuildingDescriptor32bV1(blob: Uint8Array): Required<BuildingDescriptorV1> {
	if (blob.byteLength !== BUILDING_DESCRIPTOR_BYTES_V1) {
		throw new Error(`BUILDING_DESCRIPTOR_LENGTH_MISMATCH:${blob.byteLength}`);
	}
	const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
	const sc = dv.getUint8(19);
	if (sc !== 0 && sc !== 1 && sc !== 2) {
		throw new Error(`INVALID_SOURCE_CLASS:${sc}`);
	}
	return {
		buildingId: dv.getUint32(0, true),
		tileX: dv.getInt16(4, true),
		tileY: dv.getInt16(6, true),
		localXMm: dv.getUint16(8, true),
		localZMm: dv.getUint16(10, true),
		heightCm: dv.getUint16(12, true),
		floors: dv.getUint8(14),
		roofArchetype: dv.getUint8(15),
		facadeDictId: dv.getUint16(16, true),
		paletteId: dv.getUint8(18),
		sourceClass: sc,
		yawQ16: dv.getUint16(20, true),
		roomTemplateId: dv.getUint16(22, true),
		seed: dv.getUint32(24, true),
		flags: dv.getUint32(28, true),
	};
}
