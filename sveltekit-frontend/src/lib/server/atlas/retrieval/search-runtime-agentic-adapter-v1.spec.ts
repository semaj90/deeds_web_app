import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { spanChecksumOf } from '../execution/topk-evidence-fetch-v1.js';
import { createSearchRuntimeAgenticAdapterV1 } from './search-runtime-agentic-adapter-v1.js';
import { createWorkspaceHeadV1 } from '../workspace/workspace-event-sourcing-v1.js';
import { startOrdinalEpochReplayV1 } from '../workspace/ordinal-epoch-replay-v1.js';

const workspaceRevision = `sha256:${'a'.repeat(64)}`;
const representationRevision = `sha256:${'b'.repeat(64)}`;
const candidateSnapshotRevision = `sha256:${'c'.repeat(64)}`;
const graphRevision = `sha256:${'e'.repeat(64)}`;
const sourceBytes = new TextEncoder().encode('export function originalEvidence() { return 7; }\n');
const sourceRevision = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;

function fixture(options: { graphRevision?: string | null; dense?: boolean; retrievalSource?: string; retrievalSources?: string[]; resultRepresentationId?: string; candidateRepresentationId?: string; candidateModelRevision?: string } = {}) {
	const pinnedGraphRevision = options.graphRevision === undefined ? graphRevision : options.graphRevision;
	const ordinalMap = materializeCandidateOrdinalMap({
		candidateSnapshotRevision,
		workspaceRevision,
		producerRevision: 'fixture-map:r1',
		candidates: [{
			canonicalId: 'symbol:originalEvidence',
			packetKey: 'packet:originalEvidence',
			sourceRef: 'src/original.ts',
			treeNodeId: 'tree:originalEvidence',
			symbolVersionId: 'symbol-version:originalEvidence',
			workspaceRevision,
			sourceRevision,
			graphRevision: pinnedGraphRevision,
			semanticRevision: representationRevision,
			degradedIdentity: false,
			evidenceRefs: ['ast:originalEvidence'],
			representationBindings: [{
				representationId: options.candidateRepresentationId ?? 'semantic_768',
				family: 'EMBEDDINGGEMMA_MRL',
				dimensions: 768,
				modelRevision: options.candidateModelRevision ?? representationRevision,
				projectionKind: 'NONE',
				sourceRepresentationId: null,
				projectionRevision: null,
				normalized: true,
				available: true,
				availabilityReason: null,
			}],
		}],
	});

	const searchMock = vi.fn(async () => ({
		packets: [{
			chunk_id: 'chunk:originalEvidence',
			packet_key: 'packet:originalEvidence',
			source_ref: 'src/original.ts',
			source_revision: sourceRevision,
			workspace_revision: workspaceRevision,
			...(options.retrievalSource ? { retrieval_source: options.retrievalSource } : {}),
			...(options.retrievalSources ? { retrieval_sources: options.retrievalSources } : options.retrievalSource ? { retrieval_sources: [options.retrievalSource] } : {}),
			representation_id: options.resultRepresentationId ?? 'semantic_768',
			representation_revision: options.dense ? 7 : 1,
			...(options.dense ? { dense: { embedding_native_dimension: 768, embedding_lane: 'dense_768', score: 0.99 } } : {}),
			lexical: { name: 'lexical', score: 0.9, matched_terms: ['originalEvidence'], query_coverage: 1, confidence: 1 },
			fusion_score: 0.02,
			fusion_rank: 1,
		} as never],
		metadata: { query: 'originalEvidence', candidatesRetrieved: 1, candidatesFused: 1, candidatesScored: 1, candidatesReranked: 1, candidatesPostProcessed: 1, durationMs: 1, stages: { retrieve: 1, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
		provenance: { retrievalSources: ['postgres_fts'], fusionMethod: 'rrf', rerankModel: 'fixture', rerankerUsed: false },
	}));
	const search = searchMock as unknown as Pick<ReturnType<typeof import('../../retrieval/search-runtime.js').createSearchRuntime>, 'search'>['search'];
	const taskScope = {
		actorId: 'actor:fixture',
		workspaceId: '625743d2-092b-4fa8-abe0-9dc094920c80',
		repositoryId: 'repo:fixture',
		workspaceRevision,
	};
	const grant = {
		schema: 'atlas.actor-workspace-grant.v1' as const,
		actorId: taskScope.actorId,
		actorType: 'USER' as const,
		workspaceId: taskScope.workspaceId,
		workspaceRevision,
		repositoryId: taskScope.repositoryId,
		permittedSourceRefs: ['src/original.ts'],
		grantRevision: 'grant-revision:fixture',
		status: 'GRANTED' as const,
		authoritativeOwner: 'postgresql:atlas_actor_workspace_source_grants_v1',
		issuedAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 60_000).toISOString(),
		canonicalAuthority: false as const,
		writesPerformed: false as const,
	};
	const grantProvider = { getTaskScopedEvidenceReadGrant: vi.fn(async () => grant) };
	const sourceFetchPort = {
		readBytes: (ref: string) => ref === 'src/original.ts' ? sourceBytes : null,
		lookupSpan: (candidate: { ordinal: number }) => candidate.ordinal === 0
			? { sourceRef: 'src/original.ts', unit: 'bytes' as const, start: 0, end: sourceBytes.length }
			: null,
	};
	return { ordinalMap, search, searchMock, taskScope, grant, grantProvider, sourceFetchPort };
}

describe('SearchRuntime agentic adapter v1', () => {
	it('binds an independently verified query vector digest to the runtime call', async () => {
		const f = fixture();
		const adapter = createSearchRuntimeAgenticAdapterV1({ taskScope: f.taskScope, grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap, sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision });
		const request = { taskId: 'task:fixture', query: 'originalEvidence', limit: 5, workspaceRevision,
			representationId: 'semantic_768' as const, admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] };
		const expectedQueryVectorSha256 = `sha256:${'d'.repeat(64)}`;
		const base = await f.search({ text: 'originalEvidence' });
		f.searchMock.mockClear();
		f.searchMock.mockResolvedValueOnce({ ...base, proof: { laneReceipts: [{ lane: 'go-retrieval',
			status: 'ok', executionStatus: 'SUCCESS', verifiedQueryVectorSha256: expectedQueryVectorSha256 }] } } as never);
		await adapter.searchRuntimeFusedCandidates({ ...request, expectedQueryVectorSha256 });
		expect((f.searchMock.mock.calls as unknown as [unknown, { expectedQueryVectorSha256: string }][])[0]?.[1].expectedQueryVectorSha256).toBe(expectedQueryVectorSha256);
		await expect(adapter.searchRuntimeFusedCandidates({ ...request, expectedQueryVectorSha256: 'invalid' })).rejects.toThrow('QUERY_VECTOR_DIGEST_INVALID');
		expect(f.searchMock).toHaveBeenCalledTimes(1);
	});
	it('refuses missing, substituted or duplicate query receipts from a runtime provider', async () => {
		const f = fixture();
		const base = await f.search({ text: 'originalEvidence' });
		const digest = `sha256:${'d'.repeat(64)}`;
		const receipt = { lane: 'go-retrieval', status: 'ok', executionStatus: 'SUCCESS', verifiedQueryVectorSha256: digest };
		const adapter = createSearchRuntimeAgenticAdapterV1({ taskScope: f.taskScope, grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap, sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision });
		const request = { taskId: 'task:fixture', query: 'originalEvidence', limit: 5, workspaceRevision,
			representationId: 'semantic_768' as const, admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
			expectedQueryVectorSha256: digest };
		for (const laneReceipts of [[], [{ ...receipt, verifiedQueryVectorSha256: `sha256:${'e'.repeat(64)}` }],
			[receipt, receipt], [{ ...receipt, executionStatus: 'FAILED' }]]) {
			f.searchMock.mockResolvedValueOnce({ ...base, proof: { laneReceipts } } as never);
			await expect(adapter.searchRuntimeFusedCandidates(request)).rejects.toThrow('AGENTIC_SEARCH_QUERY_VECTOR_RECEIPT_MISMATCH');
		}
	});
	it('forwards cancellation and refuses hydration if cancelled during search', async () => {
		const f = fixture();
		const controller = new AbortController();
		const search = vi.fn(async (...args: Parameters<typeof f.search>) => {
			expect(args[1]?.signal).toBe(controller.signal);
			controller.abort();
			return f.search(...args);
		});
		const readBytes = vi.fn(f.sourceFetchPort.readBytes);
		const adapter = createSearchRuntimeAgenticAdapterV1({ taskScope: f.taskScope, grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap, sourceFetchPort: { ...f.sourceFetchPort, readBytes }, representationRevision,
			searchRuntime: { search }, graphRevision });
		await expect(adapter.searchRuntimeFusedCandidates({ taskId: 'task:fixture', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768', signal: controller.signal,
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] })).rejects.toThrow();
		expect(readBytes).not.toHaveBeenCalled();
	});
  it('passes a task-scoped fence that observes later grant revocation', async () => {
    const f = fixture();
    const head = createWorkspaceHeadV1({ workspaceId: f.taskScope.workspaceId,
      baseSnapshotRevision: workspaceRevision, deltaRootChecksum: graphRevision });
    const revision = head.workspaceHeadRevision;
    const map = materializeCandidateOrdinalMap({
      workspaceRevision: revision, candidateSnapshotRevision, producerRevision: 'fixture-map:r1',
      candidates: f.ordinalMap.candidates.map(({ schema: _schema, candidateOrdinal: _ordinal,
        candidateSnapshotRevision: _snapshot, ...c }) => ({ ...c, workspaceRevision: revision })),
    });
    const epoch = { ordinalMapChecksum: map.ordinalMapChecksum, dagEpoch: 'dag:1', graphWatermark: 'graph:1' };
    const state = startOrdinalEpochReplayV1({ ordinalMap: map, head, ...epoch, eligibleOrdinals: [0] });
    f.grantProvider.getTaskScopedEvidenceReadGrant.mockResolvedValue({ ...f.grant, workspaceRevision: revision });
    const adapter = createSearchRuntimeAgenticAdapterV1({
      taskScope: { ...f.taskScope, workspaceRevision: revision }, grantProvider: f.grantProvider, ordinalMap: map,
      sourceFetchPort: f.sourceFetchPort, representationRevision, searchRuntime: { search: f.search }, graphRevision,
      ordinalReadScope: { state, readCurrent: async () => ({ ...epoch, workspaceId: head.workspaceId,
        workspaceHeadRevision: revision }), receiptPacketKey: 'packet:scope', receiptPacketRevision: 'revision:scope' },
    });
    await adapter.searchRuntimeFusedCandidates({ taskId: 'task:fixture', query: 'originalEvidence', limit: 5,
      workspaceRevision: revision, representationId: 'semantic_768',
      admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] });
    const context = (f.searchMock.mock.calls as unknown as [unknown, { goOrdinalReadScope: {
      fence: { readAuthorizedCandidateIds: () => Promise<readonly string[]> };
    } }][])[0]![1];
    const read = context.goOrdinalReadScope.fence.readAuthorizedCandidateIds;
    await expect(read()).resolves.toEqual(['symbol:originalEvidence']);
    f.grantProvider.getTaskScopedEvidenceReadGrant.mockResolvedValue({ ...f.grant, workspaceRevision: revision, status: 'DENIED' } as never);
    await expect(read()).resolves.toEqual([]);
  });
  it('refuses evidence when the task grant is revoked during search', async () => {
    const f = fixture();
    f.grantProvider.getTaskScopedEvidenceReadGrant
      .mockResolvedValueOnce(f.grant)
      .mockResolvedValueOnce({ ...f.grant, status: 'DENIED' } as never);
    const adapter = createSearchRuntimeAgenticAdapterV1({
      taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
      sourceFetchPort: f.sourceFetchPort, representationRevision, searchRuntime: { search: f.search }, graphRevision,
    });
    await expect(adapter.searchRuntimeFusedCandidates({ taskId: 'task:fixture', query: 'originalEvidence', limit: 5,
      workspaceRevision, representationId: 'semantic_768',
      admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] })).rejects.toThrow('AGENTIC_SEARCH_TASK_GRANT_CHANGED');
  });
	it('preserves PostgreSQL BM25 as the BM25 lane instead of relabeling its lexical signal as FTS', async () => {
		const f = fixture({ retrievalSource: 'postgres_bm25' });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision,
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(result.hits[0]?.lanes).toContain('bm25');
		expect(result.hits[0]?.lanes).not.toContain('postgres_fts');
		expect(result.qualifiedLanes).toEqual(['bm25']);
	});

	it('keeps FTS and BM25 as distinct contributors when both reach one candidate', async () => {
		const f = fixture({ retrievalSource: 'postgres_bm25', retrievalSources: ['postgres_bm25', 'postgres_fts'] });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision,
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(result.hits[0]?.lanes).toEqual(['bm25', 'postgres_fts']);
		expect(result.qualifiedLanes).toEqual(['bm25', 'postgres_fts']);
	});

	it('runs in explicitly degraded lexical mode without inventing graph or numeric representation revisions', async () => {
		const f = fixture({ graphRevision: null });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision: null,
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]).toMatchObject({
			id: 'symbol:originalEvidence',
			candidateOrdinal: 0,
			candidateSnapshotRevision,
			ordinalMapChecksum: f.ordinalMap.ordinalMapChecksum,
		});
		expect(result.qualifiedLanes).toEqual(['postgres_fts']);
		expect(result.degradedLanes).toContain('eg2');
		expect(result.degradedLanes).toContain('graph_snapshot');
		expect(f.search).toHaveBeenCalledWith(expect.objectContaining({ representationId: 'semantic_768' }), expect.anything());
		expect(f.searchMock.mock.calls[0]?.[0]).not.toHaveProperty('representationRevision');
	});

	it('refuses graph evidence when the task population has no admitted graph revision', async () => {
		const f = fixture({ graphRevision: null });
		f.searchMock.mockResolvedValueOnce({
			packets: [],
			metadata: { query: 'q', candidatesRetrieved: 0, candidatesFused: 0, candidatesScored: 0, candidatesReranked: 0, candidatesPostProcessed: 0, durationMs: 1, stages: { retrieve: 0, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
			provenance: { retrievalSources: [], fusionMethod: 'rrf', rerankModel: 'fixture', rerankerUsed: false, graphCandidateEvidence: [{ workspaceRevision, graphRevision }] },
		} as never);
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision: null,
		});
		await expect(adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_GRAPH_EVIDENCE_REVISION_MISMATCH');
	});

	it('drops dense hits when the runtime numeric representation revision is not pinned', async () => {
		const f = fixture({ graphRevision: null, dense: true });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			searchRuntime: { search: f.search }, graphRevision: null,
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence', limit: 5,
			workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(result.hits).toHaveLength(0);
		expect(result.qualifiedLanes).toEqual([]);
		expect(result.degradedLanes).toContain('eg2');
	});

	it('qualifies EG2 hits while keeping query recipe and stored representation identities separate', async () => {
		const queryRepresentationId = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
		const storedRepresentationId = 'semantic_768_eg2_trt_rtx_v1';
		const f = fixture({ dense: true, resultRepresentationId: storedRepresentationId, candidateRepresentationId: storedRepresentationId });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			candidateRepresentationId: storedRepresentationId,
			candidateModelRevision: representationRevision,
			searchRuntimeRepresentationRevision: 7,
			searchRuntimeRepresentationId: queryRepresentationId,
			embeddingModelId: 'google/embeddinggemma-2',
			embeddingModelRevision: 'eg2-trt-rtx-v1',
			graphRevision,
			searchRuntime: { search: f.search },
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'eg2_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});

		expect(result.qualifiedLanes).toContain('eg2');
		expect(result.hits[0]?.lanes).toContain('eg2');
		expect(result.hits[0]?.candidateOrdinal).toBe(0);
		expect(f.searchMock).toHaveBeenCalledWith(expect.objectContaining({ representationId: queryRepresentationId }), expect.anything());
	});

	it('maps the eg2_768 request family to its exact registered stored representation', async () => {
		const targetRep = 'semantic_768_eg2_trt_rtx_v1';
		const queryRep = 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1';
		const modelArtifactRevision = `sha256:${'d'.repeat(64)}`;
		const f = fixture({ dense: true, resultRepresentationId: targetRep, candidateRepresentationId: targetRep, candidateModelRevision: modelArtifactRevision });
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			candidateRepresentationId: targetRep,
			candidateModelRevision: modelArtifactRevision,
			searchRuntimeRepresentationRevision: 7,
			searchRuntimeRepresentationId: queryRep,
			embeddingModelId: 'google/embeddinggemma-2',
			embeddingModelRevision: 'eg2-trt-rtx-v1',
			graphRevision,
			searchRuntime: { search: f.search },
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'eg2_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(result.qualifiedLanes).toContain('eg2');
		expect(result.hits[0]?.lanes).toContain('eg2');
		expect(f.searchMock).toHaveBeenCalledWith(expect.objectContaining({ representationId: queryRep }), expect.anything());
		const wrongModel = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort, representationRevision,
			candidateRepresentationId: targetRep, candidateModelRevision: `sha256:${'f'.repeat(64)}`,
			searchRuntimeRepresentationRevision: 7, searchRuntimeRepresentationId: queryRep,
			embeddingModelId: 'google/embeddinggemma-2', embeddingModelRevision: 'eg2-trt-rtx-v1',
			graphRevision, searchRuntime: { search: f.search },
		});
		const rejectedModel = await wrongModel.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601', query: 'originalEvidence',
			limit: 5, workspaceRevision, representationId: 'eg2_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(rejectedModel.hits).toHaveLength(0);

		const mismatched = fixture({ dense: true, resultRepresentationId: targetRep });
		const mismatchedAdapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: mismatched.taskScope,
			grantProvider: mismatched.grantProvider,
			ordinalMap: mismatched.ordinalMap,
			sourceFetchPort: mismatched.sourceFetchPort,
			representationRevision,
			candidateRepresentationId: targetRep,
			candidateModelRevision: modelArtifactRevision,
			searchRuntimeRepresentationRevision: 7,
			searchRuntimeRepresentationId: queryRep,
			embeddingModelId: 'google/embeddinggemma-2',
			embeddingModelRevision: 'eg2-trt-rtx-v1',
			graphRevision,
			searchRuntime: { search: mismatched.search },
		});
		const mismatchedResult = await mismatchedAdapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'eg2_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});
		expect(mismatchedResult.qualifiedLanes).not.toContain('eg2');
		expect(mismatchedResult.hits).toHaveLength(0);

		await expect(adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'unregistered_alias_v1',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_UNQUALIFIED_REPRESENTATION_ALIAS');

		await expect(adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_UNQUALIFIED_REPRESENTATION_ALIAS');
	});

	it('preserves SearchRuntime fusion rank and only emits independently read-back authorized spans', async () => {
		const f = fixture();
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
			searchRuntime: { search: f.search },
		});
		const result = await adapter.searchRuntimeFusedCandidates({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			query: 'originalEvidence',
			limit: 5,
			workspaceRevision,
			representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		});

		expect(result.hits).toEqual([{
			id: 'symbol:originalEvidence',
			candidateOrdinal: 0,
			candidateSnapshotRevision,
			ordinalMapChecksum: f.ordinalMap.ordinalMapChecksum,
			sourceRef: 'src/original.ts',
			sourceRevision,
			startByte: 0,
			endByte: sourceBytes.length,
			text: new TextDecoder().decode(sourceBytes),
			spanChecksum: spanChecksumOf({
				sourceRevision,
				byteStart: 0,
				byteEnd: sourceBytes.length,
				text: new TextDecoder().decode(sourceBytes),
			}),
			score: 0.02,
			rank: 1,
			lanes: ['postgres_fts'],
		}]);
		expect(result.qualifiedLanes).toEqual(['postgres_fts']);
		expect(f.search).toHaveBeenCalledWith(expect.objectContaining({
			workspaceRevision,
			representationRevision: 7,
			filters: expect.objectContaining({ sourceRefs: ['src/original.ts'] }),
		}), expect.objectContaining({
			taskId: 'parent-atlas-retrieval-fusion-reachability:1601',
			requireActorGrant: true,
			actorGrant: expect.objectContaining({ expiresAt: f.grant.expiresAt, allowedSourceRefs: f.grant.permittedSourceRefs }),
		}));
		expect(f.grantProvider.getTaskScopedEvidenceReadGrant).toHaveBeenCalledWith(
			f.taskScope.actorId, f.taskScope.workspaceId, f.taskScope.repositoryId, workspaceRevision,
			'parent-atlas-retrieval-fusion-reachability:1601',
		);
	});

	it('rejects out-of-scope sources and expired grants before SearchRuntime is called', async () => {
		const f = fixture();
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
			searchRuntime: { search: f.search },
		});
		await expect(adapter.searchRuntimeFusedCandidates({
			taskId: 'task:1', query: 'x', limit: 2, workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/other.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_SCOPE_SOURCE_NOT_GRANTED');
		expect(f.search).not.toHaveBeenCalled();
		const expiredAdapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: { getTaskScopedEvidenceReadGrant: vi.fn(async () => ({ ...f.grant, expiresAt: new Date(Date.now() - 1000).toISOString() })) },
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
			searchRuntime: { search: f.search },
		});
		await expect(expiredAdapter.searchRuntimeFusedCandidates({
			taskId: 'task:1', query: 'x', limit: 2, workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_SCOPE_EXPIRED');
	});

	it('drops stale source and missing byte-span candidates instead of fabricating evidence', async () => {
		const f = fixture();
		f.search = vi.fn(async () => ({
			packets: [{
				chunk_id: 'chunk:originalEvidence', packet_key: 'packet:originalEvidence', source_ref: 'src/original.ts',
				source_revision: `sha256:${'d'.repeat(64)}`, workspace_revision: workspaceRevision,
				lexical: { name: 'lexical', score: 0.9, matched_terms: ['x'], query_coverage: 1, confidence: 1 }, fusion_score: 0.02, fusion_rank: 1,
			} as never],
			metadata: { query: 'x', candidatesRetrieved: 1, candidatesFused: 1, candidatesScored: 1, candidatesReranked: 1, candidatesPostProcessed: 1, durationMs: 1, stages: { retrieve: 1, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
			provenance: { retrievalSources: ['postgres_fts'], fusionMethod: 'rrf', rerankModel: 'fixture', rerankerUsed: false },
		})) as never;
		const adapter = createSearchRuntimeAgenticAdapterV1({ taskScope: f.taskScope, grantProvider: f.grantProvider, ordinalMap: f.ordinalMap, sourceFetchPort: f.sourceFetchPort, representationRevision, searchRuntimeRepresentationRevision: 7, graphRevision, searchRuntime: { search: f.search } });
		const result = await adapter.searchRuntimeFusedCandidates({ taskId: 'task:1', query: 'x', limit: 2, workspaceRevision, representationId: 'semantic_768', admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] });
		expect(result.hits).toEqual([]);
		const noSpanAdapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: { ...f.sourceFetchPort, lookupSpan: () => null },
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
			searchRuntime: { search: vi.fn(async () => ({
				packets: [{
					chunk_id: 'chunk:originalEvidence', packet_key: 'packet:originalEvidence', source_ref: 'src/original.ts',
					source_revision: sourceRevision, workspace_revision: workspaceRevision,
					lexical: { name: 'lexical', score: 0.9, matched_terms: ['x'], query_coverage: 1, confidence: 1 }, fusion_score: 0.02, fusion_rank: 1,
				} as never],
				metadata: { query: 'x', candidatesRetrieved: 1, candidatesFused: 1, candidatesScored: 1, candidatesReranked: 1, candidatesPostProcessed: 1, durationMs: 1, stages: { retrieve: 1, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
				provenance: { retrievalSources: ['postgres_fts'], fusionMethod: 'rrf', rerankModel: 'fixture', rerankerUsed: false },
			})) as never },
		});
		const noSpan = await noSpanAdapter.searchRuntimeFusedCandidates({ taskId: 'task:1', query: 'x', limit: 2, workspaceRevision, representationId: 'semantic_768', admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }] });
		expect(noSpan.hits).toEqual([]);
	});

	it('rejects a modified ordinal map and graph evidence from another revision', async () => {
		const f = fixture();
		const changedMap = {
			...f.ordinalMap,
			candidates: f.ordinalMap.candidates.map((candidate) => ({ ...candidate, sourceRef: 'src/other.ts' })),
		};
		expect(() => createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: changedMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
		})).toThrow();

		const staleGraphRuntime = vi.fn(async () => ({
			packets: [],
			metadata: { query: 'x', candidatesRetrieved: 0, candidatesFused: 0, candidatesScored: 0, candidatesReranked: 0, candidatesPostProcessed: 0, durationMs: 1, stages: { retrieve: 1, fuse: 0, score: 0, hydrate: 0, rerank: 0, postProcess: 0 } },
			provenance: {
				retrievalSources: [], fusionMethod: 'rrf' as const, rerankModel: 'fixture', rerankerUsed: false,
				graphCandidateEvidence: [{ packetKey: 'packet:a', sourceRef: 'src/a.ts', sourceRevision, workspaceRevision, graphRevision: `sha256:${'f'.repeat(64)}`, evidenceRefs: ['graph:stale'] }],
			},
		})) as never;
		const adapter = createSearchRuntimeAgenticAdapterV1({
			taskScope: f.taskScope,
			grantProvider: f.grantProvider,
			ordinalMap: f.ordinalMap,
			sourceFetchPort: f.sourceFetchPort,
			representationRevision,
			searchRuntimeRepresentationRevision: 7,
			graphRevision,
			searchRuntime: { search: staleGraphRuntime },
		});
		await expect(adapter.searchRuntimeFusedCandidates({
			taskId: 'task:graph', query: 'x', limit: 2, workspaceRevision, representationId: 'semantic_768',
			admittedSourceBindings: [{ sourceRef: 'src/original.ts', sourceRevision }],
		})).rejects.toThrow('AGENTIC_SEARCH_GRAPH_EVIDENCE_REVISION_MISMATCH');
	});
});
