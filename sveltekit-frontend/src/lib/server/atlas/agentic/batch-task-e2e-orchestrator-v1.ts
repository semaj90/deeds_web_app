/**
 * End-to-End Batch `task_id` Completion Orchestrator (v1).
 *
 * Connects existing Parent Atlas owners in one deterministic, fail-closed pipeline:
 *  1. `planKmeansConflictFreeCohortsV1` (cluster-grouped conflict-free `task_id` cohorts)
 *  2. `runAgenticPatchRecommendationPipelineV1` (EG2 dense + AST symbol + Neo4j BFS/DFS + OBO/OpenSpec/.okf keywords + verified spans)
 *  3. `deriveBatchCompletionLifecycleStateV1` (strict replay-verification lifecycle gate)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `hiddenStatePersisted: false`
 *  - `completionAllowed` is `true` ONLY when `verificationStatus === 'VERIFIED_PASS'`,
 *    `recommendation.verified === true`, and `checkReceiptVerified === true`.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { NumericalOrdinalAssignmentJoinV1 } from '../analysis/numerical-ordinal-assignment-adapter-v1.js';
import type { CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import type { AgenticSearchBudgetV1 } from '../retrieval/agentic-dense-search-helpers-v1.js';
import type { AgenticPatchRecommendationDepsV1 } from '../retrieval/agentic-patch-recommendation-pipeline-v1.js';
import {
	runAgenticPatchRecommendationPipelineV1,
	type AgenticPatchRecommendationResultV1,
	type GraphTraversalStrategyV1,
	type OboTaxonomyContextV1,
} from '../retrieval/agentic-patch-recommendation-pipeline-v1.js';
import type { IsolatedRepresentationFamilyV1 } from '../tensors/codebase-semantic-mlp-context-v1.js';
import {
	deriveBatchCompletionLifecycleStateV1,
	dispatchConflictFreeWorkboardBatchV1,
	type BatchCompletionLifecycleStateV1,
	type ConflictFreeWorkboardDispatchResultV1,
	type KanbanAcePacketInputV1,
} from './agentic-workboard-runner-v1.js';
import {
	projectTaskProofLineV1,
	type TaskProofLineInputV1,
	type TaskProofLineV1,
} from '../board/task-proof-line-v1.js';
import {
	planKmeansConflictFreeCohortsV1,
	type KmeansPrefillRoutingRowV1,
	type KmeansBatchCohortPlanV1,
	type TaskUtilityFeatureEnvelopeV1,
} from './kmeans-batch-cohort-planner-v1.js';

export const BATCH_TASK_E2E_PLAN_SCHEMA_V1 = 'atlas.batch-task-e2e-plan.v1' as const;
const SHA256_RE = /^sha256:[a-f0-9]{64}$/;

export const BatchTaskRecommendationRecordV1Schema = z.object({
	schema: z.literal('atlas.batch-task-recommendation-record.v1'),
	authority: z.literal('PROPOSAL_ONLY'),
	promptFields: z.object({
		task_id: z.string().min(1),
		change_id: z.string().min(1),
		task_text_sha256: z.string().regex(SHA256_RE),
		task_source: z.object({
			path: z.string().min(1),
			line: z.number().int().positive(),
			source_sha256: z.string().regex(SHA256_RE),
			task_revision: z.string().regex(SHA256_RE),
		}).strict().nullable(),
		action: z.string().min(1),
		evidence_refs: z.array(z.string().min(1)).max(256),
	}).strict(),
	lineage: z.object({
		workspace_revision: z.string().regex(SHA256_RE),
		candidate_snapshot_revision: z.string().regex(SHA256_RE),
		ordinal_map_checksum: z.string().regex(SHA256_RE),
		representation_id: z.enum(['semantic_768', 'eg2_768']),
		representation_revision: z.string().regex(SHA256_RE),
	}).strict(),
	evidence_spans: z.array(z.object({
		sourceRef: z.string().min(1),
		workspaceRevision: z.string().regex(SHA256_RE),
		sourceRevision: z.string().regex(SHA256_RE),
		startByte: z.number().int().nonnegative(),
		endByte: z.number().int().positive(),
		spanSha256: z.string().regex(SHA256_RE),
		byteLength: z.number().int().positive(),
	}).strict().refine((span) => span.endByte > span.startByte && span.endByte - span.startByte === span.byteLength)).max(8),
	symbol_candidates: z.array(z.object({
		symbolId: z.string().min(1),
		sourceRef: z.string().min(1),
		sourceRevision: z.string().regex(SHA256_RE),
		searchRuntimeRank: z.number().int().positive(),
		status: z.literal('ADVISORY_ONLY'),
	}).strict()).max(16),
	context: z.object({
		status: z.literal('ACE_MANIFEST_ADMISSION_REQUIRED'),
		manifestChecksum: z.null(),
	}).strict(),
	handoff: z.object({
		protocol: z.literal('ACP_A2A'),
		status: z.literal('NOT_DISPATCHED'),
		dispatchAuthorized: z.literal(false),
		completionAllowed: z.literal(false),
	}).strict(),
}).strict();
export type BatchTaskRecommendationRecordV1 = z.infer<typeof BatchTaskRecommendationRecordV1Schema>;

export interface WorkboardTaskInputV1 {
	taskKey: string;
	change: string;
	text: string;
	lane: string;
	priority: number;
	declaredSourceRef: string | null;
	stableKey?: string | null;
	logicalTaskKey?: string | null;
	packageId?: string | null;
	taskRevision?: string | null;
	/** Optional workboard crosswalk data. Shape checks do not establish source authority. */
	sourceBinding?: {
		path: string;
		line: number;
		sourceSha256: string;
		taskRevision: string;
	};
	ownedFiles?: readonly string[];
}

