import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { encodeEg2QueryVectorV1, evaluateAtlasQueryEg2GateV1, l2NormalizePrefixV1 } from './new_tools.js';
import { traceSearchInputSchema } from './read-tool-bounds.js';

const hex = (digit: string) => digit.repeat(64);
const leaseId = 'b'.repeat(32);
const generation = 12;
const gpuIdentity = 'GPU-12345678-abcd';
const workerInstanceId = 'a'.repeat(32);
const modelId = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
const compileReceiptBytes = new TextEncoder().encode(JSON.stringify({
	schema: 'atlas.eg2-rtx-ep-context.v1',
	status: 'PASS',
	ortVersion: '1.32.0',
	source: { path: 'graph.onnx', sha256: hex('1') },
	weightsSha256: hex('2'),
	tokenizerSha256: hex('3'),
	artifacts: [{ path: 'model_trt_ctx.onnx', sha256: hex('4') }, { path: 'x.engine', sha256: hex('5') }],
}));
const admission = {
	expectedOwner: 'eg2-trt-rtx-18094',
	expectedModelId: modelId,
	expectedArtifactManifestSha256: hex('6'),
	lease: {
		schema: 'atlas.gpu-vram-lease.v1', status: 'GPU_LEASE_GRANTED', owner: 'eg2-trt-rtx-18094',
		admissionState: 'VERIFIED_STOPPED', freeMiBAtGrant: 4096, minFreeMiB: 2048,
		grantedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString(),
		leaseId, generation, gpuIdentity, workerInstanceId,
	},
	compileReceiptBytes,
	compileReceiptSha256: createHash('sha256').update(compileReceiptBytes).digest('hex'),
};
const health = {
	status: 'ok', model_id: modelId, fallback_to_cpu: false, fallback_used: false,
	requested_providers: ['NvTensorRTRTXExecutionProvider'],
	providers: ['NvTensorRTRTXExecutionProvider', 'CPUExecutionProvider'],
	max_tokens: 512, max_batch: 8, max_padded_tokens: 4096, ort_version: '1.32.0',
	ep_package_version: '0.5.0', trt_rtx_engine_version: '1.7.1.116',
	instance_id: workerInstanceId, ort_profile_prefix: 'C:\\tmp\\eg2\\profile',
	artifacts: { model_file_sha256: hex('4'), tokenizer_sha256: hex('3'), engines: [{ sha256: hex('5') }], manifest_sha256: hex('6') },
	artifact_manifest_sha256: hex('6'), gpu_lease_valid: true, gpu_lease_id: leaseId,
	gpu_lease_generation: generation, gpu_identity: gpuIdentity, gpu_worker_instance_id: workerInstanceId,
};

function admittedFetch(embedPayload: Record<string, unknown>) {
	return vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/health')
		? new Response(JSON.stringify(health), { status: 200 })
		: new Response(JSON.stringify(embedPayload), { status: 200 })) as unknown as typeof fetch;
}

