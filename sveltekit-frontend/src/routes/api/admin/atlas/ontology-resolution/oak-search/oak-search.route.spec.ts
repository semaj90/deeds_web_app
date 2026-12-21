import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
	MINIFORGE_SIDECAR_URL: undefined as string | undefined,
	LANGEXTRACT_URL: undefined as string | undefined,
}));

vi.mock('$lib/server/env.server.js', () => ({ ENV: env }));

import { POST } from './+server.js';

describe('POST /api/admin/atlas/ontology-resolution/oak-search', () => {
	beforeEach(() => vi.restoreAllMocks());

	it('rejects non-admin callers before parsing or contacting OAK', async () => {
		const json = vi.fn();
		const fetch = vi.spyOn(globalThis, 'fetch');
		await expect(POST({
			locals: { user: { id: 'user-1', role: 'user' } },
			request: { json },
		} as never)).rejects.toMatchObject({ status: 403 });
		expect(json).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
	});

	it('rejects invalid bodies without contacting OAK', async () => {
		const fetch = vi.spyOn(globalThis, 'fetch');
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: { json: async () => ({ query: '' }) },
		} as never);
		expect(response.status).toBe(400);
		expect(fetch).not.toHaveBeenCalled();
	});

	it('returns 503 when the OAK sidecar URL is not configured', async () => {
		const fetch = vi.spyOn(globalThis, 'fetch');
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: { json: async () => ({ query: 'ontology term' }) },
		} as never);

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ ok: false, error: 'oak_kernel_not_configured' });
		expect(fetch).not.toHaveBeenCalled();
	});

	it('forwards explicit sourceProfile queries to /ontology/oaklib/search via existing transport owner', async () => {
		env.MINIFORGE_SIDECAR_URL = 'http://sidecar.test';
		try {
			const rev = 'sha256:8e651ef5bd4d0f8c702a7dd751687bf912fdbe470f198ae6e41b5248517cb14c';
			const prod = 'miniforge-nlp-sidecar-v2:sha256:cd9f3cc4483b57de0a5c596412312b4f1533561fdadaaaffd772cdaed5c452d3';
			const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
				schema: 'atlas.oaklib-label-search-response.v1',
				status: 'PROPOSAL_ONLY',
				ontologyRevision: rev,
				producerRevision: prod,
				sourceProfile: 'configured',
				matches: [{ searchText: 'retrieval', externalIds: ['ATLASDOM:retrieval'] }],
				candidateBundle: {
					schema: 'atlas.oaklib-candidate-bundle.v1',
					sourceSelector: 'atlas-local-ontology',
					ontologyRevision: rev,
					producerRevision: prod,
					concepts: [{
						schema: 'atlas.oaklib-concept-candidate.v1',
						candidateId: 'oaklib-concept-candidate:9be4435be52f2c92336542167b07f79d',
						externalId: 'ATLASDOM:retrieval',
						label: 'retrieval',
						description: null,
						namespace: 'external-oaklib',
						ontologyRevision: rev,
						producerRevision: prod,
						evidenceRefs: ['oaklib:atlas-local-ontology:entity:ATLASDOM:retrieval'],
						status: 'PROPOSED',
						canonicalAuthority: false,
					}],
					relations: [],
					mappingProviderStatus: 'AVAILABLE',
					mappingCandidates: [],
					canonicalAuthority: false,
				},
				canonicalAuthority: false,
				writesPerformed: false,
			}), { status: 200, headers: { 'content-type': 'application/json' } }));

			const response = await POST({
				locals: { user: { id: 'admin-1', role: 'admin' } },
				request: { json: async () => ({ query: 'retrieval', sourceProfile: 'configured', maxCandidatesPerTerm: 3 }) },
			} as never);

			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.ok).toBe(true);
			expect(body.mode).toBe('oaklib_label_search');
			expect(body.result.canonicalAuthority).toBe(false);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
			expect(calledUrl).toBe('http://sidecar.test/ontology/oaklib/search');
			expect(calledInit?.method).toBe('POST');
			expect(JSON.parse(String(calledInit?.body))).toEqual({
				terms: ['retrieval'],
				maxCandidatesPerTerm: 3,
				sourceProfile: 'configured',
			});
		} finally {
			env.MINIFORGE_SIDECAR_URL = undefined;
		}
	});
});