export interface TaskReplayVerdictInputV1 {
	/** Caller claim only; the batch planner does not treat this as trusted execution proof. */
	verificationStatus: 'VERIFIED_PASS' | 'VERIFIED_FAIL' | 'UNVERIFIED';
	checkReceiptVerified: boolean;
	ownerAccepted?: boolean;
}

export interface QloraReviewHandoffV1 {
	schema: 'atlas.batch-task-qlora-review-handoff.v1';
	queryGroupId: string;
	workspaceRevision: string;
	representationId: IsolatedRepresentationFamilyV1;
	sourceRefs: string[];
	kmeansClusterId: number | null;
	somCoordinate: { row: number; column: number; bmuId: number } | null;
	pageRankPrior: number | null;
	oboConceptIds: string[];
	grade: null;
	reviewerKind: null;
	reviewStatus: 'AWAITING_HUMAN_REVIEW';
}

export interface BatchTaskExecutionItemV1 {
	taskKey: string;
	change: string;
	clusterKey: string;
	kmeansClusterId: number | null;
	somCoordinate: { row: number; column: number; bmuId: number } | null;
	pageRankPrior: number | null;
	recommendation: AgenticPatchRecommendationResultV1;
	recommendationRecord: BatchTaskRecommendationRecordV1;
	lifecycleState: BatchCompletionLifecycleStateV1;
	completionAllowed: boolean;
	qloraReviewHandoff: QloraReviewHandoffV1 | null;
	taskUtilityEnvelope: TaskUtilityFeatureEnvelopeV1;
	proofLine: TaskProofLineV1 | null;
}

export interface BatchCompletionAccountingV1 {
	totalTasks: number;
	eligibleTasks: number;
	selectedTasks: number;
	attemptedTasks: number;
	independentlyVerifiedTasks: number;
	acceptedTasks: number;
	blockedTasks: number;
	failedTasks: number;
	staleSourceRevisionTasks: number;
	completionRatio: number;
	authority: {
		schedulerSelected: false;
		canonicalAuthority: false;
	};
}

export interface BatchTaskE2EPlanResultV1 {
	schema: typeof BATCH_TASK_E2E_PLAN_SCHEMA_V1;
	workspaceRevision: string;
	representationId: IsolatedRepresentationFamilyV1;
	cohortPlan: KmeansBatchCohortPlanV1;
	conflictFreeDispatch: ConflictFreeWorkboardDispatchResultV1 | null;
	tasks: BatchTaskExecutionItemV1[];
	summary: {
		totalTasks: number;
		verifiedRecommendations: number;
		completionAllowedCount: number;
		blockedCount: number;
	};
	completionAccounting: BatchCompletionAccountingV1;
	canonicalAuthority: false;
	writesPerformed: false;
	hiddenStatePersisted: false;
	planChecksum: string;
}

