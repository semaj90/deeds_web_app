import { describe, expect, it } from 'vitest';
import { concatNibbleStreamsV1, packNibblesLowThenHighV1 } from './end-to-end-binary-ace-pipeline-v1.js';

const stream = (nibbles: number[]) => ({ bytes: packNibblesLowThenHighV1(nibbles), count: nibbles.length });

describe('concatNibbleStreamsV1', () => {
	it('equals packing the joined nibbles for every pair of lengths, odd ones included', () => {
		const values = (length: number, seed: number) => Array.from({ length }, (_, i) => (i * 7 + seed) & 15);
		for (let a = 0; a <= 5; a++) {
			for (let b = 0; b <= 5; b++) {
				for (let c = 0; c <= 3; c++) {
					const parts = [values(a, 1), values(b, 9), values(c, 14)];
					const joined = parts.flat();
					const result = concatNibbleStreamsV1(parts.map(stream));
					expect(result.count).toBe(joined.length);
					expect([...result.bytes]).toEqual([...packNibblesLowThenHighV1(joined)]);
				}
			}
		}
	});

	it('rejects a wrong byte length and a dirty unused nibble', () => {
		expect(() => concatNibbleStreamsV1([{ bytes: new Uint8Array(2), count: 1 }])).toThrow('PFB1_INVALID_NIBBLE_STREAM_LENGTH:0');
		expect(() => concatNibbleStreamsV1([{ bytes: Uint8Array.of(0xf1), count: 1 }])).toThrow('PFB1_NONZERO_UNUSED_NIBBLE:0');
	});
});
