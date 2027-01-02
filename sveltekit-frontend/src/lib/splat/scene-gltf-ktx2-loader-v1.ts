import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { CompressedTexture, WebGLRenderer } from 'three';
import type { WebGPURenderer } from 'three/webgpu';

export type SceneTextureRendererV1 = WebGLRenderer | WebGPURenderer;

/** Local offline Basis Universal transcoder path (staged from three/examples/jsm/libs/basis). */
export const KTX2_TRANSCODER_PATH_V1 = '/libs/basis/' as const;
export const WEBGPU_TEXTURE_ROW_PITCH_ALIGN_V1 = 256 as const;
export const KTX2_HEADER_BYTES_V1 = 80 as const;

/** Khronos KTX 2.0 file identifier (12 bytes). */
export const KTX2_MAGIC_V1 = Uint8Array.of(
	0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a
);

export interface Ktx2HeaderAuditV1 {
	readonly vkFormat: number;
	readonly pixelWidth: number;
	readonly pixelHeight: number;
	readonly levelCount: number;
	readonly supercompressionScheme: number;
	readonly isBlock4x4Aligned: boolean;
	readonly rgba8RowBytes: number;
	readonly webGpuAlignedRowBytes: number;
}

export function alignWebGpuRowPitchV1(unalignedBytesPerRow: number): number {
	if (!Number.isSafeInteger(unalignedBytesPerRow) || unalignedBytesPerRow < 1) {
		throw new RangeError('KTX2_INVALID_ROW_PITCH');
	}
	return Math.ceil(unalignedBytesPerRow / WEBGPU_TEXTURE_ROW_PITCH_ALIGN_V1) * WEBGPU_TEXTURE_ROW_PITCH_ALIGN_V1;
}

/** Validate KTX 2.0 magic/header and compute WebGPU 256B row-pitch & 4x4 block alignment. */
export function validateKtx2HeaderAndAlignmentV1(bytes: Uint8Array | ArrayBuffer): Ktx2HeaderAuditV1 {
	const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (buf.byteLength < KTX2_HEADER_BYTES_V1) {
		throw new RangeError('KTX2_HEADER_TRUNCATED');
	}
	for (let i = 0; i < KTX2_MAGIC_V1.length; i++) {
		if (buf[i] !== KTX2_MAGIC_V1[i]) {
			throw new RangeError('KTX2_INVALID_MAGIC');
		}
	}
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const vkFormat = view.getUint32(12, true);
	const pixelWidth = view.getUint32(20, true);
	const pixelHeight = view.getUint32(24, true);
	const levelCount = Math.max(1, view.getUint32(40, true));
	const supercompressionScheme = view.getUint32(44, true);
	if (pixelWidth < 1 || pixelHeight < 1 || pixelWidth > 16384 || pixelHeight > 16384) {
		throw new RangeError('KTX2_INVALID_DIMENSIONS');
	}
	const rgba8RowBytes = pixelWidth * 4;
	return {
		vkFormat,
		pixelWidth,
		pixelHeight,
		levelCount,
		supercompressionScheme,
		isBlock4x4Aligned: pixelWidth % 4 === 0 && pixelHeight % 4 === 0,
		rgba8RowBytes,
		webGpuAlignedRowBytes: alignWebGpuRowPitchV1(rgba8RowBytes)
	};
}

export interface AtlasKtx2LoaderOptionsV1 {
	readonly transcoderPath?: string;
	readonly workerLimit?: number;
}

/** Create a bounded, offline-configured KTX2Loader supporting both WebGPURenderer and WebGLRenderer. */
export function createAtlasKtx2LoaderV1(
	renderer: SceneTextureRendererV1,
	options: AtlasKtx2LoaderOptionsV1 = {}
): KTX2Loader {
	const transcoderPath = options.transcoderPath ?? KTX2_TRANSCODER_PATH_V1;
	const workerLimit = options.workerLimit ?? 2;
	if (!Number.isInteger(workerLimit) || workerLimit < 1 || workerLimit > 8) {
		throw new RangeError('KTX2_INVALID_WORKER_LIMIT');
	}
	return new KTX2Loader()
		.setTranscoderPath(transcoderPath)
		.setWorkerLimit(workerLimit)
		.detectSupport(renderer);
}

/** Parse a standalone KTX 2.0 ArrayBuffer after validating its header/alignment, disposing workers cleanly. */
export async function parseKtx2BufferV1(
	buffer: ArrayBuffer,
	renderer: SceneTextureRendererV1,
	options: AtlasKtx2LoaderOptionsV1 = {}
): Promise<{ texture: CompressedTexture; header: Ktx2HeaderAuditV1 }> {
	const header = validateKtx2HeaderAndAlignmentV1(buffer);
	const ktx2Loader = createAtlasKtx2LoaderV1(renderer, options);
	try {
		const texture = await new Promise<CompressedTexture>((resolve, reject) => {
			ktx2Loader.parse(buffer, resolve, reject);
		});
		return { texture, header };
	} finally {
		ktx2Loader.dispose();
	}
}

/**
 * Parse a GLB with the installed Three.js Basis transcoder available for
 * KHR_texture_basisu textures. The returned GPU textures remain owned by the
 * parsed scene; only the temporary transcoder workers are disposed here.
 */
export async function parseSceneGltfWithKtx2V1(
	data: ArrayBuffer,
	renderer: SceneTextureRendererV1,
	resourcePath = '',
	options: AtlasKtx2LoaderOptionsV1 = {}
): Promise<GLTF> {
	const ktx2Loader = createAtlasKtx2LoaderV1(renderer, options);
	const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2Loader);

	try {
		return await gltfLoader.parseAsync(data, resourcePath);
	} finally {
		ktx2Loader.dispose();
	}
}
