/**
 * In-memory observed/passed masks for the 4x4x6 tile (scaffold, unwired).
 * 96 cells = 12 bytes per mask, 24 bytes for the pair, LSB0.
 * Index matches TensorHandleV1 and the Engram remap: row*24 + col*6 + channel.
 * This is not a wire or storage format; adding one needs a compatibility review.
 */
export const TILE_CELLS_V1 = 96;
const MASK_BYTES = TILE_CELLS_V1 / 8;

export type TileMaskPairV1 = { observed: Uint8Array; passed: Uint8Array };

export function tileIndexV1(row: number, col: number, channel: number): number {
	const ok = (v: number, size: number) => Number.isInteger(v) && v >= 0 && v < size;
	if (!ok(row, 4) || !ok(col, 4) || !ok(channel, 6)) throw new RangeError('tile coordinate out of range');
	return row * 24 + col * 6 + channel;
}

export function createTileMaskPairV1(): TileMaskPairV1 {
	const buffer = new ArrayBuffer(MASK_BYTES * 2);
	return { observed: new Uint8Array(buffer, 0, MASK_BYTES), passed: new Uint8Array(buffer, MASK_BYTES, MASK_BYTES) };
}

/** Record a check result. A cell never recorded stays unobserved, which is not a failure. */
export function recordTileResultV1(pair: TileMaskPairV1, index: number, passed: boolean): void {
	if (!Number.isInteger(index) || index < 0 || index >= TILE_CELLS_V1) throw new RangeError('tile index out of range');
	const byte = index >> 3;
	const bit = 1 << (index & 7);
	pair.observed[byte] |= bit;
	if (passed) pair.passed[byte] |= bit;
	else pair.passed[byte] &= ~bit;
}

export function tileCellStateV1(pair: TileMaskPairV1, index: number): 'unobserved' | 'passed' | 'failed' {
	const byte = index >> 3;
	const bit = 1 << (index & 7);
	if (!(pair.observed[byte] & bit)) return 'unobserved';
	return pair.passed[byte] & bit ? 'passed' : 'failed';
}
