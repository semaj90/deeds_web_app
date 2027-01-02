/**
 * Versioned facial morph weight codec ABI (`FP32` / `UINT8` / `UINT4`) — MORPH-04/05.
 *
 * Strictly separate from evidence geometry. Packs normalized `[0, 1]` coefficients with
 * explicit error bounds:
 *   - FP32:  little-endian IEEE 754 float32 (exact)
 *   - UINT8: round(w * 255), max abs error <= 1/510 (0.0019608) — default for close-up playback
 *   - UINT4: round(w * 15), LOW_NIBBLE_FIRST (`even | (odd << 4)`), zeroed odd tail nibble,
 *            max abs error <= 1/30 (0.0333334) — retro / low-detail profile only
 */
export const MORPH_WEIGHT_CODEC_ABI_V1 = 'atlas.morph-weight-codec.v1' as const;
export const MORPH_UINT8_MAX_ERR_V1 = 1 / 510;
export const MORPH_UINT4_MAX_ERR_V1 = 1 / 30;

export type MorphWeightCodecKindV1 = 'FP32' | 'UINT8' | 'UINT4';

function assertUnitWeights(weights: ArrayLike<number>): void {
	for (let i = 0; i < weights.length; i++) {
		const w = weights[i]!;
		if (!Number.isFinite(w) || w < 0 || w > 1) {
			throw new RangeError(`MORPH_CODEC_INVALID_WEIGHT:idx=${i}:val=${w}`);
		}
	}
}

export function encodeMorphWeightsV1(weights: ArrayLike<number>, codec: MorphWeightCodecKindV1): Uint8Array {
	assertUnitWeights(weights);
	const count = weights.length;
	if (codec === 'FP32') {
		const out = new Uint8Array(count * 4);
		const view = new DataView(out.buffer);
		for (let i = 0; i < count; i++) view.setFloat32(i * 4, weights[i]!, true);
		return out;
	}
	if (codec === 'UINT8') {
		const out = new Uint8Array(count);
		for (let i = 0; i < count; i++) out[i] = Math.round(weights[i]! * 255);
		return out;
	}
	if (codec === 'UINT4') {
		const out = new Uint8Array(Math.ceil(count / 2));
		for (let i = 0; i < count; i++) {
			const q = Math.round(weights[i]! * 15) & 0x0f;
			out[i >>> 1] |= (i & 1) === 0 ? q : q << 4;
		}
		return out;
	}
	throw new RangeError(`MORPH_CODEC_UNSUPPORTED:${String(codec)}`);
}

export function decodeMorphWeightsV1(
	bytes: Uint8Array,
	count: number,
	codec: MorphWeightCodecKindV1
): Float32Array {
	if (!Number.isInteger(count) || count < 0) {
		throw new RangeError(`MORPH_CODEC_INVALID_COUNT:${count}`);
	}
	if (codec === 'FP32') {
		if (bytes.byteLength !== count * 4) throw new RangeError('MORPH_CODEC_LENGTH_MISMATCH');
		const out = new Float32Array(count);
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let i = 0; i < count; i++) {
			const v = view.getFloat32(i * 4, true);
			if (!Number.isFinite(v) || v < 0 || v > 1) throw new RangeError('MORPH_CODEC_DECODED_OUT_OF_RANGE');
			out[i] = v;
		}
		return out;
	}
	if (codec === 'UINT8') {
		if (bytes.byteLength !== count) throw new RangeError('MORPH_CODEC_LENGTH_MISMATCH');
		const out = new Float32Array(count);
		for (let i = 0; i < count; i++) out[i] = bytes[i]! / 255;
		return out;
	}
	if (codec === 'UINT4') {
		const expected = Math.ceil(count / 2);
		if (bytes.byteLength !== expected) throw new RangeError('MORPH_CODEC_LENGTH_MISMATCH');
		if ((count & 1) === 1 && (bytes[bytes.byteLength - 1]! & 0xf0) !== 0) {
			throw new RangeError('MORPH_CODEC_NONZERO_TAIL_NIBBLE');
		}
		const out = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			const b = bytes[i >>> 1]!;
			const q = (i & 1) === 0 ? b & 0x0f : (b >>> 4) & 0x0f;
			out[i] = q / 15;
		}
		return out;
	}
	throw new RangeError(`MORPH_CODEC_UNSUPPORTED:${String(codec)}`);
}
