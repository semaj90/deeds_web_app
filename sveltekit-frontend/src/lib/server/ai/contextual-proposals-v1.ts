import { AGENTIC_ACTION_REGISTRY_V1_SEED } from '../atlas/agentic/agentic-action-registry-v1.js';
import { createHash } from 'node:crypto';
import {
	RecommendationQualificationSchema,
	type RecommendationProposalV1,
	type RecommendationQualification,
} from '../atlas/recommendation/recommendation-contract-v1.js';
import { isFsmActionState, legalActionsForState, type FsmActionState } from './fsm-action-mask-v1.js';

/**
 * ContextualProposalV1 — the single proposal contract for the contextual assistant.
 *
 * This module only FILTERS and RANKS candidates that were produced elsewhere by
 * authoritative owners (task descriptor, FSM legality mask, verified evidence refs).
 * It never invents candidates, never sets a probability, and never grants execution.
 *
 * - rank: ordering of candidates (1 = first). Deterministic: score desc, then actionId asc.
 * - relativeScoreShare: share of the eligible score mass. NOT a probability of success.
 * - confidence: calibrated probability. Always null until a calibration receipt exists.
 * - executionAllowed: always false here; authorization is decided separately.
 */

export const MAX_CONTEXTUAL_PROPOSALS = 4;

export function isParentAtlasAssistantRouteV1(route: string): boolean {
	return /^\/(?:admin\/(?:parents-atlas|atlas|gpu-evidence-graph|ast-topology|topology)|dashboard\/atlas-control-panel)(?:\/|$)/i.test(route);
}

export interface ProposalCandidateV1 {
	taskId: string | null;
	/** Stable identity of the retrieved candidate; never a caller-invented row ordinal. */
	candidateId: string;
	actionId: string;
	title: string;
	rationale: string;
	/** Raw unnormalized ranking signal from the scorer. Must be finite. */
	rawScore: number;
	/** Set by the deterministic FSM legality mask. Only eligible candidates are proposed. */
	eligible: boolean;
	/** Verifiable source references. A candidate with none is not grounded and is dropped. */
	evidenceRefs: string[];
	requiredTools: string[];
	prerequisites: string[];
	workspaceRevision: string | null;
	sourceRevision: string;
}

export interface ContextualProposalV1 {
	proposalId: string;
	taskId: string | null;
	candidateId: string;
	actionId: string;
	title: string;
	rationale: string;
	rank: number;
	relativeScoreShare: number | null;
	confidence: null;
	workspaceRevision: string | null;
	sourceRevision: string;
	evidenceRefs: string[];
	requiredTools: string[];
	prerequisites: string[];
	status: 'PROPOSAL_ONLY';
	executionAllowed: false;
	/**
	 * Merged-contract fields. The qualification type is owned by recommendation-contract-v1.ts.
	 * Omitted values persist as ADVISORY / null. QUALIFIED requires contextManifestChecksum.
	 */
	qualification?: RecommendationQualification;
	contextManifestChecksum?: string | null;
	rankerRevision?: string | null;
	/** Correlation and receipt links. Ids only; a receipt reference proves nothing by itself. */
	threadId?: string | null;
	turnId?: string | null;
	runId?: string | null;
	evidenceDigest?: string | null;
	receiptRef?: string | null;
}

export interface SearchRuntimeProposalPacketV1 {
	packetKey?: unknown;
	sourceRef?: unknown;
	identityStatus?: unknown;
	sourceRevision?: unknown;
	workspaceRevision?: unknown;
	score?: unknown;
	fusionScore?: unknown;
	title?: unknown;
	summary?: unknown;
	contentHash?: unknown;
}

const SHA256_RE = /^sha256:[a-f0-9]{64}$/;
const CODE_SOURCE_RE = /\.(?:[cm]?[jt]sx?|py|rs|go|cpp|h|hpp|cu|cuh)$/i;
const REVIEW_ONLY_ACTIONS = new Set(
	AGENTIC_ACTION_REGISTRY_V1_SEED
		.filter((entry) => entry.mutability === 'READ_ONLY' && entry.tool)
		.map((entry) => entry.actionId),
);

