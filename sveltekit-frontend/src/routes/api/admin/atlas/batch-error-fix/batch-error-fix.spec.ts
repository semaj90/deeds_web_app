import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST, selectTaskAceExcerptsWithinTokenBudgetV1 } from './+server.js';
import { pool } from '$lib/server/db/client.js';
import { runTaskToAceVerticalSliceV1 } from '$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js';
import { findRepoRoot } from '$lib/server/atlas/admission/workspace-admission-panel-v1.js';
import { createSearchRuntimeAgenticAdapterV1 } from '$lib/server/atlas/retrieval/search-runtime-agentic-adapter-v1.js';
import { createLiveSourceFetchPortV1 } from '$lib/server/atlas/execution/live-source-fetch-port-v1.js';
import { sourceRevisionOfBytes, spanChecksumOf } from '$lib/server/atlas/execution/topk-evidence-fetch-v1.js';

vi.mock('$lib/server/db/client.js', () => ({ pool: { query: vi.fn() } }));
vi.mock('$lib/server/atlas/execution/live-source-fetch-port-v1.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('$lib/server/atlas/execution/live-source-fetch-port-v1.js')>();
	return { ...original, createLiveSourceFetchPortV1: vi.fn(original.createLiveSourceFetchPortV1) };
});
vi.mock('$lib/server/atlas/openspec-board/task-to-ace-vertical-slice-v1.js', () => ({
	runTaskToAceVerticalSliceV1: vi.fn()
}));
vi.mock('$lib/server/atlas/admission/workspace-admission-panel-v1.js', () => ({
	findRepoRoot: vi.fn(async () => 'C:/fixture-repository')
}));
vi.mock('$lib/server/atlas/retrieval/search-runtime-agentic-adapter-v1.js', () => ({
	createSearchRuntimeAgenticAdapterV1: vi.fn()
}));
vi.mock('$lib/server/representations/representation-registry-service.js', () => ({
	discoverRegisteredEg2MrlTupleV1: vi.fn(async () => ({
		collectionName: 'atlas_codebase_eg2_mrl_v1',
		representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
		representationRevision: 17,
		embeddingModelId: 'google/embeddinggemma-2',
		embeddingModelRevision: 'eg2-trt-test-v1',
		projectionRevision: `sha256:${'a'.repeat(64)}`,
	})),
}));

