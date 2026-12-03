/**
 * Parent Atlas Agentic Workboard & ACE-Subprompt-FSM Runner (v1)
 *
 * Wires together:
 * 1. Daily Graphify Kanban ACE Context Packet (`atlas.kanban-ace-packet.v1`)
 * 2. MEM-05 GPU Residency Budget Guard (`admitGpuResidencyLeaseV1`)
 * 3. SUBPROMPT-CONTRACT-01 (`SubpromptRequestBoundaryV1` + `validateSubpromptResponseAgainstRequestV1`)
 * 4. AGENT-FSM-01 (`acceptAgentPlanV1` + `assertAgentActionAllowedAfterPlanAcceptanceV1`)
 *
 * Invariants:
 * - Never mutates Kanban tables or auto-promotes task status (`canonicalAuthority: false`).
 * - Rejects unallowed evidence/task citations and GPU OOM-risk leases before execution.
 */

import { createHash } from 'node:crypto';
import {
	acceptAgentPlanV1,
	assertAgentActionAllowedAfterPlanAcceptanceV1,
	type AgentPlanAcceptanceReceiptV1
} from './agent-execution-spine-v1.js';
import {
	admitGpuResidencyLeaseV1,
	validateSubpromptResponseAgainstRequestV1,
	type GpuResidencyLeaseReceiptV1,
	type SubpromptRequestBoundaryV1,
	type SubpromptResponseBoundaryV1
} from './subprompt-vram-contract-v1.js';
import {
	promoteGepaCandidateWithReviewV1,
	type BoundedExecutionReceiptsV1,
	type FrozenEvalSplitV1,
	type GepaPromotionReceiptV1
} from './oak-gepa-heldout-gate-v1.js';
import { readTaskAttemptReceiptForRevision } from '../openspec-board/receipt-store.js';
import type { TaskAttemptReceiptV1 } from '../contracts/task-attempt-receipt-v1.js';
import {
	partitionConflictFreePrefillBatchV1,
	type ConflictFreePrefillPartitionV1,
	type PrefillRowV1
} from '../kanban/kanban-dag-prefill-v1.js';
import {
	verifyAndParseVitestExecution,
	type ReceiptVerificationOutcome,
	type VitestExecutionEvent
} from '../execution/test-receipt-ingest-v1.js';
import {
	buildComputeBridgeEvidenceBriefV1,
	executeSearchRuntimeWithComputeBridgeV1,
	type SearchRuntimeComputeBridgeResultV1
} from '../execution/search-runtime-compute-bridge-v1.js';
import {
	runGanValidationHookV1,
	type GanValidationHookResultV1,
	type SomTileSortEntryV1
} from '../gan-validation-hooks-v1.js';
import type {
	AuthenticatedTaskScopeV1,
	TaskEvidenceBriefResultV1
} from '../context/task-evidence-brief-v1.js';
import type { PatchOutcomeV1 } from '../execution/patch-tournament-outcome-receipt-v1.js';

/** Read-only port. Production binds this to `resolveVerifiedEvidenceRefsFromVerifierResults(pool, refs)` (atlas_receipt_verifier_results_v1). */
export type VerifierResultReadbackPortV1 = (evidenceRefs: string[]) => Promise<ReadonlySet<string>>;

export interface IndependentExecutionVerificationInputV1 {
	/** From `buildPatchOutcomesV1`. Its own `evidenceVerified` flags are never trusted. */
	outcome: PatchOutcomeV1;
	verifierReadback: VerifierResultReadbackPortV1;
	expected: {
		workspaceRevision: string;
		candidateSourceRevision: string;
		patchDigest: string;
		/** `canonicalSha256V1(acePacket)` of the packet this flow sealed. */
		acePacketChecksum: string;
	};
}

export interface IndependentExecutionVerificationV1 {
	status: 'EXECUTION_VERIFIED' | 'EXECUTION_UNVERIFIED';
	reasons: string[];
}

/**
 * Re-derives verification from the independent verifier table and checks that the outcome binds to the exact
 * workspace, source revision, patch digest and ACE packet. It does not accept the outcome's own flags.
 */
