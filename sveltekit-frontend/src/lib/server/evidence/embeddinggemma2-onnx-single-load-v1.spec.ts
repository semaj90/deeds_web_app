// @vitest-environment node
import { expect, it, vi } from 'vitest';
import {
	embedEvidenceTextViaEg2WorkerV1,
	readEg2OnnxWorkerStatsV1,
	shutdownEg2OnnxWorkerV1,
} from './eg2-onnx-worker-client.js';
import {
	embedEvidenceTextWithEmbeddingGemma2OnnxV1,
	eg2RuntimeLoadCountV1,
} from './embeddinggemma2-onnx-image-v1.js';

// Real pinned model, app CPU lane only. Kept in its own file so the module runtime starts cold.
const modelDir = process.env.ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR;

it.skipIf(!modelDir)('loads EmbeddingGemma 2 once when the first calls arrive in parallel', async () => {
	vi.stubEnv('ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER', 'cpu');
	const embed = () => embedEvidenceTextViaEg2WorkerV1({
		text: 'The witness signed the lease agreement on 4 March.',
		kind: 'document',
		modelDir,
	});

	try {
		const [first, second] = await Promise.all([embed(), embed()]);
		const sequential = await embed();
		expect(first.executionProvider).toBe('CPUExecutionProvider');
		expect(second.outputSha256).toBe(first.outputSha256);
		expect(sequential.outputSha256).toBe(first.outputSha256);
		await expect(readEg2OnnxWorkerStatsV1()).resolves.toEqual({ runtimeLoadCount: 1 });
	} finally {
		await shutdownEg2OnnxWorkerV1();
	}
}, 300_000);

// The worker client queues calls, so only direct calls exercise the getRuntime race.
it.skipIf(!modelDir)('loads once when direct in-thread calls start in parallel', async () => {
	vi.stubEnv('ATLAS_EG2_MULTIMODAL_ONNX_PROVIDER', 'cpu');
	const embed = () => embedEvidenceTextWithEmbeddingGemma2OnnxV1({
		text: 'The witness signed the lease agreement on 4 March.',
		kind: 'document',
		modelDir,
	});
	const [first, second] = await Promise.all([embed(), embed()]);
	expect(eg2RuntimeLoadCountV1()).toBe(1);
	expect(second.outputSha256).toBe(first.outputSha256);
}, 300_000);
