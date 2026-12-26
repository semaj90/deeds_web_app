/// <reference lib="webworker" />
/** Thin worker entry. The logic is in $lib/splat/indexed-palette-worker-core-v1.ts. */
import { runPaletteWorkerRequestV1, type PaletteWorkerRequestV1 } from '../splat/indexed-palette-worker-core-v1.js';

self.onmessage = (event: MessageEvent<PaletteWorkerRequestV1>) => {
	const { response, transfer } = runPaletteWorkerRequestV1(event.data);
	(self as unknown as Worker).postMessage(response, transfer);
};