export async function verifyIndependentExecutionOutcomeV1(
	input: IndependentExecutionVerificationInputV1 | undefined
): Promise<IndependentExecutionVerificationV1> {
	if (!input) return { status: 'EXECUTION_UNVERIFIED', reasons: ['NO_INDEPENDENT_VERIFICATION_SUPPLIED'] };
	const { outcome, expected } = input;
	const reasons: string[] = [];
	if (outcome.workspaceRevision !== expected.workspaceRevision) reasons.push('WORKSPACE_REVISION_MISMATCH');
	if (outcome.candidateSourceRevision !== expected.candidateSourceRevision) reasons.push('SOURCE_REVISION_MISMATCH');
	if (outcome.patchDigest !== expected.patchDigest) reasons.push('PATCH_DIGEST_MISMATCH');
	if (outcome.acePacketChecksum !== expected.acePacketChecksum) reasons.push('ACE_PACKET_CHECKSUM_MISMATCH');
	if (outcome.checks.length === 0) reasons.push('NO_CHECKS');
	for (const check of outcome.checks) {
		if (!check.passed) reasons.push(`CHECK_FAILED:${check.name}`);
		if (!check.commandIdentity) reasons.push(`COMMAND_IDENTITY_MISSING:${check.name}`);
		if (!check.evidenceRef) reasons.push(`EVIDENCE_REF_MISSING:${check.name}`);
	}
	const refs = outcome.checks.flatMap((c) => (c.evidenceRef ? [c.evidenceRef] : []));
	const verified = refs.length > 0 ? await input.verifierReadback(refs) : new Set<string>();
	for (const check of outcome.checks) {
		if (check.evidenceRef && !verified.has(check.evidenceRef)) reasons.push(`VERIFIER_RESULT_NOT_FOUND:${check.name}`);
	}
	return { status: reasons.length === 0 ? 'EXECUTION_VERIFIED' : 'EXECUTION_UNVERIFIED', reasons };
}

export interface KanbanAcePacketInputV1 {
	readonly schema: 'atlas.kanban-ace-packet.v1';
	readonly redisKeyHint: string;
	readonly packetSha256: string;
	readonly ContextBlob: {
		readonly prefillTasks: ReadonlyArray<{
			readonly taskId: string;
			readonly sourceRef: string;
			readonly quickHitScore: number;
		}>;
	};
}

export interface WorkboardGateResultV1 {
	readonly request: SubpromptRequestBoundaryV1;
	readonly gpuLease: GpuResidencyLeaseReceiptV1 | null;
	readonly planReceipt: AgentPlanAcceptanceReceiptV1;
	readonly admittedActionId: string;
}

export function runAgenticWorkboardGateV1(input: {
	requestId: string;
	executionId: string;
	acePacket: KanbanAcePacketInputV1;
	gpuRequest?: { workerId: string; requiredMiB: number; freeVramMiB: number };
	subpromptResponse: Omit<SubpromptResponseBoundaryV1, 'schema' | 'canonicalAuthority'>;
	proposedNextActionId: string;
}): WorkboardGateResultV1 {
	const contextManifestChecksum = `sha256:${input.acePacket.packetSha256}`;
	const allowedEvidenceIds = input.acePacket.ContextBlob.prefillTasks.map((t) => t.taskId);

	const gpuLease = input.gpuRequest ? admitGpuResidencyLeaseV1(input.gpuRequest) : null;

	const request: SubpromptRequestBoundaryV1 = {
		schema: 'atlas.subprompt-request.v1',
		requestId: input.requestId,
		contextManifestChecksum,
		acePacketKey: input.acePacket.redisKeyHint,
		allowedEvidenceIds,
		promptSurface: 'model_proposal',
		maxOutputTokens: 2048
	};

	validateSubpromptResponseAgainstRequestV1(request, {
		...input.subpromptResponse,
		schema: 'atlas.subprompt-response.v1',
		canonicalAuthority: false
	});

	const planReceipt = acceptAgentPlanV1({
		requestId: input.requestId,
		executionId: input.executionId,
		planRevision: 'workboard-v1',
		planChecksum: contextManifestChecksum,
		consumedActionIds: ['load_kanban_ace_packet', 'validate_subprompt'],
		planningActionIds: ['rank_prefill_tasks'],
		allowedNextActionIds: [input.proposedNextActionId]
	});

	assertAgentActionAllowedAfterPlanAcceptanceV1({
		receipt: planReceipt,
		requestId: input.requestId,
		executionId: input.executionId,
		planRevision: 'workboard-v1',
		planChecksum: contextManifestChecksum,
		actionId: input.proposedNextActionId
	});

	return {
		request,
		gpuLease,
		planReceipt,
		admittedActionId: input.proposedNextActionId
	};
}

/**
 * Emits an `atlas.agentic-repair-example.v1` envelope compatible with
 * `python/parent_atlas_dspy_repair.py::admit_agentic_repair_example_v1()`.
 */
export function buildDspyRepairExampleEnvelopeV1(input: {
	taskId: string;
	canonicalId: string;
	packetKey: string;
	sourceRevision: string;
	workspaceRevision: string;
	filePath: string;
	startByte: number;
	endByte: number;
	errorMessage: string;
	candidateIds: string[];
	validatorId: string;
}) {
	return {
		schema: 'atlas.agentic-repair-example.v1' as const,
		taskId: input.taskId,
		canonicalId: input.canonicalId,
		packetKey: input.packetKey,
		sourceRevision: input.sourceRevision,
		workspaceRevision: input.workspaceRevision,
		sourceRefs: [
			{
				locator: {
					filePath: input.filePath,
					startByte: input.startByte,
					endByte: input.endByte
				},
				surface: 'typescript'
			}
		],
		error: {
			message: input.errorMessage,
			validatorId: input.validatorId
		},
		retrieval: {
			candidateIds: input.candidateIds
		},
		expectedOutcome: {
			validatorId: input.validatorId,
			requiresReadback: true
		}
	};
}

