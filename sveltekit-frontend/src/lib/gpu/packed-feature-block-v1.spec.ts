import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	PFB1_HEADER_BYTES,
	decodePackedFeatureBlockV1,
	encodePackedFeatureBlockV1,
	planPackedWindowV1,
	readBitWindowV1,
	readNibbleWindowV1,
	rotl32,
} from './packed-feature-block-v1.js';

function buildPfb1Fixture(opts: {
	featureMapRev: number;
	candidateCount: number;
	featureCount: number;
	bits: number[];
	nibbles: number[];
}): Uint8Array {
	const maskBytes = new Uint8Array(Math.ceil(opts.bits.length / 8));
	opts.bits.forEach((b, i) => {
		if (b) maskBytes[i >> 3] |= 1 << (i & 7);
	});
	const nibbleBytes = new Uint8Array(Math.ceil(opts.nibbles.length / 2));
	opts.nibbles.forEach((n, i) => {
		nibbleBytes[i >> 1] |= (n & 0x0f) << (i & 1 ? 4 : 0);
	});

	const maskSha = createHash('sha256').update(maskBytes).digest();
	const nibSha = createHash('sha256').update(nibbleBytes).digest();

	const out = new Uint8Array(PFB1_HEADER_BYTES + maskBytes.byteLength + nibbleBytes.byteLength);
	out.set([0x50, 0x46, 0x42, 0x31], 0); // 'PFB1'
	const view = new DataView(out.buffer);
	view.setUint32(4, 1, true);
	view.setUint32(8, opts.featureMapRev, true);
	view.setUint32(12, opts.candidateCount, true);
	view.setUint32(16, opts.featureCount, true);
	view.setBigUint64(24, BigInt(opts.bits.length), true);
	view.setBigUint64(32, BigInt(opts.nibbles.length), true);
	out.set(maskSha, 40);
	out.set(nibSha, 72);
	out.set(maskBytes, PFB1_HEADER_BYTES);
	out.set(nibbleBytes, PFB1_HEADER_BYTES + maskBytes.byteLength);
	return out;
}

describe('packed-feature-block-v1 (PFB1)', () => {
	it('matches the canonical Python PFB1 golden bytes', async () => {
		const bits = [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 1, 1] as const;
		const nibbles = [3, 12, 7, 15, 5];
		const expectedHex = '50464231010000001100000002000000090000000000000011000000000000000500000000000000701b184435419dfe8ee510b4076861f64c381f42b3b8b7b806c1a8032c5fadfc5bb3ea309655b5ff92c51c58b324ce6a099b43e78650ba5bc5effbc73bd4c6e04d9701c3f705';
		const encoded = await encodePackedFeatureBlockV1({ featureMapRev: 17, candidateCount: 2, featureCount: 9, bits, nibbles });
		expect(Buffer.from(encoded).toString('hex')).toBe(expectedHex);
		const decoded = await decodePackedFeatureBlockV1(encoded, 17);
		expect(decoded.maskBytes).toEqual(Uint8Array.of(0x4d, 0x97, 0x01));
		expect(decoded.nibbleBytes).toEqual(Uint8Array.of(0xc3, 0xf7, 0x05));
	});

	it('bounds cross-byte windows against backing storage and both budgets', () => {
		expect(planPackedWindowV1(1, 7, 2, 16, 2, { maxPackedBytes: 2, maxValues: 2 }))
			.toEqual({ byteStart: 0, byteLength: 2, firstValueInByte: 7 });
		expect(readBitWindowV1(Uint8Array.of(128, 1), 7, 2, 16)).toEqual([1, 1]);
		expect(readNibbleWindowV1(Uint8Array.of(0x21, 0x43), 1, 2, 4)).toEqual([2, 3]);
		expect(readNibbleWindowV1(Uint8Array.of(0x21), 2, 0, 2, { maxValues: 0 })).toEqual([]);
		expect(() => readBitWindowV1(Uint8Array.of(128), 7, 2, 16)).toThrow('PACKED_WINDOW_BUFFER_TOO_SHORT');
		expect(() => readBitWindowV1(Uint8Array.of(128, 1), 7, 2, 16, { maxPackedBytes: 1 }))
			.toThrow('PACKED_WINDOW_BUDGET_EXCEEDED');
		expect(() => readNibbleWindowV1(Uint8Array.of(0x21, 0x43), 1, 2, 4, { maxValues: 1 }))
			.toThrow('PACKED_WINDOW_BUDGET_EXCEEDED');
		expect(() => readBitWindowV1(Uint8Array.of(128, 1), 0.5, 2, 16)).toThrow('PACKED_WINDOW_INTEGER_INVALID');
	});

	it('decodes PFB1 and reads cross-byte bit and nibble sliding windows', async () => {
		const bits = [1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 1, 1];
		const nibbles = [3, 12, 7, 15, 5];
		const blob = buildPfb1Fixture({
			featureMapRev: 17,
			candidateCount: 2,
			featureCount: 9,
			bits,
			nibbles,
		});

		const decoded = await decodePackedFeatureBlockV1(blob, 17);
		expect(decoded.logicalBitCount).toBe(17);
		expect(decoded.nibbleCount).toBe(5);
		expect(readBitWindowV1(decoded.maskBytes, 5, 12, 17)).toEqual(bits.slice(5, 17));
		expect(readNibbleWindowV1(decoded.nibbleBytes, 1, 4, 5)).toEqual(nibbles.slice(1, 5));
	});

	it('rejects non-zero unused tail bits and matches rotl32', async () => {
		expect(rotl32(0x80000001, 1)).toBe(0x00000003);
		const blob = buildPfb1Fixture({
			featureMapRev: 17,
			candidateCount: 1,
			featureCount: 4,
			bits: [1, 0, 1],
			nibbles: [2, 9, 4],
		});
		blob[PFB1_HEADER_BYTES] |= 0x80;
		await expect(decodePackedFeatureBlockV1(blob)).rejects.toThrow(/UNUSED_TAIL_BITS_NON_ZERO/);
	});
});