export async function runBatchTaskCompletionPlanE2EV1(input: {
	workspaceRevision: string;
	representationId: IsolatedRepresentationFamilyV1;
	assignmentJoin: NumericalOrdinalAssignmentJoinV1;
	somAssignmentJoin?: NumericalOrdinalAssignmentJoinV1;
	pageRankBySourceRef?: Readonly<Record<string, number>>;
	tangScoresByTaskKey?: Readonly<Record<string, number>>;
	proofLineInputsByTaskKey?: Readonly<Record<string, TaskProofLineInputV1>>;
	acePacket?: KanbanAcePacketInputV1;
	ordinalMap: CandidateOrdinalMapV1;
	workboardTasks: readonly WorkboardTaskInputV1[];
	/** Server-resolved source bindings from the authenticated task/workspace evidence scope. */
	admittedSourceBindings: readonly { sourceRef: string; sourceRevision: string }[];
	okfCorpusKeywords: readonly string[];
	symbolQueries?: readonly string[];
	oboTaxonomy?: OboTaxonomyContextV1;
	traversalStrategy?: GraphTraversalStrategyV1;
	deps: AgenticPatchRecommendationDepsV1;
	countTokens: (text: string) => number;
	budgetBase: Omit<AgenticSearchBudgetV1, 'taskId'>;
	replayVerdictByTaskKey?: Readonly<Record<string, TaskReplayVerdictInputV1>>;
	maxTasks?: number;
}): Promise<BatchTaskE2EPlanResultV1> {
	const maxTasks = Math.min(20, Math.max(1, input.maxTasks ?? 8));
	const selectedTasks = input.workboardTasks.slice(0, maxTasks);

	const prefillRows: KmeansPrefillRoutingRowV1[] = [];
	const ownedFilesByKey: Record<string, readonly string[]> = {};
	const taskByKey = new Map<string, WorkboardTaskInputV1>();

	for (const t of selectedTasks) {
		taskByKey.set(t.taskKey, t);
		const owned = t.ownedFiles?.length
			? t.ownedFiles
			: t.declaredSourceRef
				? [t.declaredSourceRef]
				: [];
		ownedFilesByKey[t.taskKey] = owned;
		prefillRows.push({
			taskId: t.taskKey,
			canonicalTaskKey: t.taskKey,
			changeId: t.change,
		});
	}

	const cohortPlan = planKmeansConflictFreeCohortsV1({
		assignmentJoin: input.assignmentJoin,
		ordinalMap: input.ordinalMap,
		rows: prefillRows,
		ownedFilesByKey,
	});

	const somBySourceRef = new Map<string, { row: number; column: number; bmuId: number }>();
	if (input.somAssignmentJoin) {
		const somByOrd = new Map<number, { row: number; column: number; bmuId: number }>();
		for (const a of input.somAssignmentJoin.assignments) {
			if (a.somRow !== null && a.somColumn !== null && a.somBmuId !== null) {
				somByOrd.set(a.candidateOrdinal, {
					row: a.somRow,
					column: a.somColumn,
					bmuId: a.somBmuId,
				});
			}
		}
		for (const c of input.ordinalMap.candidates) {
			const coord = somByOrd.get(c.candidateOrdinal);
			if (coord && !somBySourceRef.has(c.sourceRef)) {
				somBySourceRef.set(c.sourceRef, coord);
			}
		}
	}

	const conflictFreeDispatch = input.acePacket
		? dispatchConflictFreeWorkboardBatchV1({
				requestId: `batch-dispatch:${input.workspaceRevision.slice(0, 16)}`,
				executionId: input.assignmentJoin.assignmentRevision.slice(0, 16),
				acePacket: input.acePacket,
				rows: prefillRows.map((r) => ({ ...r, taskId: r.canonicalTaskKey }) as unknown as import('../kanban/kanban-dag-prefill-v1.js').PrefillRowV1),
				ownedFilesByKey,
				workspaceRevision: input.workspaceRevision,
			})
		: null;

	const tasks: BatchTaskExecutionItemV1[] = [];
	let verifiedRecommendations = 0;
	let completionAllowedCount = 0;
	let attemptedTasks = 0;
	let independentlyVerifiedTasks = 0;
	let failedTasks = 0;
	let staleSourceRevisionTasks = 0;

	for (const cohort of cohortPlan.cohorts) {
		const scheduled = [...cohort.partition.workerA, ...cohort.partition.workerB];
		for (const row of scheduled) {
			const task = taskByKey.get(row.canonicalTaskKey);
			if (!task) continue;

			const recommendation = await runAgenticPatchRecommendationPipelineV1({
				budget: { ...input.budgetBase, taskId: task.taskKey },
				deps: input.deps,
				countTokens: input.countTokens,
				request: {
					workspaceRevision: input.workspaceRevision,
					query: task.text,
					representationId: input.representationId,
					symbolQueries: [...(input.symbolQueries ?? [])],
					traversalStrategy: input.traversalStrategy ?? 'bfs',
					maxHops: 2,
					openspecSummary: {
						changeId: task.change,
						taskId: task.taskKey,
						summary: task.text,
						keywords: [task.lane],
					},
					oboTaxonomy: input.oboTaxonomy,
					okfCorpusKeywords: [...input.okfCorpusKeywords],
					admittedSourceBindings: input.admittedSourceBindings.map((binding) => ({ ...binding })),
					tokenBudget: 1024,
					maxVerifiedSpans: 2,
					spanByteLength: 512,
				},
			});

			// `replayVerdictByTaskKey` is caller-supplied data, not trusted receipt readback.
			// Preserve the input for compatibility, but never let it advance lifecycle state.
			const taskTextSha256 = `sha256:${createHash('sha256').update(task.text, 'utf8').digest('hex')}`;
			const verifiedRevisionByRef = new Map(recommendation.verifiedSpans.map((span) => [span.sourceRef, span.sourceRevision]));
			const symbolCandidates = recommendation.rankedCandidates.flatMap((candidate) => {
				const sourceRevision = verifiedRevisionByRef.get(candidate.sourceRef);
				if (!sourceRevision) return [];
				return candidate.matchedSymbolIds.map((symbolId) => ({
					symbolId,
					sourceRef: candidate.sourceRef,
					sourceRevision,
					searchRuntimeRank: candidate.searchRuntimeRank,
					status: 'ADVISORY_ONLY' as const,
				}));
			}).slice(0, 16);
			const recommendationRecord = BatchTaskRecommendationRecordV1Schema.parse({
				schema: 'atlas.batch-task-recommendation-record.v1',
				authority: 'PROPOSAL_ONLY',
				promptFields: {
					task_id: task.taskKey,
					change_id: task.change,
					task_text_sha256: taskTextSha256,
					task_source: task.sourceBinding
						? {
							path: task.sourceBinding.path,
							line: task.sourceBinding.line,
							source_sha256: task.sourceBinding.sourceSha256,
							task_revision: task.sourceBinding.taskRevision,
						}
						: null,
					action: recommendation.recommendation.text,
					evidence_refs: recommendation.recommendation.citedRefs,
				},
				lineage: {
					workspace_revision: input.workspaceRevision,
					candidate_snapshot_revision: input.ordinalMap.candidateSnapshotRevision,
					ordinal_map_checksum: input.ordinalMap.ordinalMapChecksum,
					representation_id: input.representationId,
					representation_revision: input.assignmentJoin.representationRevision,
				},
				evidence_spans: recommendation.verifiedSpans,
				symbol_candidates: symbolCandidates,
				context: { status: 'ACE_MANIFEST_ADMISSION_REQUIRED', manifestChecksum: null },
				handoff: {
					protocol: 'ACP_A2A',
					status: 'NOT_DISPATCHED',
					dispatchAuthorized: false,
					completionAllowed: false,
				},
			});

			const proofInput = input.proofLineInputsByTaskKey?.[task.taskKey];
			const proofLine = proofInput ? projectTaskProofLineV1(proofInput) : null;
			if (proofLine) {
				if (proofLine.targetedTestsPassed || proofLine.status === 'UNVERIFIED' || proofLine.status === 'STALE_SOURCE_REVISION') {
					attemptedTasks += 1;
				}
				if (proofLine.independentReadback) independentlyVerifiedTasks += 1;
				if (proofLine.status === 'STALE_SOURCE_REVISION') staleSourceRevisionTasks += 1;
				if (proofLine.status === 'UNVERIFIED' || proofLine.status === 'AMBIGUOUS_BINDING' || proofLine.status === 'UNAUTHORIZED_RECEIPT_REFERENCE') {
					failedTasks += 1;
				}
			}

			// Only an explicit grant + independent test & verifier readback at current source revision authorizes completion.
			const completionAllowed = Boolean(proofLine?.completionAuthorized && recommendation.recommendation.verified);

			const lifecycleState = deriveBatchCompletionLifecycleStateV1({
				status: recommendation.recommendation.verified
					? 'PROPOSAL_READY'
					: 'BLOCKED_EVIDENCE_BRIEF',
				authenticated: input.budgetBase.authorized,
				recommendations: recommendation.recommendation.unsupportedRefs,
				executionVerified: Boolean(proofLine?.independentReadback),
				dispatchReady: Boolean(conflictFreeDispatch),
			});

			const topRef = recommendation.rankedCandidates[0]?.sourceRef ?? task.declaredSourceRef;
			const somCoordinate = topRef ? (somBySourceRef.get(topRef) ?? null) : null;
			const rawPr = topRef ? input.pageRankBySourceRef?.[topRef] : undefined;
			const pageRankPrior =
				typeof rawPr === 'number' && Number.isFinite(rawPr) ? rawPr : null;
			const taskAffinities = cohortPlan.taskClusterAffinities[task.taskKey] ?? {};
			const maxAffValues = Object.values(taskAffinities);
			const maxAffinity = maxAffValues.length > 0 ? Math.max(...maxAffValues) : null;
			const tangScore = input.tangScoresByTaskKey?.[task.taskKey];
			const taskUtilityEnvelope: TaskUtilityFeatureEnvelopeV1 = {
				schema: 'atlas.task-utility-feature-envelope.v1',
				taskKey: task.taskKey,
				stableKey: task.stableKey ?? null,
				logicalTaskKey: task.logicalTaskKey ?? null,
				packageId: task.packageId ?? null,
				taskRevision: task.taskRevision ?? task.sourceBinding?.taskRevision ?? null,
				workspaceRevision: input.workspaceRevision,
				evidenceChecksum: taskTextSha256,
				canonicalAuthority: false,
				features: {
					kmeansAffinityMax: maxAffinity !== null ? { present: true, value: maxAffinity, basis: 'DERIVED' } : { present: false, value: 0, basis: 'ABSENT' },
					somCellId: somCoordinate ? { present: true, value: somCoordinate.bmuId, basis: 'OBSERVED' } : { present: false, value: 0, basis: 'ABSENT' },
					somQuality4d: { present: false, value: 0, basis: 'ABSENT' },
					pageRankPrior: pageRankPrior !== null ? { present: true, value: pageRankPrior, basis: 'OBSERVED' } : { present: false, value: 0, basis: 'ABSENT' },
					tangRecommendationScore: typeof tangScore === 'number' && Number.isFinite(tangScore)
						? { present: true, value: tangScore, basis: 'DERIVED' }
						: { present: false, value: 0, basis: 'ABSENT' },
					crossClusterConflictCount: { present: true, value: cohortPlan.crossClusterConflictFiles.length, basis: 'DERIVED' },
					verifiedSpanCount: { present: true, value: recommendation.verifiedSpans.length, basis: 'OBSERVED' },
				},
			};

			const qloraReviewHandoff: QloraReviewHandoffV1 | null = completionAllowed
				? {
						schema: 'atlas.batch-task-qlora-review-handoff.v1',
						queryGroupId: task.taskKey,
						workspaceRevision: input.workspaceRevision,
						representationId: input.representationId,
						sourceRefs: recommendation.recommendation.citedRefs,
						kmeansClusterId: cohort.kmeansClusterId,
						somCoordinate,
						pageRankPrior,
						oboConceptIds: input.oboTaxonomy?.conceptIds ?? [],
						grade: null,
						reviewerKind: null,
						reviewStatus: 'AWAITING_HUMAN_REVIEW',
					}
				: null;

			if (recommendation.recommendation.verified) verifiedRecommendations += 1;
			if (completionAllowed) completionAllowedCount += 1;

			tasks.push({
				taskKey: task.taskKey,
				change: task.change,
				clusterKey: cohort.clusterKey,
				kmeansClusterId: cohort.kmeansClusterId,
				somCoordinate,
				pageRankPrior,
				recommendation,
				recommendationRecord,
				lifecycleState,
				completionAllowed,
				qloraReviewHandoff,
				taskUtilityEnvelope,
				proofLine,
			});
		}
	}

	const completionAccounting: BatchCompletionAccountingV1 = {
		totalTasks: input.workboardTasks.length,
		eligibleTasks: selectedTasks.length,
		selectedTasks: tasks.length,
		attemptedTasks,
		independentlyVerifiedTasks,
		acceptedTasks: completionAllowedCount,
		blockedTasks: tasks.length - completionAllowedCount,
		failedTasks,
		staleSourceRevisionTasks,
		completionRatio: selectedTasks.length > 0 ? completionAllowedCount / selectedTasks.length : 0,
		authority: {
			schedulerSelected: false,
			canonicalAuthority: false,
		},
	};

	const payload = {
		schema: BATCH_TASK_E2E_PLAN_SCHEMA_V1,
		workspaceRevision: input.workspaceRevision,
		representationId: input.representationId,
		cohortPlan,
		conflictFreeDispatch,
		tasks,
		summary: {
			totalTasks: tasks.length,
			verifiedRecommendations,
			completionAllowedCount,
			blockedCount: tasks.length - completionAllowedCount,
		},
		completionAccounting,
		canonicalAuthority: false as const,
		writesPerformed: false as const,
		hiddenStatePersisted: false as const,
	};

	const planChecksum = `sha256:${createHash('sha256')
		.update(JSON.stringify(payload), 'utf8')
		.digest('hex')}`;

	return { ...payload, planChecksum };
}