/**
 * Closed-loop gate: runs workboard admission + FSM PLAN_VALIDATED receipt,
 * then enforces GEPA held-out isolation, OaK judge receipts, and human approval
 * before emitting an immutable promotion receipt.
 */
export function runWorkboardAndPromotionLoopV1(input: {
	workboard: Parameters<typeof runAgenticWorkboardGateV1>[0];
	split: FrozenEvalSplitV1;
	receipts: BoundedExecutionReceiptsV1;
	consumedCandidateChecksums: Set<string>;
	humanReview: { reviewerId: string; approved: boolean };
}): {
	workboard: WorkboardGateResultV1;
	promotion: GepaPromotionReceiptV1;
} {
	const workboard = runAgenticWorkboardGateV1(input.workboard);
	const promotion = promoteGepaCandidateWithReviewV1({
		split: input.split,
		receipts: input.receipts,
		consumedCandidateChecksums: input.consumedCandidateChecksums,
		humanReview: input.humanReview
	});
	return { workboard, promotion };
}

export interface ConflictFreeWorkboardDispatchResultV1 {
	readonly schema: 'atlas.conflict-free-workboard-dispatch.v1';
	readonly canonicalAuthority: false;
	readonly writesPerformed: false;
	readonly partition: ConflictFreePrefillPartitionV1;
	readonly a2aPayload: {
		readonly jsonrpc: '2.0';
		readonly id: string;
		readonly method: 'tasks/send';
		readonly params: {
			readonly id: string;
			readonly message: {
				readonly role: 'user';
				readonly parts: readonly [{ readonly type: 'text'; readonly text: string }];
			};
			readonly metadata: {
				readonly skill: 'agentic-conflict-free-batch-proposal';
				readonly rows: readonly PrefillRowV1[];
				readonly ownedFilesByKey: Readonly<Record<string, readonly string[]>>;
				readonly maxPerWorker: number;
			};
		};
	};
	readonly workerGates: readonly WorkboardGateResultV1[];
	readonly receiptOutcome: ReceiptVerificationOutcome | null;
}

/**
 * Connects Kanban prefill partitioning -> A2A `agentic-conflict-free-batch-proposal`
 * -> per-worker ACE/FSM workboard admission -> post-patch Vitest receipt ingestion.
 */
export function dispatchConflictFreeWorkboardBatchV1(input: {
	requestId: string;
	executionId: string;
	acePacket: KanbanAcePacketInputV1;
	rows: readonly PrefillRowV1[];
	ownedFilesByKey: Readonly<Record<string, readonly string[]>>;
	maxPerWorker?: number;
	workspaceRevision?: string;
	postPatchExecutionEvent?: VitestExecutionEvent;
}): ConflictFreeWorkboardDispatchResultV1 {
	const maxPerWorker = input.maxPerWorker ?? 4;
	const partition = partitionConflictFreePrefillBatchV1(input.rows, input.ownedFilesByKey, maxPerWorker);

	const a2aPayload = {
		jsonrpc: '2.0' as const,
		id: input.requestId,
		method: 'tasks/send' as const,
		params: {
			id: `batch:${input.executionId}`,
			message: {
				role: 'user' as const,
				parts: [{ type: 'text' as const, text: `Dispatch conflict-free batch (${partition.workerA.length + partition.workerB.length} tasks)` }] as const
			},
			metadata: {
				skill: 'agentic-conflict-free-batch-proposal' as const,
				rows: input.rows,
				ownedFilesByKey: input.ownedFilesByKey,
				maxPerWorker
			}
		}
	};

	const workerQueues = [
		{ workerId: 'worker-a', tasks: partition.workerA },
		{ workerId: 'worker-b', tasks: partition.workerB }
	].filter((q) => q.tasks.length > 0);

	const allowedRefs = new Set(input.acePacket.ContextBlob.prefillTasks.map((t) => t.taskId));
	const fallbackRefs = allowedRefs.size > 0 ? [Array.from(allowedRefs)[0]!] : [];
	const workerGates = workerQueues.map((queue, idx) => {
		const cited = queue.tasks.map((t) => t.taskId).filter((id) => allowedRefs.has(id));
		return runAgenticWorkboardGateV1({
			requestId: `${input.requestId}:${queue.workerId}`,
			executionId: `${input.executionId}:${idx + 1}`,
			acePacket: input.acePacket,
			subpromptResponse: {
				requestId: `${input.requestId}:${queue.workerId}`,
				contextManifestChecksum: `sha256:${input.acePacket.packetSha256}`,
				citedEvidenceIds: cited.length > 0 ? cited : fallbackRefs,
				proposalPayload: { workerId: queue.workerId, taskCount: queue.tasks.length }
			},
			proposedNextActionId: `dispatch_${queue.workerId}`
		});
	});

	const receiptOutcome = input.postPatchExecutionEvent
		? verifyAndParseVitestExecution(input.postPatchExecutionEvent, {
				expectedWorkspaceRevision: input.workspaceRevision
			})
		: null;

	return {
		schema: 'atlas.conflict-free-workboard-dispatch.v1',
		canonicalAuthority: false,
		writesPerformed: false,
		partition,
		a2aPayload,
		workerGates,
		receiptOutcome
	};
}