/**
 * Adapt SearchRuntime's already-fused candidates to proposal-only next steps.
 * Only canonical, revision-bound candidates with a real positive SearchRuntime
 * score are eligible. Projection aliases, stale/unqualified hits, and missing
 * revisions produce no proposal.
 */
export function buildContextualProposalsFromSearchPacketsV1(
	packets: readonly SearchRuntimeProposalPacketV1[],
	options: { taskId?: string | null; fsmState: FsmActionState },
): ContextualProposalV1[] {
	// Fail closed: an unknown or missing FSM state yields no proposals at all.
	if (!isFsmActionState(options?.fsmState)) return [];
	const legalActions = new Set(legalActionsForState(options.fsmState));
	const candidates: ProposalCandidateV1[] = [];
	const seenCandidateIds = new Set<string>();
	for (const packet of packets) {
		const candidateId = typeof packet.packetKey === 'string' ? packet.packetKey.trim() : '';
		const sourceRef = typeof packet.sourceRef === 'string' ? packet.sourceRef.trim() : '';
		const sourceRevision = typeof packet.sourceRevision === 'string' ? packet.sourceRevision : '';
		const workspaceRevision = typeof packet.workspaceRevision === 'string' ? packet.workspaceRevision : '';
		const score = typeof packet.score === 'number' ? packet.score : packet.fusionScore;
		if (packet.identityStatus !== 'canonical' || !candidateId || !sourceRef
			|| !SHA256_RE.test(sourceRevision) || !SHA256_RE.test(workspaceRevision)
			|| typeof score !== 'number' || !Number.isFinite(score) || score <= 0) continue;
		if (seenCandidateIds.has(candidateId)) continue;

		const codeSource = CODE_SOURCE_RE.test(sourceRef);
		const actionId = codeSource ? 'AST_EXPAND' : 'BM25_SEARCH';
		// This proposes only existing read-only capabilities; it is not execution authority.
		if (!REVIEW_ONLY_ACTIONS.has(actionId)) continue;
		// FSM legality filter: an action the current state does not allow is never proposed.
		if (!legalActions.has(actionId)) continue;
		seenCandidateIds.add(candidateId);
		const title = typeof packet.title === 'string' && packet.title.trim()
			? packet.title.trim().slice(0, 160)
			: sourceRef;
		candidates.push({
			taskId: options.taskId ?? null,
			candidateId,
			actionId,
			title: `${codeSource ? 'Inspect source' : 'Review document'}: ${title}`,
			rationale: 'SearchRuntime returned this canonical candidate with matching source and workspace revisions.',
			rawScore: score,
			eligible: true,
			evidenceRefs: [sourceRef],
			requiredTools: [codeSource ? 'ast-grep' : 'postgres-fts'],
			prerequisites: [`sourceRevision=${sourceRevision}`, `workspaceRevision=${workspaceRevision}`],
			workspaceRevision,
			sourceRevision,
		});
	}
	return buildContextualProposalsV1(candidates);
}

function isGrounded(c: ProposalCandidateV1): boolean {
	return c.evidenceRefs.some((ref) => typeof ref === 'string' && ref.trim().length > 0);
}

/**
 * Build zero to four proposals from candidates. Returns [] when nothing is eligible and grounded.
 * Pure: same input always yields the same output and order.
 */
export function buildContextualProposalsV1(candidates: ProposalCandidateV1[]): ContextualProposalV1[] {
	const eligible = candidates
		.filter((c) => c.eligible === true && isGrounded(c) && Number.isFinite(c.rawScore) && c.rawScore >= 0)
		.slice()
		.sort((a, b) => (b.rawScore - a.rawScore) || (a.actionId < b.actionId ? -1 : a.actionId > b.actionId ? 1 : 0))
		.slice(0, MAX_CONTEXTUAL_PROPOSALS);

	if (eligible.length === 0) return [];

	const total = eligible.reduce((sum, c) => sum + c.rawScore, 0);
	return eligible.map((c, i) => ({
		proposalId: `${c.taskId ?? 'no-task'}:${c.actionId}:${c.candidateId}`,
		taskId: c.taskId,
		candidateId: c.candidateId,
		actionId: c.actionId,
		title: c.title,
		rationale: c.rationale,
		rank: i + 1,
		relativeScoreShare: total > 0 ? Math.round((c.rawScore / total) * 10000) / 10000 : null,
		confidence: null,
		workspaceRevision: c.workspaceRevision,
		sourceRevision: c.sourceRevision,
		evidenceRefs: [...c.evidenceRefs],
		requiredTools: [...c.requiredTools],
		prerequisites: [...c.prerequisites],
		status: 'PROPOSAL_ONLY',
		executionAllowed: false,
	}));
}

