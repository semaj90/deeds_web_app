import { describe, expect, it, vi } from 'vitest';
import { createRlmSearchAdapter as createAdapter } from './rlm-search-adapter.js';
import type { RlmSearchRequest } from './rlm-contract.js';
import { createAtlasSearchAdapter } from '../retrieval/search-runtime-adapter.js';

vi.mock('../retrieval/search-runtime-adapter.js', () => ({ createAtlasSearchAdapter: vi.fn() }));

const request: RlmSearchRequest = {
	requestId: 'req-1',
	workspaceRevision: 'workspace-r1',
	policyRevision: 'policy-r1',
	query: 'find retrieval',
	budget: {
		maxDepth: 2, maxSubcalls: 4, maxSearchCalls: 2, maxGraphExpansions: 1,
		maxPacketsHydrated: 10, maxTokens: 1000, deadlineMs: 1000,
	},
};

const response = {
	packets: [{ packet_key: 'packet-1', workspace_revision: 'workspace-r1' } as never],
	 topPacketKeys: ['packet-1'],
	metadata: {} as never,
	provenance: {} as never,
};

const environment = {
	schema: 'atlas.rlm-environment.v1' as const, contextArtifactId: 'context-r1',
	candidateSnapshotRevision: 'candidates-r1', ordinalMapChecksum: 'ordinal-r1',
	candidateOrdinals: [1], permittedOperations: ['FILTER' as const],
	maxDepth: 1, maxSubcalls: 1, maxTokens: 100, maxWallClockMs: 1000,
	maxFetchedBytes: 1024, maxCandidateExpansion: 10,
};
function createRlmSearchAdapter(options: Parameters<typeof createAdapter>[0]) {
	const adapter = createAdapter({ ...options, resolveScope: async () => ({
		contextArtifactId: environment.contextArtifactId,
		workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
		taxonomyRevision: undefined, ontologyRevision: undefined,
		candidateSnapshotRevision: environment.candidateSnapshotRevision,
		ordinalMapChecksum: environment.ordinalMapChecksum, packetKeysByOrdinal: new Map([[1, 'packet-1']]),
	}) });
	return { search: (input: RlmSearchRequest) => adapter.search({ ...input, environment: input.environment ?? environment }) };
}