export const DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1 = {
	MISSING_TASK_ID: 'Search existing OpenSpec workboard',
	AMBIGUOUS_TASK_ID: 'Review matching stable/logical task keys',
	BLOCKED_TASK_NOT_CURRENT: 'Revalidate task source and workboard revision',
	SOURCE_READBACK_UNAVAILABLE: 'Resolve authorized source bytes',
	MISSING_SOM_ASSIGNMENTS: 'Locate matching numerical artifact',
	MISSING_PAYLOAD_BUFFER: 'Resolve actual representation bytes',
	GAN_BUFFER_PROVENANCE_MISSING_OR_MISMATCHED: 'Read the representation artifact back and bind its digest to the current candidate, workspace, and representation revisions',
	SOM_ASSIGNMENT_PROVENANCE_MISMATCH: 'Rebuild assignments against the current candidate and feature revisions',
	GAN_VALIDATION_FAILED: 'Inspect failed numerical parity gate',
	EXECUTION_RECEIPT_UNVERIFIED: 'Recover trusted tool execution record',
	SOURCE_READBACK_PROOF_OWNER_MISSING: 'Connect a verifier that reads and binds source bytes independently',
	LIVE_PROOF_OWNER_MISSING: 'Connect an independent execution and source-readback verifier',
	REVIEW_REQUIRED: 'Request independent outcome review'
} as const;

export type DeterministicBlockerCodeV1 = keyof typeof DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1;

export type BatchFlowProofStageV1 =
	| 'BLOCKED'
	| 'DESCRIPTOR_VALIDATED'
	| 'FIXTURE_PROVEN'
	| 'EXECUTION_VERIFIED'
	| 'LIVE_PROVEN';

/**
 * Granular lifecycle states reconciled with the existing FSM & completion gates.
 * Replaces reliance on a single `completionAllowed` boolean; `COMPLETION_ACCEPTED`
 * is reserved for the existing OpenSpec task owner after independent acceptance.
 */
export type BatchCompletionLifecycleStateV1 =
	| 'BLOCKED_AUTHORIZATION'
	| 'BLOCKED_SOURCE_READBACK'
	| 'BLOCKED_LINEAGE'
	| 'BLOCKED_NUMERICAL_ARTIFACT'
	| 'DESCRIPTOR_VALIDATED'
	| 'FIXTURE_PROVEN'
	| 'CONTEXT_SEALED'
	| 'DISPATCH_READY'
	| 'WAITING_FOR_WORKER'
	| 'EXECUTION_VERIFIED'
	| 'COMPLETION_ACCEPTED';

export function deriveBatchCompletionLifecycleStateV1(params: {
	status: EndToEndBatchErrorFixFlowResultV1['status'];
	authenticated: boolean;
	recommendations: readonly string[];
	executionVerified: boolean;
	dispatchReady: boolean;
}): BatchCompletionLifecycleStateV1 {
	if (params.status === 'BLOCKED_COMPLETION_RULES') {
		if (!params.authenticated) return 'BLOCKED_AUTHORIZATION';
		if (params.recommendations.some((r) => r.startsWith('SOURCE_READBACK_UNAVAILABLE'))) {
			return 'BLOCKED_SOURCE_READBACK';
		}
		if (
			params.recommendations.some(
				(r) =>
					r.startsWith('MISSING_TASK_ID') ||
					r.startsWith('AMBIGUOUS_TASK_ID') ||
					r.startsWith('BLOCKED_TASK_NOT_CURRENT') ||
					r.startsWith('SOM_ASSIGNMENT_PROVENANCE_MISMATCH')
			)
		) {
			return 'BLOCKED_LINEAGE';
		}
		return 'BLOCKED_NUMERICAL_ARTIFACT';
	}
	if (params.status === 'BLOCKED_GATE_I_OR_GAN') return 'BLOCKED_NUMERICAL_ARTIFACT';
	if (params.status === 'BLOCKED_EVIDENCE_BRIEF') return 'BLOCKED_SOURCE_READBACK';
	if (params.executionVerified) return 'EXECUTION_VERIFIED';
	return params.dispatchReady ? 'DISPATCH_READY' : 'DESCRIPTOR_VALIDATED';
}