/** Database row shape for contextual_proposals (drizzle/manual/20261206_contextual_proposals_v1.sql). */
export interface ContextualProposalRowV1 {
	proposal_id: string;
	task_id: string | null;
	candidate_id: string;
	action_id: string;
	title: string;
	rationale: string;
	rank: number;
	relative_score_share: number | null;
	confidence: null;
	workspace_revision: string | null;
	source_revision: string;
	evidence_refs: string[];
	required_tools: string[];
	prerequisites: string[];
	status: 'PROPOSAL_ONLY';
	execution_allowed: false;
	qualification: RecommendationQualification;
	context_manifest_checksum: string | null;
	ranker_revision: string | null;
	thread_id: string | null;
	turn_id: string | null;
	run_id: string | null;
	evidence_digest: string | null;
	receipt_ref: string | null;
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const REVISION_RE = /^sha256:[a-f0-9]{64}$/;

/**
 * Map a proposal to its row, refusing anything the table would also refuse.
 * Pure: no database access. The insert belongs to the route or caller that owns the transaction.
 */
export function toContextualProposalRowV1(p: ContextualProposalV1): ContextualProposalRowV1 {
	if (p.status !== 'PROPOSAL_ONLY') throw new Error('PROPOSAL_STATUS_INVALID');
	if (p.executionAllowed !== false) throw new Error('PROPOSAL_EXECUTION_NOT_ALLOWED');
	if (p.confidence !== null) throw new Error('PROPOSAL_CONFIDENCE_MUST_BE_NULL');
	if (!p.proposalId || !p.candidateId || !p.actionId) throw new Error('PROPOSAL_IDENTITY_REQUIRED');
	if (!Number.isInteger(p.rank) || p.rank < 1) throw new Error('PROPOSAL_RANK_INVALID');
	if (p.relativeScoreShare !== null && !(p.relativeScoreShare >= 0 && p.relativeScoreShare <= 1)) {
		throw new Error('PROPOSAL_SHARE_OUT_OF_RANGE');
	}
	if (!REVISION_RE.test(p.sourceRevision)) throw new Error('PROPOSAL_SOURCE_REVISION_INVALID');
	if (p.workspaceRevision !== null && !REVISION_RE.test(p.workspaceRevision)) {
		throw new Error('PROPOSAL_WORKSPACE_REVISION_INVALID');
	}
	if (p.evidenceRefs.length === 0 || p.evidenceRefs.some((r) => !r || !r.trim())) {
		throw new Error('PROPOSAL_EVIDENCE_REQUIRED');
	}
	const qualification = RecommendationQualificationSchema.safeParse(p.qualification ?? 'ADVISORY');
	if (!qualification.success) throw new Error('PROPOSAL_QUALIFICATION_INVALID');
	const manifest = p.contextManifestChecksum ?? null;
	if (manifest !== null && !HEX64_RE.test(manifest)) throw new Error('PROPOSAL_MANIFEST_CHECKSUM_INVALID');
	if (qualification.data === 'QUALIFIED' && manifest === null) {
		throw new Error('PROPOSAL_QUALIFIED_REQUIRES_MANIFEST_CHECKSUM');
	}
	const digest = p.evidenceDigest ?? null;
	if (digest !== null && !HEX64_RE.test(digest)) throw new Error('PROPOSAL_EVIDENCE_DIGEST_INVALID');
	return {
		proposal_id: p.proposalId,
		task_id: p.taskId,
		candidate_id: p.candidateId,
		action_id: p.actionId,
		title: p.title,
		rationale: p.rationale,
		rank: p.rank,
		relative_score_share: p.relativeScoreShare,
		confidence: null,
		workspace_revision: p.workspaceRevision,
		source_revision: p.sourceRevision,
		evidence_refs: [...p.evidenceRefs],
		required_tools: [...p.requiredTools],
		prerequisites: [...p.prerequisites],
		status: 'PROPOSAL_ONLY',
		execution_allowed: false,
		qualification: qualification.data,
		context_manifest_checksum: manifest,
		ranker_revision: p.rankerRevision ?? null,
		thread_id: p.threadId ?? null,
		turn_id: p.turnId ?? null,
		run_id: p.runId ?? null,
		evidence_digest: digest,
		receipt_ref: p.receiptRef ?? null,
	};
}

export interface RecommendationToContextualContextV1 {
	taskId: string | null;
	rank: number;
	relativeScoreShare: number | null;
	workspaceRevision: string | null;
	threadId?: string | null;
	turnId?: string | null;
	runId?: string | null;
	evidenceDigest?: string | null;
	receiptRef?: string | null;
}

/**
 * Adapter from the older RecommendationProposalV1 (already validated by its own schema) to the one
 * persisted proposal shape. Pure. Nothing is invented: the recommendation's own qualification, manifest
 * checksum and ranker revision carry over; confidence stays null and execution stays disallowed.
 * The caller supplies placement (task, rank, share) because a single recommendation does not know them.
 */
export function contextualProposalFromRecommendationV1(
	rec: RecommendationProposalV1,
	ctx: RecommendationToContextualContextV1
): ContextualProposalV1 {
	return {
		proposalId: `${ctx.taskId ?? 'no-task'}:${rec.proposal.kind}:${rec.candidate.canonicalId}`,
		taskId: ctx.taskId,
		candidateId: rec.candidate.canonicalId,
		actionId: `${rec.proposal.kind}:${rec.proposal.action}`,
		title: rec.proposal.action,
		rationale: rec.proposal.rationale,
		rank: ctx.rank,
		relativeScoreShare: ctx.relativeScoreShare,
		confidence: null,
		workspaceRevision: ctx.workspaceRevision,
		sourceRevision: rec.candidate.sourceRevision,
		evidenceRefs: [...rec.evidenceRefs],
		requiredTools: [],
		prerequisites: [],
		status: 'PROPOSAL_ONLY',
		executionAllowed: false,
		qualification: rec.qualification,
		contextManifestChecksum: rec.contextManifestChecksum,
		rankerRevision: rec.rankerRevision,
		threadId: ctx.threadId ?? null,
		turnId: ctx.turnId ?? null,
		runId: ctx.runId ?? null,
		evidenceDigest: ctx.evidenceDigest ?? null,
		receiptRef: ctx.receiptRef ?? null,
	};
}

/**
 * Insert seam for contextual_proposals. The caller owns the transaction: pass a transaction-bound
 * executor so the insert commits or rolls back with the caller's work. This module never opens one.
 */
export interface ContextualProposalWriterDepsV1 {
	insertRows(rows: ContextualProposalRowV1[]): Promise<void>;
}

export class ContextualProposalWriteErrorV1 extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ContextualProposalWriteErrorV1';
	}
}

