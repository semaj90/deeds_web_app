import { describe, expect, it, vi } from 'vitest';
import { evaluateAtlasQueryEg2GateV1 } from './new_tools.js';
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
});
