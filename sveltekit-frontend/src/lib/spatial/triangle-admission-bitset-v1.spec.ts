import { describe, expect, it } from 'vitest';
import {
	ADMIT_ABC_V1,
	ADMIT_BCD_V1,
	ADMIT_BOTH_V1,
	ADMIT_NONE_V1,
	TRIANGLE_ADMISSION_BITSET_REVISION_V1,
	countAdmittedTrianglesV1,
	packTriangleAdmissionBitsetV1,
	unpackTriangleAdmissionBitsetV1
} from './triangle-admission-bitset-v1.js';

describe('triangle-admission-bitset-v1 (cross-language ABI parity)', () => {
	it('packs and unpacks 4 cells/byte LSB-first matching Python oracle byte-for-byte', () => {
		expect(TRIANGLE_ADMISSION_BITSET_REVISION_V1).toBe('atlas-triangle-admission-bitset-v1');
		const codes = [ADMIT_NONE_V1, ADMIT_ABC_V1, ADMIT_BCD_V1, ADMIT_BOTH_V1, ADMIT_BCD_V1, ADMIT_ABC_V1];
		const packed = packTriangleAdmissionBitsetV1(codes);
		expect(Array.from(packed)).toEqual([0 | (1 << 2) | (2 << 4) | (3 << 6), 2 | (1 << 2)]);
		expect(Array.from(unpackTriangleAdmissionBitsetV1(packed, codes.length))).toEqual(codes);
		expect(countAdmittedTrianglesV1(packed, codes.length)).toBe(6);
	});

	it('fails closed on out-of-range codes, wrong length, and non-zero tail bits', () => {
		expect(() => packTriangleAdmissionBitsetV1([4])).toThrow(RangeError);
		const packed = packTriangleAdmissionBitsetV1([1, 2]);
		packed[0] |= 0x80;
		expect(() => unpackTriangleAdmissionBitsetV1(packed, 2)).toThrow('TRIANGLE_ADMISSION_NONZERO_TAIL_BITS');
		expect(() => unpackTriangleAdmissionBitsetV1(new Uint8Array(1), 5)).toThrow('BYTE_LENGTH_MISMATCH');
	});
});
