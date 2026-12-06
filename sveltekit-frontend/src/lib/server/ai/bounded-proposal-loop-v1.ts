/**
 * Bounded self-prompting controller for contextual proposals (proposal-only).
 *
 * Pure decision function: it never calls a tool, never writes, and never executes an action.
 * The caller runs one retrieval/FSM/proposal stage per iteration, records the observation,
 * and asks this module whether another iteration is allowed. Stopping conditions are checked
 * in a fixed order so the outcome is deterministic. Learned scorers (MLP, GRU, HMM) may rank
 * candidates inside a stage, but they cannot override these conditions.
 */

export type ProposalLoopStopReason =
	| 'TIMEOUT'
	| 'TOOL_BUDGET_EXHAUSTED'
	| 'MISSING_SOURCE_AUTHORITY'
	| 'NO_ELIGIBLE_ACTIONS'
	| 'INSUFFICIENT_EVIDENCE'
	| 'REPEATED_STATE';

export interface ProposalLoopBudgetV1 {
	/** Maximum number of stages the caller may run (>= 1). */
	maxSteps: number;
	/** Wall-clock budget in milliseconds measured from loop start (> 0). */
	deadlineMs: number;
}

export interface ProposalLoopObservationV1 {
	/** Deterministic identity of the state after the stage (e.g. task id + revisions + eligible action ids). */
	stateKey: string;
	/** Number of FSM-eligible actions remaining after masking. */
	eligibleActionCount: number;
	/** Number of qualified evidence references available to ground a proposal. */
	evidenceCount: number;
	/** True only when the source/workspace authority for this stage was verified by its owner. */
	sourceAuthorityVerified: boolean;
}

export interface ProposalLoopInputV1 {
	budget: ProposalLoopBudgetV1;
	/** Stages already completed (0 before the first stage). */
	stepsCompleted: number;
	/** Milliseconds elapsed since loop start. */
	elapsedMs: number;
	/** State keys observed in earlier stages. */
	seenStateKeys: readonly string[];
	/** Observation from the most recent stage; null before the first stage. */
	latest: ProposalLoopObservationV1 | null;
}

export type ProposalLoopDecisionV1 =
	| { continue: true }
	| { continue: false; reason: ProposalLoopStopReason };

export class ProposalLoopInputErrorV1 extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ProposalLoopInputErrorV1';
	}
}

function assertBudget(budget: ProposalLoopBudgetV1): void {
	if (!Number.isInteger(budget.maxSteps) || budget.maxSteps < 1) {
		throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_MAX_STEPS_INVALID');
	}
	if (!Number.isFinite(budget.deadlineMs) || budget.deadlineMs <= 0) {
		throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_DEADLINE_INVALID');
	}
}

export function decideNextProposalLoopStepV1(input: ProposalLoopInputV1): ProposalLoopDecisionV1 {
	assertBudget(input.budget);
	if (!Number.isInteger(input.stepsCompleted) || input.stepsCompleted < 0) {
		throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_STEPS_INVALID');
	}
	if (!Number.isFinite(input.elapsedMs) || input.elapsedMs < 0) {
		throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_ELAPSED_INVALID');
	}
	if (input.latest) {
		const o = input.latest;
		if (!Number.isInteger(o.eligibleActionCount) || o.eligibleActionCount < 0) {
			throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_ELIGIBLE_COUNT_INVALID');
		}
		if (!Number.isInteger(o.evidenceCount) || o.evidenceCount < 0) {
			throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_EVIDENCE_COUNT_INVALID');
		}
		if (typeof o.stateKey !== 'string' || o.stateKey.length === 0) {
			throw new ProposalLoopInputErrorV1('PROPOSAL_LOOP_STATE_KEY_INVALID');
		}
	}

	// Fixed order: the first matching condition wins.
	if (input.elapsedMs >= input.budget.deadlineMs) return { continue: false, reason: 'TIMEOUT' };
	if (input.stepsCompleted >= input.budget.maxSteps) return { continue: false, reason: 'TOOL_BUDGET_EXHAUSTED' };
	if (input.latest) {
		if (!input.latest.sourceAuthorityVerified) return { continue: false, reason: 'MISSING_SOURCE_AUTHORITY' };
		if (input.latest.eligibleActionCount === 0) return { continue: false, reason: 'NO_ELIGIBLE_ACTIONS' };
		if (input.latest.evidenceCount === 0) return { continue: false, reason: 'INSUFFICIENT_EVIDENCE' };
		if (input.seenStateKeys.includes(input.latest.stateKey)) return { continue: false, reason: 'REPEATED_STATE' };
	}
	return { continue: true };
}
