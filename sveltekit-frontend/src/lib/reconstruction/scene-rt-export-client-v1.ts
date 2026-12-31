/**
 * Main-thread side of the ray-traced export: runs the worker, JPEG-encodes each frame and returns the
 * body the existing `/demos/scene-encoder/export` route accepts (`application/octet-stream`).
 */
import type { RtExportJobV1, RtFrameV1 } from './scene-rt-frame-renderer-v1.js';

export interface RtWorkerLikeV1 {
	onmessage: ((event: MessageEvent) => void) | null;
	onerror: ((event: ErrorEvent) => void) | null;
	postMessage(message: unknown): void;
	terminate(): void;
}

const defaultWorker = (): RtWorkerLikeV1 =>
	new Worker(new URL('../workers/scene-rt-frame.worker.ts', import.meta.url), { type: 'module' });

/** Calls `onFrame` in order, one at a time. Aborting terminates the worker and rejects with AbortError. */
export function renderRtFramesV1(
	job: RtExportJobV1,
	onFrame: (frame: RtFrameV1) => void | Promise<void>,
	options: { signal?: AbortSignal; createWorker?: () => RtWorkerLikeV1 } = {}
): Promise<void> {
	const { signal } = options;
	const aborted = () => new DOMException('Render aborted', 'AbortError');
	if (signal?.aborted) return Promise.reject(aborted());
	const worker = (options.createWorker ?? defaultWorker)();
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (error?: unknown) => {
			if (settled) return;
			settled = true;
			signal?.removeEventListener('abort', onAbort);
			worker.terminate();
			if (error) reject(error);
			else resolve();
		};
		const onAbort = () => finish(aborted());
		signal?.addEventListener('abort', onAbort);
		worker.onerror = (event) => finish(new Error(event.message || 'RT_WORKER_FAILED'));
		worker.onmessage = async ({ data }) => {
			if (data.type === 'done') return finish();
			if (data.type === 'error') return finish(new Error(data.message));
			try {
				await onFrame(data.frame);
				if (!settled) worker.postMessage({ type: 'next' });
			} catch (error) {
				finish(error);
			}
		};
		worker.postMessage({ type: 'start', job });
	});
}

export function rtFrameToJpegV1(frame: Pick<RtFrameV1, 'rgba' | 'width' | 'height'>, quality = 0.9): Promise<Blob> {
	const canvas = document.createElement('canvas');
	canvas.width = frame.width;
	canvas.height = frame.height;
	const context = canvas.getContext('2d');
	if (!context) return Promise.reject(new Error('2D canvas is unavailable'));
	context.putImageData(new ImageData(frame.rgba, frame.width, frame.height), 0, 0);
	return new Promise((resolve, reject) =>
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Frame capture failed'))), 'image/jpeg', quality));
}

/** Concatenated JPEG frames, ready to POST. */
export async function renderRtExportBodyV1(
	job: RtExportJobV1,
	options: {
		signal?: AbortSignal;
		onProgress?: (frame: RtFrameV1) => void;
		encode?: (frame: RtFrameV1) => Promise<Blob>;
		createWorker?: () => RtWorkerLikeV1;
	} = {}
): Promise<Blob> {
	const frames: Blob[] = [];
	await renderRtFramesV1(job, async (frame) => {
		options.onProgress?.(frame);
		frames.push(await (options.encode ?? rtFrameToJpegV1)(frame));
	}, options);
	return new Blob(frames, { type: 'application/octet-stream' });
}