describe('atlas.query EG2 routing gate', () => {
	it('preserves legacy semantic_768 compatibility when representationId is omitted', async () => {
		const parsed = traceSearchInputSchema.parse({ query: 'find SearchRuntime' });
		expect(parsed.representationId).toBeUndefined();
		const res = await evaluateAtlasQueryEg2GateV1(parsed);
		expect(res).toEqual({ mode: 'legacy_semantic_768', ok: true });
	});

	it('fails closed when eg2_768 is requested without admittedWorkspaceRevision or semanticRepresentationRevision', async () => {
		const res = await evaluateAtlasQueryEg2GateV1({ representationId: 'eg2_768' });
		expect(res).toEqual({
			mode: 'eg2_768',
			ok: false,
			error: 'EG2_WORKSPACE_AND_REPRESENTATION_REQUIRED',
		});
	});

	it('fails closed when EG2 MRL projection binding is absent (never falls back to legacy)', async () => {
		const resolver = vi.fn(async () => null);
		const res = await evaluateAtlasQueryEg2GateV1(
			{
				representationId: 'eg2_768',
				admittedWorkspaceRevision: `sha256:${'a'.repeat(64)}`,
				semanticRepresentationRevision: 'semantic_768_eg2_trt_rtx_v1',
			},
			resolver,
		);
		expect(resolver).toHaveBeenCalledOnce();
		expect(res).toEqual({
			mode: 'eg2_768',
			ok: false,
			error: 'EG2_MRL_PROJECTION_BINDING_MISSING',
		});
	});

	it('returns projectionRevision when EG2 MRL projection binding is confirmed', async () => {
		const resolver = vi.fn(async () => ({ projectionRevision: 'eg2-mrl-proj:v1' }));
		const res = await evaluateAtlasQueryEg2GateV1(
			{
				representationId: 'eg2_768',
				admittedWorkspaceRevision: `sha256:${'a'.repeat(64)}`,
				semanticRepresentationRevision: 'semantic_768_eg2_trt_rtx_v1',
			},
			resolver,
		);
		expect(res).toEqual({
			mode: 'eg2_768',
			ok: true,
			projectionRevision: 'eg2-mrl-proj:v1',
		});
	});

	it('l2NormalizePrefixV1 slices 256D/768D prefixes to unit norm and rejects short or zero vectors', () => {
		const vec768 = Array.from({ length: 768 }, (_, i) => (i % 7) + 1);
		const p256 = l2NormalizePrefixV1(vec768, 256);
		expect(p256).not.toBeNull();
		expect(p256!.length).toBe(256);
		const norm256 = Math.sqrt(p256!.reduce((s, v) => s + v * v, 0));
		expect(norm256).toBeCloseTo(1.0, 5);
		expect(l2NormalizePrefixV1([1, 2, 3], 256)).toBeNull();
		expect(l2NormalizePrefixV1(new Array(256).fill(0), 256)).toBeNull();
	});

	it('encodeEg2QueryVectorV1 fails closed without a shared lease admission', async () => {
		const down = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: vi.fn(async () => {
				throw new Error('ECONNREFUSED');
			}) as unknown as typeof fetch,
		});
		expect(down).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_NOT_ADMITTED' });

		const unavailable = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			admission,
			fetchImpl: vi.fn(async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch,
		});
		expect(unavailable).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_UNAVAILABLE' });
	});

	it('attests the shared lease, compiled worker, response identity, and exact finite 768D vector', async () => {
		const fetchImpl = admittedFetch({
			model_id: modelId, instance_id: workerInstanceId, artifact_manifest_sha256: hex('6'),
			tokenizer_sha256: hex('3'), gpu_lease_id: leaseId, gpu_lease_generation: generation, gpu_identity: gpuIdentity,
			embeddings: [new Array(768).fill(0.25)],
		});
		const ok = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', { fetchImpl, admission });
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(ok.ok).toBe(true);
		if (ok.ok) expect(ok.vector).toHaveLength(768);

		const mismatch = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: admittedFetch({ model_id: 'embeddinggemma:latest' }), admission,
		});
		expect(mismatch).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_MODEL_MISMATCH' });

		const forgedWorker = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: admittedFetch({
				model_id: modelId, instance_id: 'other-worker', artifact_manifest_sha256: hex('6'),
				tokenizer_sha256: hex('3'), gpu_lease_id: leaseId, gpu_lease_generation: generation, gpu_identity: gpuIdentity,
				embeddings: [new Array(768).fill(0.25)],
			}), admission,
		});
		expect(forgedWorker).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_WORKER_MISMATCH' });

		const invalidVector = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: admittedFetch({
				model_id: modelId, instance_id: workerInstanceId, artifact_manifest_sha256: hex('6'),
				tokenizer_sha256: hex('3'), gpu_lease_id: leaseId, gpu_lease_generation: generation, gpu_identity: gpuIdentity,
				embeddings: [new Array(768).fill(0)],
			}), admission,
		});
		expect(invalidVector).toEqual({ ok: false, error: 'EG2_INVALID_QUERY_VECTOR_DIMENSIONS' });
	});
});
