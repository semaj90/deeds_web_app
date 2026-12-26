import { INDEXED_PALETTE_TEXTURE_REVISION_V1, type IndexedTexture4BppV1 } from './indexed-palette-texture-v1.js';
import { INDEXED_PALETTE_WORKER_SCHEMA_V1, type PaletteWorkerRequestV1, type PaletteWorkerResponseV1 } from './indexed-palette-worker-core-v1.js';

export type PaletteWorkerErrorCodeV1 =
	| 'PALETTE_REQUEST_INVALID' | 'PALETTE_CODEC_FAILED' | 'PALETTE_WORKER_FAILED' | 'PALETTE_WORKER_POST_FAILED' | 'PALETTE_CANCELLED';

export class PaletteWorkerErrorV1 extends Error {
	constructor(readonly code: PaletteWorkerErrorCodeV1, message: string) {
		super(message);
		this.name = 'PaletteWorkerErrorV1';
	}
}

export interface PaletteWorkerLikeV1 {
	postMessage(message: PaletteWorkerRequestV1, transfer: ArrayBuffer[]): void;
	terminate(): void;
	onmessage: ((event: MessageEvent<PaletteWorkerResponseV1>) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
}

type Options = { signal?: AbortSignal; createWorker?: () => PaletteWorkerLikeV1 };

const createDefaultWorker = (): PaletteWorkerLikeV1 =>
	new Worker(new URL('../workers/indexed-palette.worker.ts', import.meta.url), { type: 'module' });

/**
 * One worker per request, always terminated when it settles. The codec runs synchronously inside the
 * worker, so terminating it is the only way to stop it, and it also frees the transferred buffers.
 */
function run(request: PaletteWorkerRequestV1, { signal, createWorker = createDefaultWorker }: Options): Promise<PaletteWorkerResponseV1> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new PaletteWorkerErrorV1('PALETTE_CANCELLED', 'Palette work was cancelled.'));
		const worker = createWorker();
		const settle = (finish: () => void) => {
			signal?.removeEventListener('abort', onAbort);
			worker.onmessage = null;
			worker.onerror = null;
			worker.terminate();
			finish();
		};
		const fail = (code: PaletteWorkerErrorCodeV1, message: string) => settle(() => reject(new PaletteWorkerErrorV1(code, message)));
		const onAbort = () => fail('PALETTE_CANCELLED', 'Palette work was cancelled.');
		signal?.addEventListener('abort', onAbort, { once: true });
		worker.onmessage = ({ data }) => (data.type === 'error' ? fail(data.code, data.message) : settle(() => resolve(data)));
		worker.onerror = (event) => fail('PALETTE_WORKER_FAILED', event.message || 'Palette worker failed.');
		try {
			worker.postMessage(request, [request.bytes]);
		} catch (cause) {
			fail('PALETTE_WORKER_POST_FAILED', cause instanceof Error ? cause.message : String(cause));
		}
	});
}

const frame = (width: number, height: number, bytes: ArrayBuffer) => ({
	schema: INDEXED_PALETTE_WORKER_SCHEMA_V1, paletteRevision: INDEXED_PALETTE_TEXTURE_REVISION_V1,
	nibbleOrder: 'EVEN_PIXEL_LOW' as const, width, height, bytes
});

/** Quantize tightly packed RGBA off the main thread. `rgba` is transferred and detached. */
export async function quantizeRgbaInWorkerV1(input: { width: number; height: number; rgba: ArrayBuffer; alphaThreshold?: number }, options: Options = {}): Promise<IndexedTexture4BppV1> {
	const response = await run({ type: 'quantize', ...frame(input.width, input.height, input.rgba), rowStrideBytes: input.width * 4, alphaThreshold: input.alphaThreshold ?? 0 }, options);
	if (response.type !== 'quantized') throw new PaletteWorkerErrorV1('PALETTE_WORKER_FAILED', 'Palette worker returned the wrong result.');
	return response.texture;
}

/** Expand a packed texture off the main thread. The texture is copied, so the caller keeps it. */
export async function decodeIndexed4BppInWorkerV1(texture: IndexedTexture4BppV1, options: Options = {}): Promise<Uint8ClampedArray> {
	const response = await run({ type: 'decode', ...frame(texture.width, texture.height, texture.packedIndices.slice().buffer as ArrayBuffer) }, options);
	if (response.type !== 'decoded') throw new PaletteWorkerErrorV1('PALETTE_WORKER_FAILED', 'Palette worker returned the wrong result.');
	return response.rgba;
}