function makeRequest(body: unknown): Request {
	return new Request('http://localhost/api/admin/atlas/batch-error-fix', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

let searchRuntimeFusedCandidatesMock: ReturnType<typeof vi.fn>;

describe('Task-to-ACE prompt budget handoff', () => {
	it('caps system prompt and selected evidence to the admitted manifest budget', () => {
		const evidence = [
			{ canonicalChunkId: 'chunk:1', sourceRef: 'src/a.ts', sourceRevision: 'sha256:a', contentHash: 'sha256:b', byteSpan: [0, 10] as [number, number], text: 'first verified excerpt' },
			{ canonicalChunkId: 'chunk:2', sourceRef: 'src/b.ts', sourceRevision: 'sha256:c', contentHash: 'sha256:d', byteSpan: [10, 20] as [number, number], text: 'second verified excerpt' },
		];
		const countTokens = (text: string) => text.length;
		const systemPrompt = 'system';
		const basePrompt = 'task and query';
		const oneExcerptPrompt = `${systemPrompt}\n${basePrompt}\n\nAdmitted ACE evidence:\n${JSON.stringify(evidence[0])}`;
		const result = selectTaskAceExcerptsWithinTokenBudgetV1({
			systemPrompt,
			basePrompt,
			evidence,
			tokenBudget: oneExcerptPrompt.length + 1,
			countTokens,
		});

		expect(result.chosen.map(({ canonicalChunkId }) => canonicalChunkId)).toEqual(['chunk:1']);
		expect(result.estimatedPromptTokens).toBeLessThanOrEqual(oneExcerptPrompt.length + 1);
		expect(result.userPrompt).toContain('first verified excerpt');
		expect(result.userPrompt).not.toContain('second verified excerpt');
	});

	it('rejects invalid manifest budgets', () => {
		expect(() => selectTaskAceExcerptsWithinTokenBudgetV1({
			systemPrompt: 'system', basePrompt: 'query', evidence: [], tokenBudget: 0, countTokens: (text) => text.length,
		})).toThrow('TASK_ACE_TOKEN_BUDGET_INVALID');
	});
});

describe('POST /api/admin/atlas/batch-error-fix', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(findRepoRoot).mockResolvedValue('C:/fixture-repository');
		searchRuntimeFusedCandidatesMock = vi.fn(async () => ({
			hits: [{ id: 'chunk:example', sourceRef: 'src/example.ts', sourceRevision: `sha256:${'d'.repeat(64)}`, startByte: 0, endByte: 20, score: 0.7, rank: 1, lanes: ['eg2'] }],
			qualifiedLanes: ['eg2'],
			degradedLanes: ['bm25', 'bm42', 'ast_vec', 'graph_snapshot'],
		}));
		vi.mocked(createSearchRuntimeAgenticAdapterV1).mockReturnValue({
			searchRuntimeFusedCandidates: searchRuntimeFusedCandidatesMock,
		} as never);
	});

	it('rejects unauthenticated callers with 401', async () => {
		await expect(
			POST({
				locals: {},
				request: makeRequest({ taskKey: 'task:missing' })
			} as never)
		).rejects.toMatchObject({ status: 401 });
	});

	it('rejects non-admin callers with 403', async () => {
		await expect(
			POST({
				locals: { user: { id: 'user-1', role: 'user' } },
				request: makeRequest({ taskKey: 'task:missing' })
			} as never)
		).rejects.toMatchObject({ status: 403 });
	});

	it('rejects invalid JSON and invalid Zod payloads with 400', async () => {
		const badJson = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest('{not-json')
		} as never);
		expect(badJson.status).toBe(400);

		const badPayload = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({ taskKey: '' })
		} as never);
		expect(badPayload.status).toBe(400);
	});

	it('preserves the existing graph/task blocker without fabricating candidate rows', async () => {
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT',
			blocker: 'NO_VALIDATED_GRAPH_SNAPSHOT_MATCHES_THE_PROVEN_CHUNK_WORKSPACE_REVISION',
			provenChunks: [],
			contextManifest: null,
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'parent-atlas-retrieval-fusion-reachability:known-task',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);

		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.schema).toBe('atlas.admin-batch-error-fix-response.v1');
		expect(body.status).toBe('BLOCKED_VERTICAL_SLICE');
		expect(body.blocker).toBe('BLOCKED_NO_CURRENT_GRAPH_SNAPSHOT');
		expect(body.flow).toBeNull();
		expect(body.completionAllowed).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.writesPerformed).toBe(false);
	});

	it('blocks before candidate resolution when workspace grant scope is missing', async () => {
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			provenChunks: [{ sourceRef: 'src/example.ts' }],
			contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({ taskKey: 'task:known' })
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_WORKSPACE_GRANT_SCOPE_UNRESOLVED');
		expect(body.blocker).toBe('WORKSPACE_ID_AND_REPOSITORY_ID_REQUIRED_BEFORE_SOURCE_READ');
		expect(body.flow).toBeNull();
		expect(body.completionAllowed).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.writesPerformed).toBe(false);
		expect(runTaskToAceVerticalSliceV1).not.toHaveBeenCalled();
	});

	it('does not proceed to source bytes when the task-scoped grant lookup returns no grant', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockImplementation(async (input) => {
			const authorized = await input.authorizeSourceRead?.({
				taskId: 'task:ml-cpu-01',
				sourceRef: 'src/example.ts',
				sourceRevision: workspaceRev,
				workspaceRevision: workspaceRev
			});
			return {
				schema: 'atlas.task-to-ace-vertical-slice.v1',
				status: authorized ? 'ADMITTED_AND_REPLAYED' : 'BLOCKED_SOURCE_READ_AUTHORIZATION',
				blocker: authorized ? undefined : 'NO_ACTIVE_TASK_SCOPED_SOURCE_READ_GRANT',
				provenChunks: [],
				contextManifest: null,
				canonicalAuthority: false,
				writesPerformed: false
			} as never;
		});
		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_AUTHORIZATION');
		expect(body.blocker).toBe('NO_ACTIVE_TASK_SCOPED_SOURCE_READ_GRANT');
		expect(pool.query).toHaveBeenCalledTimes(1);
	});

	it('blocks with BLOCKED_AUTHORIZATION when no active ATLAS_TASK_EVIDENCE_READ grant exists for the task sources', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			taskIdentity: { stableKey: 'task:ml-cpu-01' },
			provenChunks: [{ sourceRef: 'src/example.ts', workspaceRevision: workspaceRev }],
			contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
			canonicalAuthority: false,
			writesPerformed: false
		} as never);
		vi.mocked(pool.query).mockResolvedValue({ rows: [] } as never);

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_AUTHORIZATION');
		expect(body.blocker).toBe('NO_ACTIVE_ATLAS_TASK_EVIDENCE_READ_GRANT_FOR_TASK_SOURCES');
		expect(body.completionAllowed).toBe(false);
	});

	it('runs qualified EG2 SearchRuntime retrieval before returning the admitted ACE context', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		const bytes = Buffer.from('qualified text here!unqualified remainder');
		const sourceRevision = sourceRevisionOfBytes(bytes);
		const text = bytes.subarray(0, 20).toString('utf8');
		const spanChecksum = spanChecksumOf({ sourceRevision, byteStart: 0, byteEnd: 20, text });
		vi.mocked(createLiveSourceFetchPortV1).mockImplementation((options) => ({
			readBytes: () => bytes,
			lookupSpan: (candidate) => options?.spanResolver?.(candidate) ?? null,
		}));
		searchRuntimeFusedCandidatesMock.mockResolvedValueOnce({
			verifiedQueryVectorSha256: `sha256:${'b'.repeat(64)}`,
			hits: [
				{ id: 'chunk:example', sourceRef: 'src/example.ts', sourceRevision, startByte: 0, endByte: 20, text, spanChecksum, score: 0.7, rank: 1, lanes: ['eg2'] },
				{ id: 'chunk:lexical', sourceRef: 'src/example.ts', sourceRevision, startByte: 20, endByte: 40, text: 'tampered', spanChecksum, score: 0.6, rank: 2, lanes: ['postgres_fts'] },
			],
			qualifiedLanes: ['eg2', 'postgres_fts'], degradedLanes: ['bm42', 'ast_vec', 'graph_snapshot'],
		});
		vi.mocked(pool.query).mockResolvedValue({
			rows: [
				{
					actor_id: 'admin-1',
					actor_type: 'USER',
					tenant_id: null,
					workspace_id: '625743d2-092b-4fa8-abe0-9dc094920c80',
					workspace_revision: workspaceRev,
					repository_id: 'repo:root',
					permitted_source_refs: ['src/example.ts'],
					grant_revision: `sha256:${'c'.repeat(64)}`,
					status: 'GRANTED',
					issued_at: '2026-12-01T00:00:00.000Z',
					expires_at: null,
					revoked_at: null,
					task_id: 'task:ml-cpu-01',
					operation_scope: 'ATLAS_TASK_EVIDENCE_READ'
				}
			]
		} as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockImplementation(async (input) => {
			const authorized = await input.authorizeSourceRead?.({
				taskId: 'task:ml-cpu-01',
				sourceRef: 'src/example.ts',
				sourceRevision: workspaceRev,
				workspaceRevision: workspaceRev
			});
			expect(authorized).toBe(true);
			const preAce = await input.retrieveBeforeAce?.({
				expectedQueryVectorSha256: `sha256:${'b'.repeat(64)}`,
				taskId: 'task:ml-cpu-01',
				chunks: [{
					sourceRef: 'src/example.ts', packetKey: 'packet:example', canonicalChunkId: 'chunk:example',
					chunkRowId: 'row:example', sourceRevision,
					workspaceRevision: workspaceRev, representationRevision: `sha256:${'e'.repeat(64)}`,
					contentHash: `sha256:${'f'.repeat(64)}`, diskSha256Matched: true,
					sourceSpan: { unit: 'bytes', start: 0, end: 20 },
				}, {
					sourceRef: 'src/example.ts', packetKey: 'packet:lexical', canonicalChunkId: 'chunk:lexical',
					chunkRowId: 'row:lexical', sourceRevision,
					workspaceRevision: workspaceRev, representationRevision: `sha256:${'e'.repeat(64)}`,
					contentHash: `sha256:${'f'.repeat(64)}`, diskSha256Matched: true,
					sourceSpan: { unit: 'bytes', start: 20, end: 40 },
				}],
				ordinalMap: { candidates: [{
					candidateOrdinal: 0, canonicalId: 'chunk:example', packetKey: 'packet:example',
					sourceRef: 'src/example.ts', sourceRevision,
					graphRevision: `sha256:${'a'.repeat(64)}`,
				}, {
					candidateOrdinal: 1, canonicalId: 'chunk:lexical', packetKey: 'packet:lexical',
					sourceRef: 'src/example.ts', sourceRevision,
					graphRevision: `sha256:${'a'.repeat(64)}`,
				}] },
				workspaceRevision: workspaceRev,
				representationRevision: `sha256:${'e'.repeat(64)}`,
				modelArtifactSha256: `sha256:${'c'.repeat(64)}`,
				graphRevision: `sha256:${'a'.repeat(64)}`,
			});
			expect(preAce?.selectedCanonicalChunkIds).toEqual(['chunk:example', 'chunk:lexical']);
			expect(preAce?.featureLanesByCanonicalId).toEqual({ 'chunk:example': ['semantic'], 'chunk:lexical': ['lexical'] });
			return {
				schema: 'atlas.task-to-ace-vertical-slice.v1',
				status: 'ADMITTED_AND_REPLAYED',
				taskIdentity: { stableKey: 'task:ml-cpu-01' },
				provenChunks: [{
					sourceRef: 'src/example.ts', packetKey: 'packet:example', canonicalChunkId: 'chunk:example',
					chunkRowId: 'row:example', sourceRevision,
					workspaceRevision: workspaceRev, representationRevision: `sha256:${'e'.repeat(64)}`,
					contentHash: `sha256:${'f'.repeat(64)}`, diskSha256Matched: true,
					sourceSpan: { unit: 'bytes', start: 0, end: 20 },
				}],
				ordinalMap: { candidates: [{
					candidateOrdinal: 0, canonicalId: 'chunk:example', packetKey: 'packet:example',
					sourceRef: 'src/example.ts', sourceRevision,
					graphRevision: `sha256:${'a'.repeat(64)}`,
				}] },
				representationRevision: `sha256:${'e'.repeat(64)}`,
				graphRevision: `sha256:${'a'.repeat(64)}`,
				contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
				acpProposal: { taskId: 'task:ml-cpu-01', proposalOnly: true },
				canonicalAuthority: false,
				writesPerformed: false
			} as never;
		});

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('PROPOSAL_ONLY');
		expect(body.taskId).toBe('task:ml-cpu-01');
		expect(body.proposal).toEqual({ taskId: 'task:ml-cpu-01', proposalOnly: true });
		expect(body.contextManifest.v1.graphRevision).toBe(`sha256:${'a'.repeat(64)}`);
		expect(body.completionAllowed).toBe(false);
		expect(body.dispatchAuthorized).toBe(false);
		expect(body.canonicalAuthority).toBe(false);
		expect(body.retrieval.qualifiedLanes).toEqual(['eg2', 'postgres_fts']);
		expect(body.retrieval.degradedLanes).not.toContain('eg2');
		expect(body.reviewEvidence.citations).toEqual([expect.objectContaining({
			id: 'chunk:example', text, spanSha256: sourceRevisionOfBytes(bytes.subarray(0, 20)),
		})]);
		expect(createSearchRuntimeAgenticAdapterV1).toHaveBeenCalledOnce();
		expect(findRepoRoot).toHaveBeenCalledOnce();
		expect(runTaskToAceVerticalSliceV1).toHaveBeenCalledWith(expect.objectContaining({
			repoRoot: 'C:/fixture-repository', representationId: 'semantic_768_eg2_trt_rtx_v1'
		}));
		const adapterInput = vi.mocked(createSearchRuntimeAgenticAdapterV1).mock.calls[0]?.[0] as {
			taskScope: { actorId: string; workspaceId: string; repositoryId: string; workspaceRevision: string };
			searchRuntimeRepresentationRevision?: number;
			candidateRepresentationId?: string;
			sourceFetchPort: { lookupSpan: (candidate: { ordinal: number; canonicalId: string; packetKey: string; treeNodeId: null; symbolVersionId: null }) => unknown };
		};
		expect(adapterInput.taskScope).toEqual({
			actorId: 'admin-1', workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
			repositoryId: 'repo:root', workspaceRevision: workspaceRev,
		});
		expect(adapterInput.searchRuntimeRepresentationRevision).toBe(17);
		expect(adapterInput).toMatchObject({
			candidateRepresentationId: 'semantic_768_eg2_trt_rtx_v1',
			searchRuntimeRepresentationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
			embeddingModelId: 'google/embeddinggemma-2',
			embeddingModelRevision: 'eg2-trt-test-v1',
		});
		expect(adapterInput.sourceFetchPort.lookupSpan({
			ordinal: 0, canonicalId: 'chunk:example', packetKey: 'packet:example', treeNodeId: null, symbolVersionId: null,
		})).toEqual({ sourceRef: 'src/example.ts', unit: 'bytes', start: 0, end: 20 });
		expect(searchRuntimeFusedCandidatesMock).toHaveBeenCalledWith(expect.objectContaining({
			taskId: 'task:ml-cpu-01', workspaceRevision: workspaceRev, representationId: 'eg2_768', limit: 10,
			expectedQueryVectorSha256: `sha256:${'b'.repeat(64)}`,
			admittedSourceBindings: [{ sourceRef: 'src/example.ts', sourceRevision }],
		}));
		expect(pool.query).toHaveBeenCalledTimes(3); // Source-read, pre-search and final fresh grant checks.
	});

	it('keeps the numerical-artifact gate when an admitted vertical slice has no ACE proposal', async () => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(pool.query).mockResolvedValue({ rows: [{
			actor_id: 'admin-1', actor_type: 'USER', tenant_id: null,
			workspace_id: '625743d2-092b-4fa8-abe0-9dc094920c80',
			workspace_revision: workspaceRev, repository_id: 'repo:root',
			permitted_source_refs: ['src/example.ts'], grant_revision: `sha256:${'c'.repeat(64)}`,
			status: 'GRANTED', issued_at: '2026-12-01T00:00:00.000Z', expires_at: null,
			revoked_at: null, task_id: 'task:ml-cpu-01', operation_scope: 'ATLAS_TASK_EVIDENCE_READ'
		}] } as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			taskIdentity: { stableKey: 'task:ml-cpu-01' },
			provenChunks: [{ sourceRef: 'src/example.ts', workspaceRevision: workspaceRev }],
			contextManifest: null,
			acpProposal: null,
			canonicalAuthority: false,
			writesPerformed: false
		} as never);

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_NUMERICAL_ARTIFACT');
		expect(body.blocker).toBe('ADMITTED_ACE_CONTEXT_OR_ACP_PROPOSAL_MISSING');
		expect(body.completionAllowed).toBe(false);
	});

	it.each([
		['actor mismatch', { actor_id: 'admin-other' }],
		['workspace mismatch', { workspace_id: '00000000-0000-0000-0000-000000000001' }],
		['repository mismatch', { repository_id: 'repo:other' }],
		['workspace revision mismatch', { workspace_revision: `sha256:${'d'.repeat(64)}` }],
		['expired grant', { expires_at: '2020-01-01T00:00:00.000Z' }],
		['source is outside grant', { permitted_source_refs: ['src/other.ts'] }]
	] as const)('blocks the final proposal when the fresh grant has %s', async (_label, override) => {
		const workspaceRev = `sha256:${'b'.repeat(64)}`;
		vi.mocked(pool.query).mockResolvedValue({ rows: [{
			actor_id: 'admin-1', actor_type: 'USER', tenant_id: null,
			workspace_id: '625743d2-092b-4fa8-abe0-9dc094920c80',
			workspace_revision: workspaceRev, repository_id: 'repo:root',
			permitted_source_refs: ['src/example.ts'], grant_revision: `sha256:${'c'.repeat(64)}`,
			status: 'GRANTED', issued_at: '2026-12-01T00:00:00.000Z', expires_at: '2030-01-01T00:00:00.000Z',
			revoked_at: null, task_id: 'task:ml-cpu-01', operation_scope: 'ATLAS_TASK_EVIDENCE_READ',
			...override
		}] } as never);
		vi.mocked(runTaskToAceVerticalSliceV1).mockResolvedValue({
			schema: 'atlas.task-to-ace-vertical-slice.v1',
			status: 'ADMITTED_AND_REPLAYED',
			taskIdentity: { stableKey: 'task:ml-cpu-01' },
			provenChunks: [{ sourceRef: 'src/example.ts', workspaceRevision: workspaceRev }],
			contextManifest: { v1: { graphRevision: `sha256:${'a'.repeat(64)}` } },
			acpProposal: { taskId: 'task:ml-cpu-01', proposalOnly: true },
			canonicalAuthority: false,
			writesPerformed: false
		} as never);

		const response = await POST({
			locals: { user: { id: 'admin-1', role: 'admin' } },
			request: makeRequest({
				taskKey: 'task:ml-cpu-01',
				workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
				repositoryId: 'repo:root'
			})
		} as never);
		const body = await response.json();
		expect(body.status).toBe('BLOCKED_AUTHORIZATION');
		expect(body.completionAllowed).toBe(false);
		expect(body.dispatchAuthorized).toBe(false);
	});
});