/**
 * Persist proposal-only rows. The whole batch is validated before any insert, so one invalid
 * proposal writes nothing. Plain insert, not an upsert: a duplicate proposal_id fails closed.
 * Writes only contextual_proposals; it never touches kanban_tasks or atlas_agent_action_events.
 */
export async function persistContextualProposalsV1(
	proposals: readonly ContextualProposalV1[],
	deps: ContextualProposalWriterDepsV1
): Promise<{ written: number; proposalIds: string[] }> {
	if (proposals.length === 0) return { written: 0, proposalIds: [] };
	if (proposals.length > MAX_CONTEXTUAL_PROPOSALS) {
		throw new ContextualProposalWriteErrorV1('PROPOSAL_BATCH_TOO_LARGE');
	}
	const rows = proposals.map((p) => toContextualProposalRowV1(p));
	const proposalIds = rows.map((r) => r.proposal_id);
	if (new Set(proposalIds).size !== proposalIds.length) {
		throw new ContextualProposalWriteErrorV1('PROPOSAL_DUPLICATE_ID');
	}
	await deps.insertRows(rows);
	return { written: rows.length, proposalIds };
}

/** One entry of `openspec:workboard_recommend` data.ready (only the fields this adapter reads). */
export interface WorkboardReadyTaskV1 {
	stableKey: string;
	changeId: string;
	title: string;
	blockerKey?: string | null;
	blockerClass?: string;
	fileRefs: readonly string[];
	/** Set by withTaskDocumentFallbackV1 when the only evidence is the change's own tasks.md. */
	groundedOn?: 'FILE_REFS' | 'TASK_DOCUMENT';
}

