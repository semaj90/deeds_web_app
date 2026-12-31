/**
 * Renders one export job off the main thread. It sends a frame, then waits for `next` before tracing
 * the following one, so frames cannot pile up. Cancel by terminating the worker.
 */
import { createRtFrameRendererV1, rtFrameRangeV1, type RtExportJobV1 } from '../reconstruction/scene-rt-frame-renderer-v1.js';

export type RtWorkerRequestV1 = { type: 'start'; job: RtExportJobV1 } | { type: 'next' };

let resume: (() => void) | undefined;

self.onmessage = async ({ data }: MessageEvent<RtWorkerRequestV1>) => {
	if (data.type === 'next') return resume?.();
	try {
		const renderer = createRtFrameRendererV1(data.job);
		for (const index of rtFrameRangeV1(data.job)) {
			const frame = await renderer.render(index);
			const more = new Promise<void>((resolve) => (resume = resolve));
			self.postMessage({ type: 'frame', frame }, {
				transfer: [frame.rgba.buffer, ...[frame.taau.color, frame.taau.depth, frame.taau.motion, frame.taau.reactive].map((a) => a.buffer)]
			});
			await more;
		}
		renderer.dispose();
		self.postMessage({ type: 'done' });
	} catch (error) {
		self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
	}
};
