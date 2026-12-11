import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { NumericalOrdinalAssignmentJoinV1 } from '../analysis/numerical-ordinal-assignment-adapter-v1.js';
import type { CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import type { AgenticPatchRecommendationDepsV1 } from '../retrieval/agentic-patch-recommendation-pipeline-v1.js';
import {
	BatchTaskRecommendationRecordV1Schema,
	runBatchTaskCompletionPlanE2EV1,
} from './batch-task-e2e-orchestrator-v1.js';

const WORKSPACE_REV = `sha256:${'a'.repeat(64)}`;
const SOURCE_REV = `sha256:${'b'.repeat(64)}`;
const MAP_CHECKSUM = `sha256:${'c'.repeat(64)}`;
const SNAP_REV = `sha256:${'d'.repeat(64)}`;
const ASSIGN_REV = `sha256:${'e'.repeat(64)}`;
const evidenceTextFor = (sourceRef: string) => `export function ok() { /* ${sourceRef} */ }`;
const hitFor = (id: string, sourceRef: string, score: number) => ({
	id,
	sourceRef,
	sourceRevision: SOURCE_REV,
	startByte: 0,
	endByte: Buffer.byteLength(evidenceTextFor(sourceRef), 'utf8'),
	score,
});

const countTokens = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

function makeDeps(): AgenticPatchRecommendationDepsV1 {
	return {
		lookupSymbol: vi.fn(async (symbol) => [
			{
				symbol_id: `sym:${symbol}`,
				symbol,
				language: 'typescript',
				kind: 'function',
				source_ref: 'src/lib/server/atlas/retrieval/search.ts',
				source_revision: SOURCE_REV,
				start_byte: 0,
				end_byte: 8,
				feature_label: 'retrieval',
				concept_ids: ['ATLAS:0001'],
				representation_id: 'eg2_768',
				vector_ref: 'vec:0',
				relationships: ['CALLS'],
			},
		]),
		searchLexicalAst: vi.fn(async () => [
			hitFor('ast-1', 'src/lib/server/atlas/retrieval/search.ts', 0.9),
		]),
		searchDenseBackend: vi.fn(async () => [
			hitFor('den-1', 'src/lib/server/atlas/retrieval/search.ts', 0.94),
		]),
		searchRuntimeFusedCandidates: vi.fn(async () => ({
			hits: [{
				...hitFor('fused-1', 'src/lib/server/atlas/retrieval/search.ts', 0.94),
				candidateOrdinal: 0,
				candidateSnapshotRevision: `sha256:${'c'.repeat(64)}`,
				ordinalMapChecksum: 'd'.repeat(64),
				rank: 1,
				lanes: ['eg2'] as const,
			}],
			qualifiedLanes: ['eg2'] as const,
			degradedLanes: ['bm25', 'bm42', 'ast_vec'],
		})),
		scoreHamming: vi.fn(async () => []),
		expandGraphBounded: vi.fn(async () => []),
		rescoreExactTopK: vi.fn(async () => []),
		readVerifiedSpan: vi.fn(async (sourceRef, startByte, _endByte, workspaceRevision, sourceRevision) => {
			const text = evidenceTextFor(sourceRef);
			return {
				sourceRef,
				text,
				workspaceRevision,
				sourceRevision,
				startByte,
				endByte: Buffer.byteLength(text, 'utf8'),
				spanSha256: `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`,
			};
		}),
		synthesizeRecommendation: vi.fn(async () => ({
			recommendation: 'Verified fix in search.ts',
			citedRefs: ['src/lib/server/atlas/retrieval/search.ts'],
		})),
	};
}

describe('batch-task-e2e-orchestrator-v1', () => {
	const ordinalMap = {
		schema: 'atlas.candidate-ordinal-map.v1',
		workspaceRevision: WORKSPACE_REV,
		candidateSnapshotRevision: SNAP_REV,
		ordinalMapChecksum: MAP_CHECKSUM,
		candidates: [
			{
				candidateOrdinal: 0,
				packetKey: 'pkt-0',
				sourceRef: 'src/lib/server/atlas/retrieval/search.ts',
				sourceRevision: SOURCE_REV,
			},
		],
		canonicalAuthority: false,
		writesPerformed: false,
	} as unknown as CandidateOrdinalMapV1;

	const assignmentJoin: NumericalOrdinalAssignmentJoinV1 = {
		schema: 'atlas.numerical-ordinal-assignment-join.v1',
		status: 'QUALIFIED_PROPOSAL',
		assignmentRevision: ASSIGN_REV,
		artifactSha256: `sha256:${'1'.repeat(64)}`,
		candidateSnapshotRevision: SNAP_REV,
		ordinalMapChecksum: MAP_CHECKSUM,
		workspaceRevision: WORKSPACE_REV,
		representationRevision: `sha256:${'2'.repeat(64)}`,
		inputMatrixChecksum: `sha256:${'3'.repeat(64)}`,
		assignments: [
			{ candidateOrdinal: 0, kmeansClusterId: 4, somRow: null, somColumn: null, somBmuId: null },
		],
		authority: 'PROPOSAL_ONLY',
		canonicalAuthority: false,
		promotionEligible: false,
	};

	it('binds proposal fields to task identity and ignores caller-supplied replay claims', async () => {
		const somAssignmentJoin: NumericalOrdinalAssignmentJoinV1 = {
			...assignmentJoin,
			assignments: [
				{ candidateOrdinal: 0, kmeansClusterId: null, somRow: 3, somColumn: 11, somBmuId: 71 },
			],
		};

		const res = await runBatchTaskCompletionPlanE2EV1({
			workspaceRevision: WORKSPACE_REV,
			representationId: 'eg2_768',
			assignmentJoin,
			somAssignmentJoin,
			pageRankBySourceRef: {
				'src/lib/server/atlas/retrieval/search.ts': 0.842,
			},
			ordinalMap,
			admittedSourceBindings: [{ sourceRef: 'src/lib/server/atlas/retrieval/search.ts', sourceRevision: SOURCE_REV }],
			okfCorpusKeywords: ['workspaceRevision', 'kmeans'],
			symbolQueries: ['runSearch'],
			deps: makeDeps(),
			countTokens,
			budgetBase: { deadlineMs: 5000, candidateLimit: 10, authorized: true },
			workboardTasks: [
				{
					taskKey: 'chg:10',
					change: 'chg',
					text: 'Fix retrieval lineage',
					lane: 'RETRIEVAL_ACE',
					priority: 1,
					declaredSourceRef: 'src/lib/server/atlas/retrieval/search.ts',
					sourceBinding: {
						path: 'openspec/changes/chg/tasks.md',
						line: 10,
						sourceSha256: SOURCE_REV,
						taskRevision: `sha256:${'f'.repeat(64)}`,
					},
				},
				{
					taskKey: 'chg:11',
					change: 'chg',
					text: 'Unverified task stays blocked',
					lane: 'RETRIEVAL_ACE',
					priority: 2,
					declaredSourceRef: null,
				},
			],
			replayVerdictByTaskKey: {
				'chg:10': {
					verificationStatus: 'VERIFIED_PASS',
					checkReceiptVerified: true,
					ownerAccepted: true,
				},
				'chg:11': {
					verificationStatus: 'UNVERIFIED',
					checkReceiptVerified: false,
				},
			},
		});

		expect(res.canonicalAuthority).toBe(false);
		expect(res.writesPerformed).toBe(false);
		expect(res.hiddenStatePersisted).toBe(false);
		expect(res.summary.totalTasks).toBe(2);
		expect(res.summary.completionAllowedCount).toBe(0);
		expect(res.summary.blockedCount).toBe(2);
		const t10 = res.tasks.find((t) => t.taskKey === 'chg:10')!;
		const t11 = res.tasks.find((t) => t.taskKey === 'chg:11')!;
		expect(t10.clusterKey).toBe('cluster-4');
		const groupedTask = res.cohortPlan.cohorts.find((cohort) => cohort.clusterKey === 'cluster-4')?.partition.workerA[0];
		expect(groupedTask).toEqual({ taskId: 'chg:10', canonicalTaskKey: 'chg:10', changeId: 'chg' });
		expect(t10.somCoordinate).toEqual({ row: 3, column: 11, bmuId: 71 });
		expect(t10.pageRankPrior).toBe(0.842);
		expect(t10.lifecycleState).toBe('DESCRIPTOR_VALIDATED');
		expect(t10.completionAllowed).toBe(false);
		expect(t10.qloraReviewHandoff).toBeNull();
		expect(t10.recommendationRecord.authority).toBe('PROPOSAL_ONLY');
		expect(t10.recommendationRecord.promptFields.task_id).toBe('chg:10');
		expect(t10.recommendationRecord.promptFields.task_source).toEqual({
			path: 'openspec/changes/chg/tasks.md',
			line: 10,
			source_sha256: SOURCE_REV,
			task_revision: `sha256:${'f'.repeat(64)}`,
		});
		expect(t10.recommendationRecord.context.status).toBe('ACE_MANIFEST_ADMISSION_REQUIRED');
		expect(t10.recommendationRecord.symbol_candidates).toEqual([{
			symbolId: 'sym:runSearch',
			sourceRef: 'src/lib/server/atlas/retrieval/search.ts',
			sourceRevision: SOURCE_REV,
			searchRuntimeRank: 1,
			status: 'ADVISORY_ONLY',
		}]);
		expect(t10.recommendationRecord.handoff.dispatchAuthorized).toBe(false);
		expect(t11.clusterKey).toBe('unclustered');
		expect(t11.completionAllowed).toBe(false);
		expect(t11.qloraReviewHandoff).toBeNull();
		expect(t11.recommendationRecord.promptFields.task_source).toBeNull();
		expect(res.planChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
	});

	it('rejects an attempt to turn the proposal record into dispatch authority', () => {
		const parsed = BatchTaskRecommendationRecordV1Schema.safeParse({
			schema: 'atlas.batch-task-recommendation-record.v1',
			authority: 'PROPOSAL_ONLY',
			promptFields: {
				task_id: 'chg:10',
				change_id: 'chg',
				task_text_sha256: WORKSPACE_REV,
				task_source: null,
				action: 'Fix retrieval lineage',
				evidence_refs: [],
			},
			lineage: {
				workspace_revision: WORKSPACE_REV,
				candidate_snapshot_revision: SNAP_REV,
				ordinal_map_checksum: MAP_CHECKSUM,
				representation_id: 'eg2_768',
				representation_revision: ASSIGN_REV,
			},
			evidence_spans: [],
			symbol_candidates: [],
			context: { status: 'ACE_MANIFEST_ADMISSION_REQUIRED', manifestChecksum: null },
			handoff: {
				protocol: 'ACP_A2A',
				status: 'NOT_DISPATCHED',
				dispatchAuthorized: true,
				completionAllowed: false,
			},
		});

		expect(parsed.success).toBe(false);
	});
});
