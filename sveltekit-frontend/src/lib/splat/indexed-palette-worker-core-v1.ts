import {
	decodeIndexed4BppToRgbaV1, INDEXED_PALETTE_PIXEL_LIMIT_V1, INDEXED_PALETTE_TEXTURE_REVISION_V1,
	quantizeRgbaToIndexed4BppV1, type IndexedTexture4BppV1
} from './indexed-palette-texture-v1.js';

export const INDEXED_PALETTE_WORKER_SCHEMA_V1 = 'atlas-indexed-palette-worker-v1' as const;

type PaletteWorkerFrameV1 = {
	schema: typeof INDEXED_PALETTE_WORKER_SCHEMA_V1;
	paletteRevision: typeof INDEXED_PALETTE_TEXTURE_REVISION_V1;
	/** Row-major; even pixels occupy the low nibble. The only order the codec supports. */
	nibbleOrder: 'EVEN_PIXEL_LOW';
	width: number;
	height: number;
	/** Transferred, so the sender's buffer is detached. */
	bytes: ArrayBuffer;
};

export type PaletteWorkerRequestV1 =
	| (PaletteWorkerFrameV1 & { type: 'quantize'; rowStrideBytes: number; /** Alpha at or below this maps to index 0. */ alphaThreshold: number })
	| (PaletteWorkerFrameV1 & { type: 'decode' });

export type PaletteWorkerResponseV1 =
	| { type: 'quantized'; texture: IndexedTexture4BppV1 }
	| { type: 'decoded'; rgba: Uint8ClampedArray }
	| { type: 'error'; code: 'PALETTE_REQUEST_INVALID' | 'PALETTE_CODEC_FAILED'; message: string };

/** Run one request. Pure, so it is tested without a Worker. */
export function runPaletteWorkerRequestV1(request: PaletteWorkerRequestV1): { response: PaletteWorkerResponseV1; transfer: ArrayBuffer[] } {
	const invalid = (message: string) => ({ response: { type: 'error' as const, code: 'PALETTE_REQUEST_INVALID' as const, message }, transfer: [] });
	if (request?.schema !== INDEXED_PALETTE_WORKER_SCHEMA_V1) return invalid('Unsupported palette worker schema.');
	if (request.paletteRevision !== INDEXED_PALETTE_TEXTURE_REVISION_V1) return invalid('Unsupported palette revision.');
	if (request.nibbleOrder !== 'EVEN_PIXEL_LOW') return invalid('Unsupported nibble order.');
	if (!(request.bytes instanceof ArrayBuffer) || request.bytes.byteLength > INDEXED_PALETTE_PIXEL_LIMIT_V1 * 4) return invalid('Pixel buffer is missing or too large.');
	try {
		if (request.type === 'quantize') {
			if (request.rowStrideBytes !== request.width * 4) return invalid('Rows must be tightly packed RGBA.');
			const texture = quantizeRgbaToIndexed4BppV1(request.width, request.height, new Uint8Array(request.bytes), request.alphaThreshold);
			return { response: { type: 'quantized', texture }, transfer: [texture.packedIndices.buffer as ArrayBuffer] };
		}
		if (request.type === 'decode') {
			const rgba = decodeIndexed4BppToRgbaV1({
				format: INDEXED_PALETTE_TEXTURE_REVISION_V1, paletteRevision: request.paletteRevision,
				width: request.width, height: request.height, pixelCount: request.width * request.height,
				packedIndices: new Uint8Array(request.bytes)
			});
			return { response: { type: 'decoded', rgba }, transfer: [rgba.buffer as ArrayBuffer] };
		}
		return invalid('Unsupported palette request type.');
	} catch (cause) {
		return { response: { type: 'error', code: 'PALETTE_CODEC_FAILED', message: cause instanceof Error ? cause.message : String(cause) }, transfer: [] };
	}
}
