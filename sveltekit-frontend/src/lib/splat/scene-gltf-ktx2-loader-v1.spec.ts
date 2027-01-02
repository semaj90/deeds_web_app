import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { describe, expect, it } from 'vitest';
import {
	KTX2_HEADER_BYTES_V1,
	KTX2_MAGIC_V1,
	KTX2_TRANSCODER_PATH_V1,
	alignWebGpuRowPitchV1,
	createAtlasKtx2LoaderV1,
	validateKtx2HeaderAndAlignmentV1,
	type SceneTextureRendererV1
} from './scene-gltf-ktx2-loader-v1.js';

function makeMinimalKtx2Header(width: number, height: number, levelCount = 1, supercompression = 1): Uint8Array {
	const buf = new Uint8Array(KTX2_HEADER_BYTES_V1);
	buf.set(KTX2_MAGIC_V1, 0);
	const view = new DataView(buf.buffer);
	view.setUint32(12, 0, true); // vkFormat = VK_FORMAT_UNDEFINED (BasisU)
	view.setUint32(20, width, true);
	view.setUint32(24, height, true);
	view.setUint32(40, levelCount, true);
	view.setUint32(44, supercompression, true);
	return buf;
}

describe('scene-gltf-ktx2-loader-v1', () => {
	it('stages offline Basis Universal WASM transcoder assets under static/libs/basis', () => {
		expect(KTX2_TRANSCODER_PATH_V1).toBe('/libs/basis/');
		expect(existsSync(resolve(process.cwd(), 'static/libs/basis/basis_transcoder.js'))).toBe(true);
		expect(existsSync(resolve(process.cwd(), 'static/libs/basis/basis_transcoder.wasm'))).toBe(true);
	});

	it('enforces WebGPU 256-byte texture row pitch alignment and rejects invalid values', () => {
		expect(alignWebGpuRowPitchV1(1)).toBe(256);
		expect(alignWebGpuRowPitchV1(256)).toBe(256);
		expect(alignWebGpuRowPitchV1(257)).toBe(512);
		expect(alignWebGpuRowPitchV1(64 * 4)).toBe(256);
		expect(alignWebGpuRowPitchV1(100 * 4)).toBe(512);
		expect(() => alignWebGpuRowPitchV1(0)).toThrow(RangeError);
		expect(() => alignWebGpuRowPitchV1(-4)).toThrow(RangeError);
		expect(() => alignWebGpuRowPitchV1(Number.NaN)).toThrow(RangeError);
	});

	it('validates KTX 2.0 header magic, dimensions, 4x4 block alignment, and fails closed on corruption', () => {
		const valid64 = validateKtx2HeaderAndAlignmentV1(makeMinimalKtx2Header(64, 64, 7, 1));
		expect(valid64).toEqual({
			vkFormat: 0,
			pixelWidth: 64,
			pixelHeight: 64,
			levelCount: 7,
			supercompressionScheme: 1,
			isBlock4x4Aligned: true,
			rgba8RowBytes: 256,
			webGpuAlignedRowBytes: 256
		});

		const nonBlock = validateKtx2HeaderAndAlignmentV1(makeMinimalKtx2Header(62, 62, 1, 2));
		expect(nonBlock.isBlock4x4Aligned).toBe(false);
		expect(nonBlock.webGpuAlignedRowBytes).toBe(256);

		expect(() => validateKtx2HeaderAndAlignmentV1(new Uint8Array(12))).toThrow('KTX2_HEADER_TRUNCATED');
		const badMagic = makeMinimalKtx2Header(64, 64);
		badMagic[0] = 0x00;
		expect(() => validateKtx2HeaderAndAlignmentV1(badMagic)).toThrow('KTX2_INVALID_MAGIC');
		expect(() => validateKtx2HeaderAndAlignmentV1(makeMinimalKtx2Header(0, 64))).toThrow('KTX2_INVALID_DIMENSIONS');
	});

	it('configures KTX2Loader with offline /libs/basis/ transcoder path and WebGPU/WebGL support detection', () => {
		const mockWebGpuRenderer = {
			isWebGPURenderer: true,
			hasFeature: () => false
		} as unknown as SceneTextureRendererV1;

		const loader = createAtlasKtx2LoaderV1(mockWebGpuRenderer, { workerLimit: 2 });
		try {
			expect(loader).toBeInstanceOf(KTX2Loader);
			expect(loader.transcoderPath).toBe('/libs/basis/');
			expect(loader.workerConfig).toBeTruthy();
		} finally {
			loader.dispose();
		}
		expect(() => createAtlasKtx2LoaderV1(mockWebGpuRenderer, { workerLimit: 0 })).toThrow('KTX2_INVALID_WORKER_LIMIT');
	});
});
