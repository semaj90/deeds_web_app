/**
 * Parent Atlas EG2 quantized embedding codec (TypeScript reference, `atlas.eg2-quantized-codec.v1`).
 *
 * Separate numerical domain from texture CI4 indices, QLoRA weights, and cluster IDs:
 * - Signed two's-complement INT4 (LOW_NIBBLE_FIRST) + explicit FP32 scale(s)
 * - Blockwise INT4 (blockSize=32, 768D -> 384B codes + 96B scales = 480B, 6.4x vs 3072B FP32)
 * - Binary sign pack (LSB_FIRST, 768D -> 96B, 32x)
 * - UINT8 high/low nibble split for 3-stage coarse->refine retrieval experiments
 */
export const EG2_QUANT_SCHEMA_V1 = 'atlas.eg2-quantized-codec.v1' as const;
export const EG2_DEFAULT_BLOCK_SIZE_V1 = 32 as const;

export interface BlockwiseInt4PayloadV1 {
	schema: typeof EG2_QUANT_SCHEMA_V1;
	dim: number;
	blockSize: number;
	packedCodes: Uint8Array;
	scales: Float32Array;
	totalPayloadBytes: number;
}

function roundTiesToEven(v: number): number {
	const fl = Math.floor(v);
	const frac = v - fl;
	if (frac > 0.5) return fl + 1;
	if (frac < 0.5) return fl;
	return (fl & 1) === 0 ? fl : fl + 1;
}

function roundClipI4(x: number, scale: number): number {
	if (!Number.isFinite(x)) throw new RangeError(`EG2_QUANT_NONFINITE:${x}`);
	if (!Number.isFinite(scale) || scale <= 0) throw new RangeError(`EG2_QUANT_BAD_SCALE:${scale}`);
	const q = roundTiesToEven(x / scale);
	return Math.max(-8, Math.min(7, q));
}

export function packInt4FixedScaleV1(values: ArrayLike<number>, scale: number): Uint8Array {
	if (!Number.isFinite(scale) || scale <= 0) throw new RangeError(`EG2_QUANT_BAD_SCALE:${scale}`);
	const out = new Uint8Array(Math.ceil(values.length / 2));
	for (let i = 0; i < values.length; i++) {
		const nib = roundClipI4(values[i]!, scale) & 0x0f;
		out[i >>> 1] |= (i & 1) === 0 ? nib : nib << 4;
	}
	return out;
}

export function unpackInt4FixedScaleV1(packed: Uint8Array, count: number, scale: number): Float32Array {
	if (!Number.isFinite(scale) || scale <= 0) throw new RangeError(`EG2_QUANT_BAD_SCALE:${scale}`);
	const need = Math.ceil(count / 2);
	if (packed.byteLength !== need) {
		throw new RangeError(`EG2_QUANT_LENGTH_MISMATCH:${packed.byteLength}!=${need}`);
	}
	if ((count & 1) === 1 && (packed[need - 1]! & 0xf0) !== 0) {
		throw new RangeError('EG2_QUANT_NONZERO_TAIL_NIBBLE');
	}
	const out = new Float32Array(count);
	for (let i = 0; i < count; i++) {
		const b = packed[i >>> 1]!;
		const nib = (i & 1) === 0 ? b & 0x0f : (b >>> 4) & 0x0f;
		const q = nib >= 8 ? nib - 16 : nib;
		out[i] = q * scale;
	}
	return out;
}

export function packInt4BlockwiseV1(
	values: ArrayLike<number>,
	blockSize: number = EG2_DEFAULT_BLOCK_SIZE_V1
): BlockwiseInt4PayloadV1 {
	const dim = values.length;
	if (dim === 0 || blockSize <= 0 || dim % blockSize !== 0 || (blockSize & 1) !== 0) {
		throw new RangeError(`EG2_QUANT_BAD_DIM_OR_BLOCK:${dim},${blockSize}`);
	}
	const numBlocks = dim / blockSize;
	const packedCodes = new Uint8Array(dim / 2);
	const scales = new Float32Array(numBlocks);

	for (let blk = 0; blk < numBlocks; blk++) {
		const start = blk * blockSize;
		let maxAbs = 0;
		for (let j = 0; j < blockSize; j++) {
			const x = values[start + j]!;
			if (!Number.isFinite(x)) throw new RangeError(`EG2_QUANT_NONFINITE:${x}`);
			const ax = Math.abs(x);
			if (ax > maxAbs) maxAbs = ax;
		}
		scales[blk] = maxAbs > 0 ? maxAbs / 7 : 1; // FP32-rounded by Float32Array write
		const scaleF32 = scales[blk]!;
		const byteOff = start / 2;
		for (let j = 0; j < blockSize; j++) {
			const nib = roundClipI4(values[start + j]!, scaleF32) & 0x0f;
			packedCodes[byteOff + (j >>> 1)] |= (j & 1) === 0 ? nib : nib << 4;
		}
	}
	return {
		schema: EG2_QUANT_SCHEMA_V1,
		dim,
		blockSize,
		packedCodes,
		scales,
		totalPayloadBytes: packedCodes.byteLength + scales.byteLength
	};
}

export function unpackInt4BlockwiseV1(payload: BlockwiseInt4PayloadV1): Float32Array {
	const { dim, blockSize, packedCodes, scales } = payload;
	if (dim === 0 || blockSize <= 0 || dim % blockSize !== 0 || (blockSize & 1) !== 0) {
		throw new RangeError(`EG2_QUANT_BAD_DIM_OR_BLOCK:${dim},${blockSize}`);
	}
	const numBlocks = dim / blockSize;
	if (packedCodes.byteLength !== dim / 2 || scales.length !== numBlocks) {
		throw new RangeError('EG2_QUANT_PAYLOAD_SIZE_MISMATCH');
	}
	const out = new Float32Array(dim);
	const stepB = blockSize / 2;
	for (let blk = 0; blk < numBlocks; blk++) {
		const slice = packedCodes.subarray(blk * stepB, (blk + 1) * stepB);
		out.set(unpackInt4FixedScaleV1(slice, blockSize, scales[blk]!), blk * blockSize);
	}
	return out;
}

export function packBinarySignV1(values: ArrayLike<number>): Uint8Array {
	const out = new Uint8Array(Math.ceil(values.length / 8));
	for (let i = 0; i < values.length; i++) {
		const x = values[i]!;
		if (!Number.isFinite(x)) throw new RangeError(`EG2_QUANT_NONFINITE:${x}`);
		if (x > 0) out[i >>> 3] |= 1 << (i & 7);
	}
	return out;
}

export function splitUint8NibblesV1(val: number): {
	high: number;
	low: number;
	intervalLo: number;
	intervalHi: number;
} {
	if (!Number.isInteger(val) || val < 0 || val > 255) {
		throw new RangeError(`EG2_QUANT_UINT8_RANGE:${val}`);
	}
	const high = (val >>> 4) & 0x0f;
	const low = val & 0x0f;
	return { high, low, intervalLo: high * 16, intervalHi: high * 16 + 15 };
}

export function joinUint8NibblesV1(high: number, low: number): number {
	if (!Number.isInteger(high) || !Number.isInteger(low) || high < 0 || high > 15 || low < 0 || low > 15) {
		throw new RangeError('EG2_QUANT_NIBBLE_RANGE');
	}
	return (high << 4) | low;
}