describe('RLM SearchRuntime adapter', () => {
	it('requires a current grant and sends the default runtime a read-only source-bound scope', async () => {
		const search = vi.fn(async () => response);
		vi.mocked(createAtlasSearchAdapter).mockReturnValue({ search } as never);
		const hash = 'sha256:' + 'a'.repeat(64);
		const scope = { contextArtifactId: environment.contextArtifactId, workspaceRevision: request.workspaceRevision,
			policyRevision: request.policyRevision, candidateSnapshotRevision: environment.candidateSnapshotRevision,
			ordinalMapChecksum: environment.ordinalMapChecksum, packetKeysByOrdinal: new Map([[1, 'packet-1']]),
			actorGrant: { status: 'AUTHORIZED' as const, actorId: 'actor', workspaceId: '00000000-0000-4000-8000-000000000001',
				workspaceRevision: request.workspaceRevision, repositoryIds: ['repo'], allowedSourceRefs: ['file'], authorityRef: 'grant', expiresAt: new Date(Date.now() + 60000).toISOString() },
			sourceRevisionByRef: { file: hash }, sourceRefByPacketKey: { 'packet-1': 'file' } };
		await expect(createAdapter({ resolveScope: async () => ({ ...scope, actorGrant: undefined }) })
			.search({ ...request, environment })).rejects.toThrow('RLM_SEARCH_GRANT_REQUIRED');
		expect(search).not.toHaveBeenCalled();
		search.mockResolvedValueOnce({ ...response, packets: [{ ...response.packets[0], source_ref: 'file', source_revision: hash } as never] });
		await createAdapter({ resolveScope: async () => scope }).search({ ...request, environment });
		expect(createAtlasSearchAdapter).toHaveBeenCalledWith({ userId: 'actor', readOnly: true });
		expect(search).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: scope.actorGrant.workspaceId,
			filters: expect.objectContaining({ sourceRefs: ['file'] }) }), expect.objectContaining({
			requireActorGrant: true, actorGrant: scope.actorGrant, sourceRevisionByRef: { file: hash } }));
	});

	it('rejects substituted source bindings and changes during retrieval', async () => {
		const hash = 'sha256:' + 'a'.repeat(64);
		const scope = { contextArtifactId: environment.contextArtifactId,
			workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
			candidateSnapshotRevision: environment.candidateSnapshotRevision, ordinalMapChecksum: environment.ordinalMapChecksum,
			packetKeysByOrdinal: new Map([[1, 'packet-1']]),
			actorGrant: { status: 'AUTHORIZED' as const, actorId: 'actor', workspaceId: 'workspace',
				workspaceRevision: request.workspaceRevision, repositoryIds: ['repo'], allowedSourceRefs: ['file'], authorityRef: 'grant' },
			sourceRevisionByRef: { file: hash }, sourceRefByPacketKey: { 'packet-1': 'file' } };
		for (const source of [{ source_ref: 'other', source_revision: hash },
			{ source_ref: 'file', source_revision: 'sha256:' + 'b'.repeat(64) }]) {
			const adapter = createAdapter({ resolveScope: async () => scope,
				search: async () => ({ ...response, packets: [{ ...response.packets[0], ...source } as never] }) });
			await expect(adapter.search({ ...request, environment })).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
		}
		const adapter = createAdapter({ resolveScope: async () => scope, search: async () => {
			scope.sourceRefByPacketKey['packet-1'] = 'other';
			return { ...response, packets: [{ ...response.packets[0], source_ref: 'file', source_revision: hash } as never] };
		} });
		await expect(adapter.search({ ...request, environment })).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
	});
	it('passes the smallest candidate limit to SearchRuntime and rejects oversized results', async () => {
		let topK: number | undefined;
		const adapter = createAdapter({ resolveScope: async () => ({ contextArtifactId: environment.contextArtifactId,
			workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
			candidateSnapshotRevision: environment.candidateSnapshotRevision, ordinalMapChecksum: environment.ordinalMapChecksum,
			packetKeysByOrdinal: new Map([[1, 'packet-1'], [2, 'packet-2']]) }),
			search: async input => { topK = input.topK; return { ...response,
				packets: [...response.packets, { packet_key: 'packet-2', workspace_revision: request.workspaceRevision } as never] }; } });
		await expect(adapter.search({ ...request, environment: { ...environment, candidateOrdinals: [1, 2], maxCandidateExpansion: 1 } }))
			.rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
		expect(topK).toBe(1);
	});
	it('aborts the retrieval owner on deadline and prevents a final authority read', async () => {
		let reads = 0;
		let aborted = false;
		const adapter = createAdapter({
			resolveScope: async () => {
				reads++;
				return { contextArtifactId: environment.contextArtifactId,
					workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
					candidateSnapshotRevision: environment.candidateSnapshotRevision,
					ordinalMapChecksum: environment.ordinalMapChecksum, packetKeysByOrdinal: new Map([[1, 'packet-1']]) };
			},
			search: async (_request, signal) => new Promise((_, reject) => {
				signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
			})
		});
		await expect(adapter.search({ ...request, environment: { ...environment, maxWallClockMs: 20 } }))
			.rejects.toThrow('RLM_DEADLINE_EXCEEDED');
		expect(aborted).toBe(true);
		expect(reads).toBe(1);
	});

	it('freezes caller ordinals before awaiting scope resolution', async () => {
		const input = structuredClone({ ...request, environment });
		const adapter = createAdapter({
			resolveScope: async () => {
				input.environment.candidateOrdinals.push(2);
				return { contextArtifactId: environment.contextArtifactId,
					workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
					candidateSnapshotRevision: environment.candidateSnapshotRevision,
					ordinalMapChecksum: environment.ordinalMapChecksum,
					packetKeysByOrdinal: new Map([[1, 'packet-1'], [2, 'packet-2']]) };
			},
			search: async () => ({ ...response, packets: [{ packet_key: 'packet-2', workspace_revision: 'workspace-r1' } as never], topPacketKeys: ['packet-2'] }),
		});
		await expect(adapter.search(input)).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
	});

	it('detects revocation when the scope owner reuses its mutable map', async () => {
		const scope = { contextArtifactId: environment.contextArtifactId,
			workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
			candidateSnapshotRevision: environment.candidateSnapshotRevision,
			ordinalMapChecksum: environment.ordinalMapChecksum, packetKeysByOrdinal: new Map([[1, 'packet-1']]) };
		const adapter = createAdapter({ resolveScope: async () => scope,
			search: async () => { scope.packetKeysByOrdinal.delete(1); return response; } });
		await expect(adapter.search({ ...request, environment })).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
	});

	it('never reads or writes raw responses through the legacy cache', async () => {
		let cacheCalls = 0;
		let searches = 0;
		const adapter = createRlmSearchAdapter({
			cache: {
				get: async () => { cacheCalls++; return JSON.stringify({ response, trace: { workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision, steps: [] } }); },
				set: async () => { cacheCalls++; },
			},
			search: async () => { searches++; return response; },
		});
		const result = await adapter.search(request);
		await adapter.search(request);
		expect(cacheCalls).toBe(0);
		expect(searches).toBe(2);
		expect(result.trace.steps[0]?.cacheStatus).toBe('BYPASS');
	});
	it('delegates search and records a bounded trace', async () => {
		const adapter = createRlmSearchAdapter({ search: async () => response });
		const result = await adapter.search(request);
		expect(result.response.topPacketKeys).toEqual(['packet-1']);
		expect(result.trace.steps[0]?.kind).toBe('SEARCH');
		expect(result.trace.steps[0]?.selectedCanonicalIds).toEqual(['packet-1']);
		expect(result.trace.status).toBe('COMPLETED');
	});

	it('fails open when cache operations fail', async () => {
		const adapter = createRlmSearchAdapter({
			cache: {
				get: async () => { throw new Error('Valkey unavailable'); },
				set: async () => { throw new Error('Valkey unavailable'); },
			},
			search: async () => response,
		});
		await expect(adapter.search(request)).resolves.toMatchObject({ response });
	});

	it('bypasses the legacy raw-response cache across revisions', async () => {
		const keys: string[] = [];
		const adapter = createRlmSearchAdapter({
			cache: {
				get: async (key) => { keys.push(key); return null; },
				set: async () => undefined,
			},
			search: async () => response,
		});
		await adapter.search(request);
		await expect(adapter.search({ ...request, workspaceRevision: 'workspace-r2' })).rejects.toThrow('RLM_ENVIRONMENT_INVALID');
		expect(keys).toEqual([]);
	});

	it('bypasses the legacy raw-response cache across candidate-map revisions', async () => {
		const keys: string[] = [];
		const adapter = createRlmSearchAdapter({
			cache: {
				get: async (key) => { keys.push(key); return null; },
				set: async () => undefined,
			},
			search: async () => response,
		});
		const environment = {
			schema: 'atlas.rlm-environment.v1' as const,
			contextArtifactId: 'context-r1',
			candidateSnapshotRevision: 'candidates-r1',
			ordinalMapChecksum: 'ordinal-r1',
			candidateOrdinals: [1],
			permittedOperations: ['FILTER' as const],
			maxDepth: 1,
			maxSubcalls: 1,
			maxTokens: 100,
			maxWallClockMs: 1000,
			maxFetchedBytes: 1024,
			maxCandidateExpansion: 10,
		};
		await adapter.search({ ...request, environment });
		await expect(adapter.search({ ...request, environment: { ...environment, candidateSnapshotRevision: 'candidates-r2' } })).rejects.toThrow('RLM_ENVIRONMENT_INVALID');
		expect(keys).toEqual([]);
	});

	it('bypasses the legacy raw-response cache across taxonomy revisions', async () => {
		const keys: string[] = [];
		const adapter = createRlmSearchAdapter({
			cache: {
				get: async (key) => { keys.push(key); return null; },
				set: async () => undefined,
			},
			search: async () => response,
		});
		await expect(adapter.search({ ...request, taxonomyRevision: 'taxonomy-r1', ontologyRevision: 'ontology-r1' })).rejects.toThrow('RLM_ENVIRONMENT_INVALID');
		await expect(adapter.search({ ...request, taxonomyRevision: 'taxonomy-r2', ontologyRevision: 'ontology-r1' })).rejects.toThrow('RLM_ENVIRONMENT_INVALID');
		expect(keys).toEqual([]);
	});

	it('rejects missing trusted scope and substituted candidates', async () => {
		await expect(createAdapter({ search: async () => response }).search({ ...request, environment }))
			.rejects.toThrow('RLM_ENVIRONMENT_INVALID');
		const adapter = createRlmSearchAdapter({ search: async () => ({
			...response, packets: [{ packet_key: 'foreign', workspace_revision: 'workspace-r1' } as never],
			topPacketKeys: ['foreign'],
		}) });
		await expect(adapter.search(request)).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
	});

	it('rejects a scope revoked during retrieval', async () => {
		let reads = 0;
		const adapter = createAdapter({
			search: async () => response,
			resolveScope: async () => ++reads === 1 ? {
				contextArtifactId: environment.contextArtifactId,
				workspaceRevision: request.workspaceRevision, policyRevision: request.policyRevision,
				candidateSnapshotRevision: environment.candidateSnapshotRevision,
				ordinalMapChecksum: environment.ordinalMapChecksum, packetKeysByOrdinal: new Map([[1, 'packet-1']]),
			} : null,
		});
		await expect(adapter.search({ ...request, environment })).rejects.toThrow('RLM_CANDIDATE_SCOPE_MISMATCH');
	});
});
