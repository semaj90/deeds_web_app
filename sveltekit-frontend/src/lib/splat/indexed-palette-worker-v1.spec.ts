// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { decodeIndexed4BppToRgbaV1, INDEXED_PALETTE_TEXTURE_REVISION_V1, quantizeRgbaToIndexed4BppV1 } from './indexed-palette-texture-v1.js';
import { decodeIndexed4BppInWorkerV1, quantizeRgbaInWorkerV1, type PaletteWorkerLikeV1 } from './indexed-palette-worker-client-v1.js';
import { INDEXED_PALETTE_WORKER_SCHEMA_V1, runPaletteWorkerRequestV1, type PaletteWorkerRequestV1 } from './indexed-palette-worker-core-v1.js';

// Three pixels: an odd count, with one transparent pixel.
const pixels = () => new Uint8Array([200, 30, 30, 255, 0, 0, 0, 0, 20, 200, 210, 255]);

function fakeWorker(respond = true) {
	const worker: PaletteWorkerLikeV1 & { terminate: ReturnType<typeof vi.fn> } = {
		onmessage: null, onerror: null, terminate: vi.fn(),
		postMessage(message, transfer) {
			const received = structuredClone(message, { transfer }) as PaletteWorkerRequestV1;
			if (respond) queueMicrotask(() => worker.onmessage?.({ data: runPaletteWorkerRequestV1(received).response } as MessageEvent));
		}
	};
	return worker;
}

describe('indexed palette worker', () => {
	it('matches the main-thread codec both ways, transfers the source and stops the worker', async () => {
		const worker = fakeWorker();
		const rgba = pixels().buffer;
		const texture = await quantizeRgbaInWorkerV1({ width: 3, height: 1, rgba }, { createWorker: () => worker });
		expect(texture).toEqual(quantizeRgbaToIndexed4BppV1(3, 1, pixels()));
		expect(rgba.byteLength).toBe(0);
		expect(worker.terminate).toHaveBeenCalledTimes(1);

		expect(await decodeIndexed4BppInWorkerV1(texture, { createWorker: () => fakeWorker() })).toEqual(decodeIndexed4BppToRgbaV1(texture));
		expect(texture.packedIndices.byteLength).toBe(2);
	});

	it('cancels work in progress, and before it starts', async () => {
		const worker = fakeWorker(false);
		const abort = new AbortController();
		const job = quantizeRgbaInWorkerV1({ width: 3, height: 1, rgba: pixels().buffer }, { createWorker: () => worker, signal: abort.signal });
		abort.abort();
		await expect(job).rejects.toMatchObject({ code: 'PALETTE_CANCELLED' });
		expect(worker.terminate).toHaveBeenCalledTimes(1);
		const createWorker = vi.fn();
		await expect(quantizeRgbaInWorkerV1({ width: 3, height: 1, rgba: pixels().buffer }, { createWorker, signal: abort.signal })).rejects.toMatchObject({ code: 'PALETTE_CANCELLED' });
		expect(createWorker).not.toHaveBeenCalled();
	});

	it('reports a crash and a bad size, and still stops the worker', async () => {
		const crashed = fakeWorker(false);
		const job = quantizeRgbaInWorkerV1({ width: 3, height: 1, rgba: pixels().buffer }, { createWorker: () => crashed });
		crashed.onerror?.({ message: 'boom' } as ErrorEvent);
		await expect(job).rejects.toMatchObject({ code: 'PALETTE_WORKER_FAILED', message: 'boom' });
		const worker = fakeWorker();
		await expect(quantizeRgbaInWorkerV1({ width: 4, height: 1, rgba: pixels().buffer }, { createWorker: () => worker })).rejects.toMatchObject({ code: 'PALETTE_CODEC_FAILED' });
		expect([crashed.terminate.mock.calls.length, worker.terminate.mock.calls.length]).toEqual([1, 1]);
	});

	it.each([['schema', 'other'], ['paletteRevision', 'other'], ['nibbleOrder', 'ODD_PIXEL_LOW'], ['rowStrideBytes', 16], ['type', 'other'], ['bytes', null]])('rejects a wrong %s', (key, value) => {
		const request = {
			type: 'quantize', schema: INDEXED_PALETTE_WORKER_SCHEMA_V1, paletteRevision: INDEXED_PALETTE_TEXTURE_REVISION_V1,
			nibbleOrder: 'EVEN_PIXEL_LOW', width: 3, height: 1, rowStrideBytes: 12, alphaThreshold: 0, bytes: pixels().buffer, [key]: value
		};
		expect(runPaletteWorkerRequestV1(request as unknown as PaletteWorkerRequestV1).response).toMatchObject({ type: 'error', code: 'PALETTE_REQUEST_INVALID' });
	});
});
