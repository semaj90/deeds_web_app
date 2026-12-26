/**
 * PSW-04: local metres <-> unsigned tile offsets. Only the quantization step: WGS84 to local
 * metres belongs to source-to-map-contract-v1, ENU to scene axes to scene-coordinate-frame-v1.
 *
 * Offsets are measured from the tile's lower corner (provisional until PSW-02). Values outside
 * the tile are rejected, never clamped. Precision here says nothing about GPS accuracy.
 *
 * Pure module.
 */

/** Object records store x, y, z as u16, so deeper offsets would not fit. */
export const MAX_TILE_COORDINATE_BITS_V1 = 16;

function levels(tileWidthM: number, bits: number): number {
	if (!Number.isFinite(tileWidthM) || tileWidthM <= 0) throw new RangeError('INVALID_TILE_WIDTH');
	if (!Number.isInteger(bits) || bits < 1 || bits > MAX_TILE_COORDINATE_BITS_V1) {
		throw new RangeError('INVALID_COORDINATE_BITS');
	}
	return 2 ** bits - 1;
}

/** Largest rounding error per axis: L / (2 * (2^b - 1)). */
export function maxTileRoundingErrorMetresV1(tileWidthM: number, bits: number): number {
	return tileWidthM / (2 * levels(tileWidthM, bits));
}

export function quantizeTileOffsetV1(offsetM: number, tileWidthM: number, bits: number): number {
	const max = levels(tileWidthM, bits);
	if (!Number.isFinite(offsetM) || offsetM < 0 || offsetM > tileWidthM) {
		throw new RangeError('COORDINATE_OUTSIDE_TILE');
	}
	return Math.round((offsetM / tileWidthM) * max);
}

export function dequantizeTileOffsetV1(q: number, tileWidthM: number, bits: number): number {
	const max = levels(tileWidthM, bits);
	if (!Number.isInteger(q) || q < 0 || q > max) throw new RangeError('QUANTIZED_VALUE_OUT_OF_RANGE');
	return (q / max) * tileWidthM;
}
