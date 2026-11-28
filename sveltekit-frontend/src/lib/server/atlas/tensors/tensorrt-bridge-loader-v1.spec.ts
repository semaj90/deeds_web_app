import { describe, expect, it } from 'vitest';
import {
	alignRowStrideBytesV1,
	batchCosineTopKMaskedSharedV1,
	encodeHilbert4dSharedV1,
	loadTensorrtBridgeAddonV1,
	packAlignedRowMatrixV1,
	validateAvx2GpuMirrorBufferV1,
} from './tensorrt-bridge-loader-v1';

describe('tensorrt-bridge-loader-v1', () => {
	it('runs native AVX2 (when present) and matches JS scalar fallback + Hilbert4D', () => {
		const q = new Float32Array([1, 0, 0, 0, 0, 0, 0, 0]);
		const corpus = new Float32Array([
			0, 1, 0, 0, 0, 0, 0, 0,
			1, 0, 0, 0, 0, 0, 0, 0,
		]);
		const mask = new Uint32Array([0b11]);

		const jsRes = batchCosineTopKMaskedSharedV1({ query: q, corpus, n: 2, dim: 8, k: 1, activeMask: mask }, null);
		expect(jsRes.backend).toBe('js_scalar_fallback');
		expect(Array.from(jsRes.indices)).toEqual([1]);

		const addon = loadTensorrtBridgeAddonV1();
		const nativeRes = batchCosineTopKMaskedSharedV1({ query: q, corpus, n: 2, dim: 8, k: 1, activeMask: mask }, addon);
		expect(Array.from(nativeRes.indices)).toEqual([1]);

		const hNative = encodeHilbert4dSharedV1([[0, 0, 0, 0], [0, 0, 0, 1]], 4, addon);
		const hJs = encodeHilbert4dSharedV1([[0, 0, 0, 0], [0, 0, 0, 1]], 4, null);
		expect(hNative).toEqual(hJs);
	});

	it('validates AVX2 (32B) and cache-line (64B) mirror stride alignment for 768D and ragged rows', () => {
		expect(alignRowStrideBytesV1(768 * 4, 64)).toBe(3072); // 768 * 4B = 3072B (exact 64B & 32B multiple)
		expect(alignRowStrideBytesV1(13 * 4, 64)).toBe(64);

		const aligned768 = new Float32Array(768);
		const rep768 = validateAvx2GpuMirrorBufferV1(aligned768, 768, 4, 64);
		expect(rep768.avx2MirrorReady).toBe(true);
		expect(rep768.cacheLineMirrorReady).toBe(true);
		expect(rep768.strideAligned).toBe(true);

		const ragged = new Float32Array([1, 2, 3, 4, 5, 6]); // 2 rows x 3 cols (12B/row)
		const packed = packAlignedRowMatrixV1(ragged, 2, 3, 64);
		expect(packed.strideBytes).toBe(64);
		expect(packed.alignedCols).toBe(16);
		expect(Array.from(packed.buffer.subarray(0, 4))).toEqual([1, 2, 3, 0]);
		expect(Array.from(packed.buffer.subarray(16, 20))).toEqual([4, 5, 6, 0]);
	});
});
