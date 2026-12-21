import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { ActorWorkspaceGrantV1Schema, type ActorWorkspaceGrantV1 } from '../authorization/actor-workspace-grant-v1.js';
import type { VerifiedContextWorkspaceScopeV1 } from '../execution/verified-context-service-v1.js';
import type { SourceFetchPortV1 } from '../execution/topk-evidence-fetch-v1.js';
import { resolveTopKEvidenceV1 } from '../execution/topk-evidence-fetch-v1.js';
import {
	assertCandidateOrdinalMapIntegrityV1,
	candidateOrdinalMapV1Schema,
	type CandidateOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';
import type { IsolatedRepresentationFamilyV1 } from '../tensors/codebase-semantic-mlp-context-v1.js';
import type { FeatureEnvelope } from '../../retrieval/feature-envelope.js';
import { createSearchRuntime, type SearchResult } from '../../retrieval/search-runtime.js';
import type { AgenticPatchRecommendationDepsV1 } from './agentic-patch-recommendation-pipeline-v1.js';
import { readGoOrdinalScopeV1, type GoOrdinalReadFenceV1 } from './go-ordinal-read-fence-v1.js';

const SHA256 = /^sha256:[a-f0-9]{64}$/;
const MAX_EVIDENCE_SPAN_BYTES = 16 * 1024;
const MAX_EVIDENCE_RESPONSE_BYTES = 64 * 1024;
const EG2_STORED_SEMANTIC_768_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

const bindingSchema = z.object({ sourceRef: z.string().min(1), sourceRevision: z.string().regex(SHA256) }).strict();

function normalizeLaneSignals(
	packet: FeatureEnvelope,
	expectedRepresentationRevision: number | null,
	expectedRepresentationId: string,
): Array<'bm25' | 'postgres_fts' | 'bm42' | 'eg2' | 'ast_vec'> {
	const lanes = new Set<'bm25' | 'postgres_fts' | 'bm42' | 'eg2' | 'ast_vec'>();
	const sources = packet.retrieval_sources ?? (packet.retrieval_source ? [packet.retrieval_source] : []);
	// Preserve candidate-level executor provenance through hydration. Legacy envelopes without
	// lane metadata remain conservatively classified as FTS when their lexical signal is present.
	if (sources.includes('postgres_bm25')) lanes.add('bm25');
	if (sources.includes('postgres_fts') || (sources.length === 0 && packet.lexical)) lanes.add('postgres_fts');
	if (expectedRepresentationRevision !== null && packet.dense && packet.representation_id === expectedRepresentationId
		&& packet.representation_revision === expectedRepresentationRevision
		&& packet.dense.embedding_native_dimension === 768
		&& (packet.dense.embedding_lane === undefined || packet.dense.embedding_lane === 'dense_768')) lanes.add('eg2');
	if (packet.ast) lanes.add('ast_vec');
	if (packet.retrieval_source === 'bm42' || packet.retrieval_source === 'sparse') lanes.add('bm42');
	return [...lanes];
}

function requestMatchesCandidateRepresentationV1(
	requestRepresentationId: IsolatedRepresentationFamilyV1,
	candidateRepresentationId: string,
): boolean {
	if (requestRepresentationId === 'semantic_768') return candidateRepresentationId === 'semantic_768';
	return requestRepresentationId === 'eg2_768'
		&& candidateRepresentationId === EG2_STORED_SEMANTIC_768_REPRESENTATION_ID;
}

/**
 * Builds the pipeline's SearchRuntime callback from the canonical SearchRuntime and existing
 * exact-source evidence resolver. The task-scope grant is re-read from the existing
 * PostgreSQL grant owner for every call; request JSON cannot supply or widen it.
 */
export function createSearchRuntimeAgenticAdapterV1(input: {
	taskScope: {
		actorId: string;
		workspaceId: string;
		repositoryId: string;
		workspaceRevision: string;
	};
	grantProvider: {
		getTaskScopedEvidenceReadGrant: (
			actorId: string,
			workspaceId: string,
			repositoryId: string,
			workspaceRevision: string,
			taskId: string,
		) => Promise<ActorWorkspaceGrantV1 | null>;
	};
	ordinalMap: CandidateOrdinalMapV1 | unknown;
	sourceFetchPort: SourceFetchPortV1;
	/** Expected semantic representation revision in the candidate map. */
	representationRevision: string;
	/** Verified model artifact fingerprint from the candidate readback. */
	candidateModelRevision?: string;
	/** Storage representation bound to each canonical candidate. */
	candidateRepresentationId?: string;
	/** SearchRuntime's numeric representation revision, supplied by its pinned owner. */
	/** Omit until the SearchRuntime numeric revision is independently pinned; dense hits then stay degraded. */
	searchRuntimeRepresentationRevision?: number;
	/** Exact query representation registered for Go Retrieval, separate from storage representation identity. */
	searchRuntimeRepresentationId?: string;
	embeddingModelId?: string;
	embeddingModelRevision?: string;
	/** Current admitted graph revision associated with the sealed candidate population. */
	graphRevision?: string | null;
	/** Independently read projection epoch and verified receipt scope, when available. */
	ordinalReadScope?: {
		state: GoOrdinalReadFenceV1['state'];
		readCurrent: GoOrdinalReadFenceV1['readCurrent'];
		receiptPacketKey: string;
		receiptPacketRevision: string;
	};
	searchRuntime?: Pick<ReturnType<typeof createSearchRuntime>, 'search'>;
}): Pick<AgenticPatchRecommendationDepsV1, 'searchRuntimeFusedCandidates'> {
	const taskScope = z.object({
		actorId: z.string().min(1),
		workspaceId: z.string().uuid(),
		repositoryId: z.string().min(1),
		workspaceRevision: z.string().regex(SHA256),
	}).strict().parse(input.taskScope);
	const ordinalMap = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
	assertCandidateOrdinalMapIntegrityV1(ordinalMap);
	if (ordinalMap.workspaceRevision !== taskScope.workspaceRevision) throw new Error('AGENTIC_SEARCH_SCOPE_MAP_REVISION_MISMATCH');
	if (!input.representationRevision.trim()) throw new Error('AGENTIC_SEARCH_REPRESENTATION_REVISION_MISSING');
	if (input.searchRuntimeRepresentationRevision !== undefined
		&& (!Number.isSafeInteger(input.searchRuntimeRepresentationRevision) || input.searchRuntimeRepresentationRevision <= 0)) {
		throw new Error('AGENTIC_SEARCH_RUNTIME_REPRESENTATION_REVISION_INVALID');
	}
	const candidateRepresentationId = input.candidateRepresentationId ?? 'semantic_768';
	if (!candidateRepresentationId.trim()) throw new Error('AGENTIC_CANDIDATE_REPRESENTATION_ID_MISSING');
	if (candidateRepresentationId === EG2_STORED_SEMANTIC_768_REPRESENTATION_ID
		&& !input.candidateModelRevision?.trim()) throw new Error('AGENTIC_CANDIDATE_MODEL_REVISION_MISSING');
	const candidateModelRevision = input.candidateModelRevision ?? input.representationRevision;
	const runtimeRepresentationId = input.searchRuntimeRepresentationId ?? candidateRepresentationId;
	if (!runtimeRepresentationId.trim()) throw new Error('AGENTIC_SEARCH_RUNTIME_REPRESENTATION_ID_MISSING');
	if (input.graphRevision != null && !SHA256.test(input.graphRevision)) throw new Error('AGENTIC_SEARCH_GRAPH_REVISION_INVALID');
	if (ordinalMap.candidates.some((candidate) => candidate.graphRevision !== (input.graphRevision ?? null))) {
		throw new Error('AGENTIC_SEARCH_GRAPH_POPULATION_REVISION_MISMATCH');
	}
	const runtime = input.searchRuntime ?? createSearchRuntime({ userId: taskScope.actorId, readOnly: true });

	return {
		async searchRuntimeFusedCandidates(request) {
			request.signal?.throwIfAborted();
			if (request.expectedQueryVectorSha256 !== undefined && !SHA256.test(request.expectedQueryVectorSha256)) {
				throw new Error('QUERY_VECTOR_DIGEST_INVALID');
			}
			if (!request.taskId.trim()) throw new Error('AGENTIC_SEARCH_TASK_ID_MISSING');
			if (request.workspaceRevision !== taskScope.workspaceRevision) throw new Error('AGENTIC_SEARCH_SCOPE_REVISION_MISMATCH');
			if (!requestMatchesCandidateRepresentationV1(request.representationId, candidateRepresentationId)) {
				throw new Error('AGENTIC_SEARCH_UNQUALIFIED_REPRESENTATION_ALIAS');
			}
			const bindings = request.admittedSourceBindings.map((binding) => bindingSchema.parse(binding));
			if (bindings.length === 0 || bindings.length > 100) throw new Error('AGENTIC_SEARCH_BINDING_COUNT_OUT_OF_RANGE');
			if (new Set(bindings.map((binding) => binding.sourceRef)).size !== bindings.length) {
				throw new Error('AGENTIC_SEARCH_DUPLICATE_SOURCE_BINDING');
			}
			const grantResult = await input.grantProvider.getTaskScopedEvidenceReadGrant(
				taskScope.actorId,
				taskScope.workspaceId,
				taskScope.repositoryId,
				taskScope.workspaceRevision,
				request.taskId,
			);
			request.signal?.throwIfAborted();
			if (!grantResult) throw new Error('AGENTIC_SEARCH_TASK_GRANT_MISSING');
			const grant = ActorWorkspaceGrantV1Schema.parse(grantResult);
			if (grant.status !== 'GRANTED' || grant.actorType !== 'USER' || grant.actorId !== taskScope.actorId
				|| grant.workspaceId !== taskScope.workspaceId || grant.repositoryId !== taskScope.repositoryId
				|| grant.workspaceRevision !== taskScope.workspaceRevision) {
				throw new Error('AGENTIC_SEARCH_TASK_GRANT_SCOPE_MISMATCH');
			}
			if (!grant.expiresAt || Date.parse(grant.expiresAt) <= Date.now()) throw new Error('AGENTIC_SEARCH_SCOPE_EXPIRED');
			const allowedSourceRefs = grant.permittedSourceRefs ?? [];
			if (allowedSourceRefs.length === 0 || new Set(allowedSourceRefs).size !== allowedSourceRefs.length) {
				throw new Error('AGENTIC_SEARCH_TASK_GRANT_SOURCES_INVALID');
			}
			const scope: VerifiedContextWorkspaceScopeV1 & { expiresAt: string } = {
				status: 'AUTHORIZED',
				actorId: taskScope.actorId,
				workspaceId: taskScope.workspaceId,
				workspaceRevision: taskScope.workspaceRevision,
				repositoryIds: [taskScope.repositoryId],
				allowedSourceRefs,
				repositorySourceBindings: allowedSourceRefs.map(sourceRef => ({ repositoryId: taskScope.repositoryId, sourceRef })),
				authorityRef: `postgresql:atlas_actor_workspace_source_grants_v1:${canonicalSha256V1({
					schema: 'atlas.task-scoped-search-authority.v1',
					actorId: grant.actorId,
					workspaceId: grant.workspaceId,
					repositoryId: grant.repositoryId,
					workspaceRevision: grant.workspaceRevision,
					grantRevision: grant.grantRevision,
					taskId: request.taskId,
					permittedSourceRefs: allowedSourceRefs,
				})}`,
				expiresAt: grant.expiresAt,
			};
			const allowed = new Set(scope.allowedSourceRefs);
			for (const binding of bindings) {
				if (!allowed.has(binding.sourceRef)) throw new Error('AGENTIC_SEARCH_SCOPE_SOURCE_NOT_GRANTED');
				const matches = ordinalMap.candidates.filter((candidate) => candidate.sourceRef === binding.sourceRef);
				if (matches.length === 0 || matches.some((candidate) => candidate.sourceRevision !== binding.sourceRevision)) {
					throw new Error('AGENTIC_SEARCH_SOURCE_MAP_BINDING_MISMATCH');
				}
			}

			const ordinalScope = input.ordinalReadScope;
			if (ordinalScope && (ordinalScope.state.ordinalMap.ordinalMapChecksum !== ordinalMap.ordinalMapChecksum
				|| ordinalScope.state.head.workspaceId !== taskScope.workspaceId
				|| ordinalScope.state.head.workspaceHeadRevision !== taskScope.workspaceRevision
				|| !ordinalScope.receiptPacketKey.trim() || !ordinalScope.receiptPacketRevision.trim())) {
				throw new Error('AGENTIC_SEARCH_ORDINAL_SCOPE_MISMATCH');
			}
			// A fresh task grant is required at every transport boundary. Restrict
			// the candidate IDs to the exact source bindings requested for this turn.
			const readAuthorizedCandidateIds = async (): Promise<readonly string[]> => {
				const raw = await input.grantProvider.getTaskScopedEvidenceReadGrant(
					taskScope.actorId, taskScope.workspaceId, taskScope.repositoryId, taskScope.workspaceRevision, request.taskId,
				);
				const parsed = ActorWorkspaceGrantV1Schema.safeParse(raw);
				if (!parsed.success) return [];
				const fresh = parsed.data;
				if (fresh.status !== 'GRANTED' || fresh.actorId !== taskScope.actorId || fresh.actorType !== 'USER'
					|| fresh.workspaceId !== taskScope.workspaceId || fresh.repositoryId !== taskScope.repositoryId
					|| fresh.workspaceRevision !== taskScope.workspaceRevision || fresh.grantRevision !== grant.grantRevision
					|| !fresh.expiresAt || Date.parse(fresh.expiresAt) <= Date.now()) return [];
				const permitted = new Set(fresh.permittedSourceRefs ?? []);
				const requested = new Map(bindings.map(b => [b.sourceRef, b.sourceRevision]));
				return ordinalMap.candidates.filter(c => c.sourceRef && permitted.has(c.sourceRef)
					&& requested.get(c.sourceRef) === c.sourceRevision && c.workspaceRevision === taskScope.workspaceRevision)
					.map(c => c.canonicalId);
			};
			const readOrdinalScope = () => ordinalScope
				? readGoOrdinalScopeV1({
					state: ordinalScope.state, readCurrent: ordinalScope.readCurrent, readAuthorizedCandidateIds,
				}, taskScope.workspaceId, taskScope.workspaceRevision)
				: Promise.resolve(null);
			const initialOrdinalScope = await readOrdinalScope();
			request.signal?.throwIfAborted();

			const result: SearchResult = await runtime.search({
				text: request.query,
				userId: scope.actorId,
				workspaceId: scope.workspaceId,
				workspaceRevision: scope.workspaceRevision,
				representationId: runtimeRepresentationId,
				...(input.searchRuntimeRepresentationRevision === undefined
					? {} : { representationRevision: input.searchRuntimeRepresentationRevision }),
				topK: request.limit,
				filters: { includeGenerated: false, includeLegacy: false, sourceRefs: bindings.map((binding) => binding.sourceRef) },
			}, {
				runId: randomUUID(),
				taskId: request.taskId,
				...(input.embeddingModelId ? { embeddingModelId: input.embeddingModelId } : {}),
				...(input.embeddingModelRevision ? { embeddingModelRevision: input.embeddingModelRevision } : {}),
				sourceRevisionByRef: Object.fromEntries(bindings.map((binding) => [binding.sourceRef, binding.sourceRevision])),
				actorGrant: scope,
				requireActorGrant: true,
				signal: request.signal,
				expectedQueryVectorSha256: request.expectedQueryVectorSha256,
				...(ordinalScope ? { goOrdinalReadScope: {
					fence: { state: ordinalScope.state, readCurrent: ordinalScope.readCurrent, readAuthorizedCandidateIds },
					receiptPacketKey: ordinalScope.receiptPacketKey, receiptPacketRevision: ordinalScope.receiptPacketRevision,
				} } : {}),
			});
			request.signal?.throwIfAborted();
			if (request.expectedQueryVectorSha256) {
				const receipts = result.proof?.laneReceipts?.filter(receipt => receipt.lane === 'go-retrieval') ?? [];
				const receipt = receipts[0];
				if (receipts.length !== 1 || !receipt || !['ok', 'empty'].includes(receipt.status)
					|| !['SUCCESS', 'ZERO_HITS'].includes(receipt.executionStatus ?? '')
					|| receipt.verifiedQueryVectorSha256 !== request.expectedQueryVectorSha256) {
					throw new Error('AGENTIC_SEARCH_QUERY_VECTOR_RECEIPT_MISMATCH');
				}
			}
			if (result.provenance.hypergraphGraphRevision
				&& result.provenance.hypergraphGraphRevision !== (input.graphRevision ?? null)) {
				throw new Error('AGENTIC_SEARCH_HYPERGRAPH_REVISION_MISMATCH');
			}
			if (result.provenance.graphCandidateEvidence?.some((evidence) =>
				!input.graphRevision || evidence.workspaceRevision !== scope.workspaceRevision || evidence.graphRevision !== input.graphRevision)) {
				throw new Error('AGENTIC_SEARCH_GRAPH_EVIDENCE_REVISION_MISMATCH');
			}

			const bindingByRef = new Map(bindings.map((binding) => [binding.sourceRef, binding]));
			const selected: Array<{ rank: number; ordinal: number; canonicalId: string; score: number }> = [];
			const provisional: Array<{ packet: FeatureEnvelope; candidate: CandidateOrdinalMapV1['candidates'][number]; rank: number; score: number; lanes: Array<'postgres_fts' | 'bm25' | 'bm42' | 'eg2' | 'ast_vec'> }> = [];
			const seen = new Set<string>();
			for (const packet of result.packets) {
				const sourceRef = packet.source_ref?.trim();
				const sourceRevision = packet.source_revision ?? '';
				// Without a pinned numeric SearchRuntime revision, a dense score could have
				// affected the fused order even if we later omit its lane label.
				if (input.searchRuntimeRepresentationRevision === undefined && packet.dense) continue;
				if (!sourceRef || !SHA256.test(sourceRevision) || packet.workspace_revision !== scope.workspaceRevision) continue;
				if (bindingByRef.get(sourceRef)?.sourceRevision !== sourceRevision) continue;
				const packetKey = packet.packet_key ?? null;
				const matches = ordinalMap.candidates.filter((candidate) => candidate.packetKey === packetKey
					&& candidate.sourceRef === sourceRef && candidate.sourceRevision === sourceRevision
					&& candidate.workspaceRevision === scope.workspaceRevision && !candidate.degradedIdentity);
				if (matches.length !== 1) continue;
				const candidate = matches[0]!;
				// Apply the same live ordinal eligibility to lexical and structural
				// candidates before fetching source bytes.
				if (initialOrdinalScope && !initialOrdinalScope.byId.has(candidate.canonicalId)) continue;
				if (candidate.graphRevision !== (input.graphRevision ?? null)) continue;
				const id = candidate.canonicalId;
				if (seen.has(id)) throw new Error('AGENTIC_SEARCH_DUPLICATE_CANONICAL_CANDIDATE');
				const rank = packet.fusion_rank ?? packet.retrieved_rank;
				const score = packet.fusion_score ?? packet.rrf_score;
				const lanes = normalizeLaneSignals(packet, input.searchRuntimeRepresentationRevision ?? null, candidateRepresentationId);
				if (!rank || !Number.isFinite(score) || lanes.length === 0) continue;
				if (candidate.semanticRevision !== input.representationRevision) continue;
				const representation = candidate.representationBindings.find((item) => item.representationId === candidateRepresentationId);
				if (!representation?.available || representation.modelRevision !== candidateModelRevision || representation.dimensions !== 768) continue;
				seen.add(id);
				selected.push({ rank, ordinal: candidate.candidateOrdinal, canonicalId: candidate.canonicalId, score });
				provisional.push({ packet, candidate, rank, score, lanes });
			}
			provisional.sort((a, b) => a.rank - b.rank);
			const assertCurrentGrant = async () => {
				const finalGrant = ActorWorkspaceGrantV1Schema.safeParse(
					await input.grantProvider.getTaskScopedEvidenceReadGrant(
						taskScope.actorId, taskScope.workspaceId, taskScope.repositoryId, taskScope.workspaceRevision, request.taskId,
					),
				);
				if (!finalGrant.success || finalGrant.data.status !== 'GRANTED' || finalGrant.data.actorType !== 'USER'
					|| finalGrant.data.actorId !== taskScope.actorId || finalGrant.data.workspaceId !== taskScope.workspaceId
					|| finalGrant.data.repositoryId !== taskScope.repositoryId || finalGrant.data.workspaceRevision !== taskScope.workspaceRevision
					|| finalGrant.data.grantRevision !== grant.grantRevision || !finalGrant.data.expiresAt
					|| Date.parse(finalGrant.data.expiresAt) <= Date.now()
					|| bindings.some(binding => !finalGrant.data.permittedSourceRefs?.includes(binding.sourceRef))) {
					throw new Error('AGENTIC_SEARCH_TASK_GRANT_CHANGED');
				}
			};
			await assertCurrentGrant();
			request.signal?.throwIfAborted();
			const evidence = resolveTopKEvidenceV1({
				ordinalMap,
				selected: selected.sort((a, b) => a.rank - b.rank),
				port: input.sourceFetchPort,
				maxItems: request.limit,
			});
			// Source-byte hydration is an independent read. A grant can be revoked
			// while SearchRuntime or the source reader is working.
			await assertCurrentGrant();
			request.signal?.throwIfAborted();
			if (ordinalScope) {
				const current = (await readOrdinalScope())!;
				if (evidence.qualified.some(item => !current.byId.has(item.canonicalId))) {
					throw new Error('AGENTIC_SEARCH_ORDINAL_AUTHORIZATION_CHANGED');
				}
			}
			const qualifiedByOrdinal = new Map(evidence.qualified.map((item) => [item.ordinal, item]));
			let emittedEvidenceBytes = 0;
			const hits = provisional.flatMap((item) => {
				const verified = qualifiedByOrdinal.get(item.candidate.candidateOrdinal);
				if (!verified || verified.rank !== item.rank || verified.sourceRef !== item.candidate.sourceRef
					|| verified.sourceRevision !== item.candidate.sourceRevision) return [];
				const textBytes = Buffer.byteLength(verified.text, 'utf8');
				if (textBytes > MAX_EVIDENCE_SPAN_BYTES || emittedEvidenceBytes + textBytes > MAX_EVIDENCE_RESPONSE_BYTES) return [];
				emittedEvidenceBytes += textBytes;
				return [{
					id: item.candidate.canonicalId,
					candidateOrdinal: item.candidate.candidateOrdinal,
					candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
					ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
					sourceRef: verified.sourceRef,
					sourceRevision: verified.sourceRevision,
					startByte: verified.byteStart,
					endByte: verified.byteEnd,
					text: verified.text,
					spanChecksum: verified.spanChecksum,
					score: item.score,
					rank: item.rank,
					lanes: item.lanes,
				}];
			});
			const qualifiedLanes = [...new Set(hits.flatMap((hit) => hit.lanes))];
			return {
				hits,
				...(request.expectedQueryVectorSha256 ? { verifiedQueryVectorSha256: request.expectedQueryVectorSha256 } : {}),
				qualifiedLanes,
				degradedLanes: ['bm42', 'eg2', 'ast_vec', 'graph_snapshot'].filter((lane) => !qualifiedLanes.includes(lane as never)),
			};
		},
	};
}