export interface EndToEndBatchErrorFixFlowResultV1 {
	schema: 'atlas.e2e-batch-error-fix-flow.v1';
	status:
		| 'PROPOSAL_READY'
		| 'BLOCKED_GATE_I_OR_GAN'
		| 'BLOCKED_EVIDENCE_BRIEF'
		| 'BLOCKED_COMPLETION_RULES';
	completionLifecycleState: BatchCompletionLifecycleStateV1;
	proofStage: BatchFlowProofStageV1;
	recommendationSource: 'deterministic_blocker_table_v1';
	/** HMM/policy routing is withheld until revision-bound measured observations are supplied. */
	hmmPolicyStatus: 'NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS';
	hmmPolicyChallenger: null;
	executionVerification: IndependentExecutionVerificationV1;
	bridgeResult: SearchRuntimeComputeBridgeResultV1 | null;
	ganHook: GanValidationHookResultV1 | null;
	evidenceBrief: TaskEvidenceBriefResultV1 | null;
	dispatch: ReturnType<typeof dispatchConflictFreeWorkboardBatchV1> | null;
	attemptReceiptAssessment: {
		verified: boolean;
		reason: string;
		receipt: TaskAttemptReceiptV1 | null;
	};
	/** Actionable reasons for blocked or non-completable results. */
	recommendations?: string[];
	completionAllowed: boolean;
	canonicalAuthority: false;
	writesPerformed: false;
}

/**
 * End-to-end batch agentic error-fixing orchestrator:
 * SearchRuntime + Gate I sealing -> N-API/Radix helper -> Task-scoped Evidence Brief ->
 * Conflict-free Kanban DAG proposal. TaskAttemptReceiptV1 and supplied Vitest events are assessed,
 * but this caller cannot independently authenticate execution and therefore cannot complete a task.
 */

export type NumericalBufferDtypeV1 = 'uint8' | 'int16' | 'float16' | 'int32' | 'float32' | 'uint64';

const DTYPE_BYTE_SIZE_V1: Readonly<Record<NumericalBufferDtypeV1, number>> = {
	uint8: 1,
	int16: 2,
	float16: 2,
	int32: 4,
	float32: 4,
	uint64: 8
};

export interface RegisteredCanonicalChunkSpanV1 {
	canonicalChunkId: string;
	spanStartByte: number;
	spanEndByte: number;
	expectedSpanSha256: string;
}

/**
 * Verifies supplied packet spans against independently registered canonical chunk byte ranges and digests.
 * A unique matching substring alone is insufficient when canonical chunk byte ranges are registered.
 */
export function verifyCanonicalChunkByteRangesV1(
	spansByPacketKey: Readonly<
		Record<
			string,
			{
				spanStartByte: number;
				spanEndByte: number;
				expectedSpanSha256: string;
				resolvedBytes: Uint8Array;
			}
		>
	>,
	registeredByPacketKey: Readonly<Record<string, RegisteredCanonicalChunkSpanV1>>
): { valid: boolean; mismatches: string[] } {
	const mismatches: string[] = [];
	for (const [packetKey, registered] of Object.entries(registeredByPacketKey)) {
		const supplied = spansByPacketKey[packetKey];
		if (!supplied) {
			mismatches.push(`MISSING_SPAN:${packetKey}`);
			continue;
		}
		if (
			supplied.spanStartByte !== registered.spanStartByte ||
			supplied.spanEndByte !== registered.spanEndByte
		) {
			mismatches.push(`BYTE_RANGE_MISMATCH:${packetKey}`);
		}
		const expectedLen = registered.spanEndByte - registered.spanStartByte;
		if (expectedLen < 0 || supplied.resolvedBytes.byteLength !== expectedLen) {
			mismatches.push(`BYTE_LENGTH_MISMATCH:${packetKey}`);
		}
		const actualSha = createHash('sha256').update(supplied.resolvedBytes).digest('hex');
		const expectedSha = registered.expectedSpanSha256.replace(/^sha256:/, '');
		if (actualSha !== expectedSha) {
			mismatches.push(`SPAN_DIGEST_MISMATCH:${packetKey}`);
		}
	}
	return { valid: mismatches.length === 0, mismatches };
}