const CHANGE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/**
 * For ready tasks that carry no file refs, ground them on the change's own task document
 * (`openspec/changes/<changeId>/tasks.md`). The proposal is then about the task text, not about the code
 * it touches, and says so. Pure: it only adds a ref; the resolver still has to prove its revision, and a
 * change id that is not a plain folder name gets no fallback.
 */
export function withTaskDocumentFallbackV1(tasks: readonly WorkboardReadyTaskV1[]): WorkboardReadyTaskV1[] {
	return tasks.map((t) => {
		if (Array.isArray(t?.fileRefs) && t.fileRefs.length > 0) return { ...t, groundedOn: 'FILE_REFS' as const };
		if (!t || typeof t.changeId !== 'string' || !CHANGE_ID_RE.test(t.changeId)) return t;
		return { ...t, fileRefs: [`openspec/changes/${t.changeId}/tasks.md`], groundedOn: 'TASK_DOCUMENT' as const };
	});
}

export type WorkboardDropReasonV1 = 'TASK_INVALID' | 'NO_FILE_REFS' | 'NO_SOURCE_REVISION' | 'OVER_LIMIT';

export interface WorkboardProposalContextV1 {
	/**
	 * Resolves the exact-bytes source revision (`sha256:<64 hex>`) for one file ref, or null when it cannot
	 * be proven. Injected so this module stays pure; a null drops the ref and never falls back to a guess.
	 */
	sourceRevisionFor(fileRef: string): string | null;
	workspaceRevision?: string | null;
	threadId?: string | null;
	turnId?: string | null;
	runId?: string | null;
}

export const WORKBOARD_RANKER_REVISION_V1 = 'openspec-workboard-order-v1';

/**
 * Adapter from the OpenSpec workboard's ready list to proposal-only review items. Pure.
 * - rank is the board's own order; there is no model score, so relativeScoreShare is null and the
 *   ranker revision names the board order rather than a learned ranker.
 * - qualification is ADVISORY with no manifest checksum, so this path does not depend on Graphify.
 * - A task is kept only if at least one file ref has a provable source revision; evidence is the refs
 *   that resolved plus the task's own OpenSpec reference, and evidenceDigest hashes the ref@revision pairs.
 * - taskId is the task's stableKey (the same key TaskAttemptReceiptV1 uses as logicalTaskKey).
 */
