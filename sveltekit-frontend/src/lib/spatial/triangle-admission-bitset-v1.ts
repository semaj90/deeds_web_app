/**
 * TypeScript mirror of the 2-bit-per-cell triangle admission bitset ABI (4 cells/byte, LSB-first).
 * Matches `python/atlas_spatial/triangle_admission_bitset_v1.py` bit-for-bit.
 */
export const TRIANGLE_ADMISSION_BITSET_REVISION_V1 = 'atlas-triangle-admission-bitset-v1' as const;
export const ADMIT_NONE_V1 = 0 as const;
export const ADMIT_ABC_V1 = 1 as const;
export const ADMIT_BCD_V1 = 2 as const;
export const ADMIT_BOTH_V1 = 3 as const;

export function packTriangleAdmissionBitsetV1(cellCodes: ArrayLike<number>): Uint8Array {
	const count = cellCodes.length;
	const nBytes = Math.ceil(count / 4);
	const out = new Uint8Array(nBytes);
	for (let i = 0; i < count; i++) {
		const v = cellCodes[i]!;
		if (!Number.isInteger(v) || v < 0 || v > 3) {
			throw new RangeError(`TRIANGLE_ADMISSION_CODE_OUT_OF_RANGE:${v}`);
		}
		out[i >>> 2] |= v << ((i & 3) * 2);
	}
	return out;
}

export function unpackTriangleAdmissionBitsetV1(packed: Uint8Array, cellCount: number): Uint8Array {
	if (!Number.isInteger(cellCount) || cellCount < 0) {
		throw new RangeError('TRIANGLE_ADMISSION_NEGATIVE_CELL_COUNT');
	}
	const expectedBytes = Math.ceil(cellCount / 4);
	if (packed.byteLength !== expectedBytes) {
		throw new RangeError(`TRIANGLE_ADMISSION_BYTE_LENGTH_MISMATCH:${packed.byteLength}!=${expectedBytes}`);
	}
	if (cellCount === 0) return new Uint8Array(0);
	const rem = cellCount & 3;
	if (rem !== 0) {
		const tailMask = (0xff << (rem * 2)) & 0xff;
		if ((packed[packed.byteLength - 1]! & tailMask) !== 0) {
			throw new RangeError('TRIANGLE_ADMISSION_NONZERO_TAIL_BITS');
		}
	}
	const out = new Uint8Array(cellCount);
	for (let i = 0; i < cellCount; i++) {
		out[i] = (packed[i >>> 2]! >>> ((i & 3) * 2)) & 0x03;
	}
	return out;
}

export function countAdmittedTrianglesV1(packed: Uint8Array, cellCount: number): number {
	const codes = unpackTriangleAdmissionBitsetV1(packed, cellCount);
	let total = 0;
	for (let i = 0; i < codes.length; i++) {
		const c = codes[i]!;
		if (c & ADMIT_ABC_V1) total += 1;
		if (c & ADMIT_BCD_V1) total += 1;
	}
	return total;
}