export async function runEndToEndBatchErrorFixFlowV1(input: {
	requestId: string;
	executionId: string;
	computeBridge: Parameters<typeof executeSearchRuntimeWithComputeBridgeV1>[0];
	taskScope: AuthenticatedTaskScopeV1;
	query: string;
	spansByPacketKey: Parameters<typeof buildComputeBridgeEvidenceBriefV1>[0]['spansByPacketKey'];
	/** Independently registered canonical chunk byte ranges; when supplied, spansByPacketKey must match exactly. */
	registeredChunkSpansByPacketKey?: Readonly<Record<string, RegisteredCanonicalChunkSpanV1>>;
	ganBufferView?: ArrayBufferView;
	/** Content/identity descriptor read from the same qualified artifact owner as the buffer. */
	ganBufferProvenance?: {
		artifactSha256: string;
		candidateSnapshotRevision: string;
		ordinalMapChecksum: string;
		workspaceRevision: string;
		representationRevision: string;
		byteLength: number;
		dtype?: NumericalBufferDtypeV1;
		shape?: readonly number[];
		producerRevision?: string;
	};
	/** Real k-means/SOM keys for the candidates (0 is valid; missing/empty is refused). */
	somEntries?: SomTileSortEntryV1[];
	somAssignmentProvenance?: {
		candidateSnapshotRevision: string;
		ordinalMapChecksum: string;
		workspaceRevision: string;
		featureRevision: string;
		artifactSha256: string;
	};
	acePacket: KanbanAcePacketInputV1;
	rows: ReadonlyArray<PrefillRowV1>;
	ownedFilesByKey: Readonly<Record<string, ReadonlyArray<string>>>;
	workspaceRevision: string;
	postPatchExecutionEvent?: VitestExecutionEvent;
	/** Request label only. It cannot elevate proof stage without an independent execution owner. */
	proofMode?: 'FIXTURE' | 'LIVE';
	independentReviewAccepted?: boolean;
	/** Independent patch-check verification (verifyCheckReceiptV1 results read back from atlas_receipt_verifier_results_v1). */
	independentExecutionVerification?: IndependentExecutionVerificationInputV1;
	trustedAttemptReceipt?: {
		taskRevision: string;
		reportDirectory?: string;
	};
}): Promise<EndToEndBatchErrorFixFlowResultV1> {
	// Completion rules: fail closed with explicit, deterministic recommendations.
	const recommendations: string[] = [];
	const taskId = input.taskScope.taskId?.trim() ?? '';
	const admittedTaskIds = new Set(input.acePacket.ContextBlob.prefillTasks.map((t) => t.taskId));
	if (!input.taskScope.authenticated) {
		recommendations.push(`BLOCKED_TASK_NOT_CURRENT: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.BLOCKED_TASK_NOT_CURRENT}`);
	}
	if (!taskId) {
		recommendations.push(`MISSING_TASK_ID: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.MISSING_TASK_ID}`);
	} else if (!admittedTaskIds.has(taskId)) {
		recommendations.push(`AMBIGUOUS_TASK_ID: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.AMBIGUOUS_TASK_ID}`);
	}
	// Require the bytes and a matching descriptor. This proves content/identity consistency only;
	// descriptor input is not independent artifact readback and can never establish LIVE_PROVEN.
	const bufferView = input.ganBufferView;
	if (!bufferView) {
		recommendations.push(`MISSING_PAYLOAD_BUFFER: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.MISSING_PAYLOAD_BUFFER}`);
	}
	if (bufferView && bufferView.byteLength === 0) {
		recommendations.push(`MISSING_PAYLOAD_BUFFER: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.MISSING_PAYLOAD_BUFFER}`);
	}
	const bufferBytes = bufferView
		? new Uint8Array(bufferView.buffer, bufferView.byteOffset, bufferView.byteLength)
		: null;
	const bufferSha256 = bufferBytes
		? `sha256:${createHash('sha256').update(bufferBytes).digest('hex')}`
		: null;
	const bufferProvenance = input.ganBufferProvenance;
	const shapeAndDtypeMatch = (() => {
		if (!bufferProvenance || !bufferBytes) return false;
		if (bufferProvenance.producerRevision !== undefined &&
			bufferProvenance.producerRevision !== input.computeBridge.search.producerRevision) {
			return false;
		}
		if (bufferProvenance.dtype !== undefined || bufferProvenance.shape !== undefined) {
			if (!bufferProvenance.dtype || !bufferProvenance.shape || bufferProvenance.shape.length === 0) {
				return false;
			}
			const elemSize = DTYPE_BYTE_SIZE_V1[bufferProvenance.dtype];
			if (!elemSize) return false;
			let count = 1;
			for (const dim of bufferProvenance.shape) {
				if (!Number.isSafeInteger(dim) || dim <= 0) return false;
				count *= dim;
			}
			if (count * elemSize !== bufferBytes.byteLength) return false;
		}
		return true;
	})();
	const bufferProvenanceMatches = Boolean(
		bufferBytes && bufferSha256 && bufferProvenance && shapeAndDtypeMatch &&
		bufferProvenance.artifactSha256 === bufferSha256 &&
		bufferProvenance.byteLength === bufferBytes.byteLength &&
		bufferProvenance.candidateSnapshotRevision === input.computeBridge.search.ordinalMap.candidateSnapshotRevision &&
		bufferProvenance.ordinalMapChecksum === input.computeBridge.search.ordinalMap.ordinalMapChecksum &&
		bufferProvenance.workspaceRevision === input.workspaceRevision &&
		bufferProvenance.representationRevision === input.computeBridge.search.representationRevision
	);
	if (input.registeredChunkSpansByPacketKey) {
		const rangeCheck = verifyCanonicalChunkByteRangesV1(
			input.spansByPacketKey,
			input.registeredChunkSpansByPacketKey
		);
		if (!rangeCheck.valid) {
			recommendations.push(
				`SOURCE_READBACK_UNAVAILABLE: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.SOURCE_READBACK_UNAVAILABLE} (${rangeCheck.mismatches.join(',')})`
			);
		}
	}
	if (bufferBytes && bufferBytes.byteLength > 0 && !bufferProvenanceMatches) {
		recommendations.push(
			`GAN_BUFFER_PROVENANCE_MISSING_OR_MISMATCHED: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.GAN_BUFFER_PROVENANCE_MISSING_OR_MISMATCHED}`
		);
	}
	if (!input.somEntries || input.somEntries.length === 0) {
		recommendations.push(`MISSING_SOM_ASSIGNMENTS: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.MISSING_SOM_ASSIGNMENTS}`);
	}
	const somProvenance = input.somAssignmentProvenance;
	const somProvenanceMatches = Boolean(
		somProvenance &&
		somProvenance.candidateSnapshotRevision === input.computeBridge.search.ordinalMap.candidateSnapshotRevision &&
		somProvenance.ordinalMapChecksum === input.computeBridge.search.ordinalMap.ordinalMapChecksum &&
		somProvenance.workspaceRevision === input.workspaceRevision &&
		somProvenance.featureRevision === input.computeBridge.search.snapshot.featureRevision &&
		/^sha256:[a-f0-9]{64}$/.test(somProvenance.artifactSha256)
	);
	if (input.somEntries?.length && !somProvenanceMatches) {
		recommendations.push(
			`SOM_ASSIGNMENT_PROVENANCE_MISMATCH: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.SOM_ASSIGNMENT_PROVENANCE_MISMATCH}`
		);
	}
	if (recommendations.length > 0 || !bufferView || bufferView.byteLength === 0 || !bufferProvenanceMatches || !input.somEntries || !somProvenanceMatches) {
		return {
			schema: 'atlas.e2e-batch-error-fix-flow.v1',
			status: 'BLOCKED_COMPLETION_RULES',
			completionLifecycleState: deriveBatchCompletionLifecycleStateV1({
				status: 'BLOCKED_COMPLETION_RULES',
				authenticated: input.taskScope.authenticated,
				recommendations,
				executionVerified: false,
				dispatchReady: false
			}),
			proofStage: 'BLOCKED',
			recommendationSource: 'deterministic_blocker_table_v1',
			hmmPolicyStatus: 'NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS',
			hmmPolicyChallenger: null,
		executionVerification: { status: 'EXECUTION_UNVERIFIED', reasons: ['BLOCKED_BEFORE_VERIFICATION'] },
			bridgeResult: null,
			ganHook: null,
			evidenceBrief: null,
			dispatch: null,
			attemptReceiptAssessment: { verified: false, reason: 'BLOCKED_COMPLETION_RULES', receipt: null },
			recommendations,
			completionAllowed: false,
			canonicalAuthority: false,
			writesPerformed: false
		};
	}
	const somEntries = input.somEntries;
	const bridgeResult = executeSearchRuntimeWithComputeBridgeV1(input.computeBridge);

	const ganHook = await runGanValidationHookV1({
		lane: 'service',
		namespace: 'atlas',
		windowId: 'e2e-batch',
		workflowId: input.requestId,
		bufferView,
		requiredAlignmentBytes: input.ganBufferView ? 16 : 8,
		somEntries,
		symbolIds: bridgeResult.descriptors.map((d) => d.canonicalId),
		sourceRefs: bridgeResult.descriptors.map((d) => d.sourceRef)
	});

	if (bridgeResult.status !== 'DESCRIPTOR_VALIDATED' || ganHook.state === 'BLOCKED') {
		return {
			schema: 'atlas.e2e-batch-error-fix-flow.v1',
			status: 'BLOCKED_GATE_I_OR_GAN',
			completionLifecycleState: 'BLOCKED_NUMERICAL_ARTIFACT',
			proofStage: 'BLOCKED',
			recommendationSource: 'deterministic_blocker_table_v1',
			hmmPolicyStatus: 'NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS',
			hmmPolicyChallenger: null,
		executionVerification: { status: 'EXECUTION_UNVERIFIED', reasons: ['BLOCKED_BEFORE_VERIFICATION'] },
			bridgeResult,
			ganHook,
			evidenceBrief: null,
			dispatch: null,
			attemptReceiptAssessment: { verified: false, reason: 'GAN_VALIDATION_FAILED', receipt: null },
			recommendations: [`GAN_VALIDATION_FAILED: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.GAN_VALIDATION_FAILED}`],
			completionAllowed: false,
			canonicalAuthority: false,
			writesPerformed: false
		};
	}

	const evidenceBrief = buildComputeBridgeEvidenceBriefV1({
		bridgeResult,
		taskScope: input.taskScope,
		query: input.query,
		spansByPacketKey: input.spansByPacketKey
	});
	if (evidenceBrief.status !== 'PROPOSAL_ONLY') {
		return {
			schema: 'atlas.e2e-batch-error-fix-flow.v1',
			status: 'BLOCKED_EVIDENCE_BRIEF',
			completionLifecycleState: 'BLOCKED_SOURCE_READBACK',
			proofStage: 'DESCRIPTOR_VALIDATED',
			recommendationSource: 'deterministic_blocker_table_v1',
			hmmPolicyStatus: 'NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS',
			hmmPolicyChallenger: null,
		executionVerification: { status: 'EXECUTION_UNVERIFIED', reasons: ['BLOCKED_BEFORE_VERIFICATION'] },
			bridgeResult,
			ganHook,
			evidenceBrief,
			dispatch: null,
			attemptReceiptAssessment: { verified: false, reason: 'SOURCE_READBACK_UNAVAILABLE', receipt: null },
			recommendations: [`SOURCE_READBACK_UNAVAILABLE: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.SOURCE_READBACK_UNAVAILABLE}`],
			completionAllowed: false,
			canonicalAuthority: false,
			writesPerformed: false
		};
	}

	const dispatch = dispatchConflictFreeWorkboardBatchV1({
		requestId: input.requestId,
		executionId: input.executionId,
		acePacket: input.acePacket,
		rows: input.rows,
		ownedFilesByKey: input.ownedFilesByKey,
		workspaceRevision: input.workspaceRevision,
		postPatchExecutionEvent: input.postPatchExecutionEvent
	});

	let attemptReceiptAssessment: EndToEndBatchErrorFixFlowResultV1['attemptReceiptAssessment'] = {
		verified: false,
		reason: 'NO_TRUSTED_ATTEMPT_RECEIPT_SUPPLIED',
		receipt: null
	};
	if (input.trustedAttemptReceipt) {
		const { current } = await readTaskAttemptReceiptForRevision(
			[taskId],
			input.trustedAttemptReceipt.taskRevision,
			input.trustedAttemptReceipt.reportDirectory
		);
		if (
			current &&
			current.result === 'COMPLETED' &&
			current.missingPreconditions.length === 0 &&
			current.validationsPassed.length > 0
		) {
			attemptReceiptAssessment = {
				// TaskAttemptReceiptV1 is advisory bookkeeping, not independent execution proof.
				verified: false,
				reason: 'TASK_ATTEMPT_RECEIPT_ADVISORY_ONLY',
				receipt: current
			};
		} else {
			attemptReceiptAssessment = {
				verified: false,
				reason: current ? 'TRUSTED_ATTEMPT_RECEIPT_INCOMPLETE' : 'TRUSTED_ATTEMPT_RECEIPT_NOT_FOUND',
				receipt: current
			};
		}
	}

	// This function receives caller-supplied events and booleans; it cannot authenticate
	// the process that produced them or independently read source bytes. Never promote to PROVEN.
	const executionVerification = await verifyIndependentExecutionOutcomeV1(input.independentExecutionVerification);
	const executionVerified = executionVerification.status === 'EXECUTION_VERIFIED';

	// Source readback and live numerical execution still have no independent owner connected here, so the
	// stage can reach EXECUTION_VERIFIED at most. It never reaches FIXTURE_PROVEN/LIVE_PROVEN from this call.
	const proofStage: BatchFlowProofStageV1 = executionVerified ? 'EXECUTION_VERIFIED' : 'DESCRIPTOR_VALIDATED';

	const completionRecommendations: string[] = [];
	completionRecommendations.push(
		`SOURCE_READBACK_PROOF_OWNER_MISSING: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.SOURCE_READBACK_PROOF_OWNER_MISSING}`
	);
	if (!executionVerified) {
		completionRecommendations.push(
			`EXECUTION_RECEIPT_UNVERIFIED: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.EXECUTION_RECEIPT_UNVERIFIED} (${executionVerification.reasons.join(',')})`
		);
	}
	completionRecommendations.push(
		`LIVE_PROOF_OWNER_MISSING: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.LIVE_PROOF_OWNER_MISSING}`
	);
	if (input.independentReviewAccepted !== true) {
		completionRecommendations.push(
			`REVIEW_REQUIRED: ${DETERMINISTIC_BLOCKER_RECOMMENDATIONS_V1.REVIEW_REQUIRED}`
		);
	}

	// Execution verification alone is not acceptance. Source readback, live proof and review are still missing.
	const completionAllowed = false;

	return {
		schema: 'atlas.e2e-batch-error-fix-flow.v1',
		status: 'PROPOSAL_READY',
		completionLifecycleState: deriveBatchCompletionLifecycleStateV1({
			status: 'PROPOSAL_READY',
			authenticated: input.taskScope.authenticated,
			recommendations: completionRecommendations,
			executionVerified,
			dispatchReady: Boolean(dispatch)
		}),
		proofStage,
		recommendationSource: 'deterministic_blocker_table_v1',
		hmmPolicyStatus: 'NOT_EVALUATED_NO_VERIFIED_OBSERVATIONS',
		hmmPolicyChallenger: null,
		executionVerification,
		bridgeResult,
		ganHook,
		evidenceBrief,
		dispatch,
		attemptReceiptAssessment,
		...(completionRecommendations.length > 0 ? { recommendations: completionRecommendations } : {}),
		completionAllowed,
		canonicalAuthority: false,
		writesPerformed: false
	};
}
