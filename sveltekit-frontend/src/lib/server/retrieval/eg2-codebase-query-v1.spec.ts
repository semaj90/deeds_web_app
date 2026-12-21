import { describe, expect, it, vi } from 'vitest';
import {
	EMBEDDINGGEMMA2_ONNX_8094_EXTERNAL_DATA_SHA256,
	EMBEDDINGGEMMA2_ONNX_8094_MODEL,
	EMBEDDINGGEMMA2_ONNX_8094_PROCESSOR_CONFIG_SHA256,
	EMBEDDINGGEMMA2_ONNX_8094_SHA256,
	EMBEDDINGGEMMA2_ONNX_8094_TOKENIZER_SHA256,
} from '$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js';
import { EG2_VERIFIED_8094_MANIFEST_SHA256, embedEg2CodeQueryV1, eg2VectorSha256V1 } from './eg2-codebase-query-v1.js';

function worker(overrides: { manifest?: string; instance?: string; vector?: unknown[] } = {}) {
	const manifest = overrides.manifest ?? EG2_VERIFIED_8094_MANIFEST_SHA256;
	const sent: string[] = [];
	const signals: AbortSignal[] = [];
	const fetchImpl = vi.fn(async (url: unknown, init?: RequestInit) => {
		signals.push(init!.signal!);
		init!.signal!.throwIfAborted();
		if (String(url).endsWith('/health')) {
			return Response.json({
				model_id: EMBEDDINGGEMMA2_ONNX_8094_MODEL, instance_id: 'one', artifact_manifest_sha256: manifest,
				artifacts: {
					model_file_sha256: EMBEDDINGGEMMA2_ONNX_8094_SHA256,
					external_data_sha256: EMBEDDINGGEMMA2_ONNX_8094_EXTERNAL_DATA_SHA256,
					tokenizer_sha256: EMBEDDINGGEMMA2_ONNX_8094_TOKENIZER_SHA256,
					processor_config_sha256: EMBEDDINGGEMMA2_ONNX_8094_PROCESSOR_CONFIG_SHA256,
					manifest_sha256: manifest,
				},
			});
		}
		sent.push(JSON.parse(String(init!.body)).texts[0]);
		return Response.json({
			model_id: EMBEDDINGGEMMA2_ONNX_8094_MODEL, instance_id: overrides.instance ?? 'one',
			artifact_manifest_sha256: manifest,
			embeddings: { '768': [overrides.vector ?? Array.from({ length: 768 }, () => 1)] },
		});
	});
	return { fetchImpl: fetchImpl as unknown as typeof fetch, sent, signals };
}

describe('EG2 code query embedding', () => {
	it('returns the vector with the identity of how it was made', async () => {
		const { fetchImpl, sent } = worker();
		const result = await embedEg2CodeQueryV1('  retry backoff ', { fetchImpl });
		expect(sent).toEqual(['task: code retrieval | query: retry backoff']);
		expect(result).toMatchObject({
			representationId: 'semantic_768_eg2_trt_rtx_v1',
			workerManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
			queryRecipeRevision: 'embeddinggemma2.code-query.v1',
			truncated: false,
		});
		expect(result.formattedQueryChecksum).toMatch(/^sha256:[0-9a-f]{64}$/);
		expect(result.vectorSha256).toBe(eg2VectorSha256V1(result.vector));
		expect(result.workerVectorSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('keeps the worker digest separate from the normalized executor vector', async () => {
		const raw = Array.from({ length: 768 }, (_, i) => (i + 1) / 1000);
		const result = await embedEg2CodeQueryV1('query', { fetchImpl: worker({ vector: raw }).fetchImpl });
		expect(result.workerVectorSha256).toBe(eg2VectorSha256V1(new Float32Array(raw)));
		expect(result.vectorSha256).toBe(eg2VectorSha256V1(result.vector));
		expect(result.workerVectorSha256).not.toBe(result.vectorSha256);
	});

	it('hashes little-endian float32 bytes, the same recipe as Go', () => {
		const vector = Float32Array.from({ length: 768 }, (_, i) => (i - 384) / 1024);
		expect(eg2VectorSha256V1(vector)).toBe('sha256:a094e877bcc2317f4bf2f983a98eacc2b23ea492835f37d883d41fe32000b0d5');
	});

	it('reports a cut query and never leaves half a surrogate pair', async () => {
		const { fetchImpl, sent } = worker();
		const result = await embedEg2CodeQueryV1(`${'a'.repeat(999)}\u{1F600}tail`, { fetchImpl });
		expect(result).toMatchObject({ truncated: true, queryChars: 1005 });
		expect(sent[0]).toBe(`task: code retrieval | query: ${'a'.repeat(999)}`);
	});

	it.each([
		['another worker build', { manifest: 'f'.repeat(64) }],
		['a different worker instance', { instance: 'two' }],
		['a non-finite component', { vector: [null, ...Array.from({ length: 767 }, () => 1)] }],
		['a short vector', { vector: [1, 2, 3] }],
	])('refuses %s', async (_name, overrides) => {
		await expect(embedEg2CodeQueryV1('q', { fetchImpl: worker(overrides).fetchImpl })).rejects.toThrow(/EMBEDDINGGEMMA2_ONNX_8094_/);
	});

	it('stops on the caller signal, and the timeout still applies when a signal is passed', async () => {
		const caller = new AbortController();
		caller.abort(new Error('CALLER_GONE'));
		await expect(embedEg2CodeQueryV1('q', { signal: caller.signal, fetchImpl: worker().fetchImpl })).rejects.toThrow('CALLER_GONE');
		const hang = ((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
			init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
		})) as unknown as typeof fetch;
		await expect(embedEg2CodeQueryV1('q', { signal: new AbortController().signal, timeoutMs: 20, fetchImpl: hang })).rejects.toMatchObject({ name: 'TimeoutError' });
	});
});
