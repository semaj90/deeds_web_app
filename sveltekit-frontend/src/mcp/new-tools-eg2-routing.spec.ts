import { describe, expect, it, vi } from 'vitest';
import { encodeEg2QueryVectorV1, evaluateAtlasQueryEg2GateV1, l2NormalizePrefixV1 } from './new_tools.js';
import { traceSearchInputSchema } from './read-tool-bounds.js';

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

	it('encodeEg2QueryVectorV1 fails closed on unavailable encoder or model mismatch and returns 768D vector when compatible', async () => {
		const down = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: vi.fn(async () => {
				throw new Error('ECONNREFUSED');
			}) as unknown as typeof fetch,
		});
		expect(down).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_UNAVAILABLE' });

		const mismatch = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: vi.fn(async () =>
				new Response(JSON.stringify({ model: 'embeddinggemma:latest', embeddings: [new Array(768).fill(0.1)] }), { status: 200 })
			) as unknown as typeof fetch,
		});
		expect(mismatch).toEqual({ ok: false, error: 'EG2_QUERY_ENCODER_MODEL_MISMATCH' });

		const ok = await encodeEg2QueryVectorV1('resolveEg2MrlProjectionBinding', {
			fetchImpl: vi.fn(async () =>
				new Response(
					JSON.stringify({ model: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1', embeddings: [new Array(768).fill(0.25)] }),
					{ status: 200 }
				)
			) as unknown as typeof fetch,
		});
		expect(ok.ok).toBe(true);
		if (ok.ok) expect(ok.vector).toHaveLength(768);
	});
});