export function buildProposalsFromWorkboardTasksV1(
	tasks: readonly WorkboardReadyTaskV1[],
	ctx: WorkboardProposalContextV1
): { proposals: ContextualProposalV1[]; dropped: Array<{ stableKey: string; reason: WorkboardDropReasonV1 }> } {
	const proposals: ContextualProposalV1[] = [];
	const dropped: Array<{ stableKey: string; reason: WorkboardDropReasonV1 }> = [];
	const seen = new Set<string>();
	for (const t of tasks) {
		const key = typeof t?.stableKey === 'string' ? t.stableKey : '';
		if (!key || !t.changeId || !t.title || !Array.isArray(t.fileRefs) || seen.has(key)) {
			dropped.push({ stableKey: key, reason: 'TASK_INVALID' });
			continue;
		}
		seen.add(key);
		if (proposals.length >= MAX_CONTEXTUAL_PROPOSALS) {
			dropped.push({ stableKey: key, reason: 'OVER_LIMIT' });
			continue;
		}
		if (t.fileRefs.length === 0) {
			dropped.push({ stableKey: key, reason: 'NO_FILE_REFS' });
			continue;
		}
		const resolved: Array<{ ref: string; revision: string }> = [];
		for (const ref of t.fileRefs) {
			const revision = ctx.sourceRevisionFor(ref);
			if (revision !== null && REVISION_RE.test(revision)) resolved.push({ ref, revision });
		}
		if (resolved.length === 0) {
			dropped.push({ stableKey: key, reason: 'NO_SOURCE_REVISION' });
			continue;
		}
		const evidenceDigest = createHash('sha256')
			.update(resolved.map((r) => `${r.ref}|${r.revision}`).sort().join('\n'), 'utf8')
			.digest('hex');
		proposals.push({
			proposalId: `${key}:OPENSPEC_TASK_REVIEW:${t.changeId}`,
			taskId: key,
			candidateId: `${t.changeId}:${key}`,
			actionId: 'OPENSPEC_TASK_REVIEW',
			title: t.title,
			rationale: `Ready on the OpenSpec workboard (${t.changeId}); blocker class ${t.blockerClass ?? 'UNKNOWN'}. Board order, not a model score.${t.groundedOn === 'TASK_DOCUMENT' ? ' Grounded on the change task document only, not on code.' : ''}`,
			rank: proposals.length + 1,
			relativeScoreShare: null,
			confidence: null,
			workspaceRevision: ctx.workspaceRevision ?? null,
			sourceRevision: resolved[0]!.revision,
			evidenceRefs: [`openspec:${t.changeId}#${key}`, ...resolved.map((r) => r.ref)],
			requiredTools: [],
			prerequisites: t.blockerKey ? [t.blockerKey] : [],
			status: 'PROPOSAL_ONLY',
			executionAllowed: false,
			qualification: 'ADVISORY',
			contextManifestChecksum: null,
			rankerRevision: WORKBOARD_RANKER_REVISION_V1,
			threadId: ctx.threadId ?? null,
			turnId: ctx.turnId ?? null,
			runId: ctx.runId ?? null,
			evidenceDigest,
			receiptRef: null,
		});
	}
	return { proposals, dropped };
}

/** Minimal shape of a Drizzle db or transaction that can insert. */
export interface ProposalInsertExecutorV1 {
	insert(table: unknown): { values(values: unknown): PromiseLike<unknown> };
}

/**
 * Drizzle-backed insert seam. The table is imported lazily so this module stays importable
 * (and testable) without a database. numeric(7,4) takes a string in Drizzle.
 */
export function drizzleContextualProposalWriterDepsV1(
	executor: ProposalInsertExecutorV1
): ContextualProposalWriterDepsV1 {
	return {
		async insertRows(rows) {
			const { contextualProposals } = await import('$lib/server/db/schema-postgres.js');
			await executor.insert(contextualProposals).values(
				rows.map((r) => ({
					proposalId: r.proposal_id,
					taskId: r.task_id,
					candidateId: r.candidate_id,
					actionId: r.action_id,
					title: r.title,
					rationale: r.rationale,
					rank: r.rank,
					relativeScoreShare: r.relative_score_share === null ? null : r.relative_score_share.toFixed(4),
					confidence: null,
					workspaceRevision: r.workspace_revision,
					sourceRevision: r.source_revision,
					evidenceRefs: r.evidence_refs,
					requiredTools: r.required_tools,
					prerequisites: r.prerequisites,
					status: 'PROPOSAL_ONLY' as const,
					executionAllowed: false as const,
					qualification: r.qualification,
					contextManifestChecksum: r.context_manifest_checksum,
					rankerRevision: r.ranker_revision,
					threadId: r.thread_id,
					turnId: r.turn_id,
					runId: r.run_id,
					evidenceDigest: r.evidence_digest,
					receiptRef: r.receipt_ref,
				}))
			);
		},
	};
}
