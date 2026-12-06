import { describe, it, expect } from 'vitest';
import {
	decideNextProposalLoopStepV1,
	ProposalLoopInputErrorV1,
	type ProposalLoopInputV1,
} from './bounded-proposal-loop-v1.js';

const budget = { maxSteps: 4, deadlineMs: 5000 };
const good = { stateKey: 's1', eligibleActionCount: 2, evidenceCount: 3, sourceAuthorityVerified: true };
const base = (over: Partial<ProposalLoopInputV1> = {}): ProposalLoopInputV1 => ({
	budget, stepsCompleted: 1, elapsedMs: 100, seenStateKeys: [], latest: good, ...over,
});

describe('decideNextProposalLoopStepV1', () => {
	it('allows another stage when every condition holds', () => {
		expect(decideNextProposalLoopStepV1(base())).toEqual({ continue: true });
	});

	it('allows the first stage before any observation exists', () => {
		expect(decideNextProposalLoopStepV1(base({ stepsCompleted: 0, latest: null }))).toEqual({ continue: true });
	});

	it('stops on timeout, tool budget, missing authority, no eligible actions, no evidence, and repeated state', () => {
		expect(decideNextProposalLoopStepV1(base({ elapsedMs: 5000 }))).toEqual({ continue: false, reason: 'TIMEOUT' });
		expect(decideNextProposalLoopStepV1(base({ stepsCompleted: 4 }))).toEqual({ continue: false, reason: 'TOOL_BUDGET_EXHAUSTED' });
		expect(decideNextProposalLoopStepV1(base({ latest: { ...good, sourceAuthorityVerified: false } })))
			.toEqual({ continue: false, reason: 'MISSING_SOURCE_AUTHORITY' });
		expect(decideNextProposalLoopStepV1(base({ latest: { ...good, eligibleActionCount: 0 } })))
			.toEqual({ continue: false, reason: 'NO_ELIGIBLE_ACTIONS' });
		expect(decideNextProposalLoopStepV1(base({ latest: { ...good, evidenceCount: 0 } })))
			.toEqual({ continue: false, reason: 'INSUFFICIENT_EVIDENCE' });
		expect(decideNextProposalLoopStepV1(base({ seenStateKeys: ['s1'] })))
			.toEqual({ continue: false, reason: 'REPEATED_STATE' });
	});

	it('applies the stopping conditions in a fixed order', () => {
		// Timeout outranks everything else.
		expect(decideNextProposalLoopStepV1(base({ elapsedMs: 9999, stepsCompleted: 9, latest: { ...good, sourceAuthorityVerified: false } })))
			.toEqual({ continue: false, reason: 'TIMEOUT' });
		// Budget outranks authority.
		expect(decideNextProposalLoopStepV1(base({ stepsCompleted: 4, latest: { ...good, sourceAuthorityVerified: false } })))
			.toEqual({ continue: false, reason: 'TOOL_BUDGET_EXHAUSTED' });
	});

	it('is deterministic for repeated identical input', () => {
		const input = base({ seenStateKeys: ['x'] });
		expect(decideNextProposalLoopStepV1(input)).toEqual(decideNextProposalLoopStepV1(input));
	});

	it('fails closed on invalid budgets and counters instead of continuing', () => {
		expect(() => decideNextProposalLoopStepV1(base({ budget: { maxSteps: 0, deadlineMs: 1 } })))
			.toThrow(ProposalLoopInputErrorV1);
		expect(() => decideNextProposalLoopStepV1(base({ budget: { maxSteps: 2, deadlineMs: Number.NaN } })))
			.toThrow('PROPOSAL_LOOP_DEADLINE_INVALID');
		expect(() => decideNextProposalLoopStepV1(base({ stepsCompleted: -1 }))).toThrow('PROPOSAL_LOOP_STEPS_INVALID');
		expect(() => decideNextProposalLoopStepV1(base({ latest: { ...good, eligibleActionCount: 1.5 } })))
			.toThrow('PROPOSAL_LOOP_ELIGIBLE_COUNT_INVALID');
		expect(() => decideNextProposalLoopStepV1(base({ latest: { ...good, stateKey: '' } })))
			.toThrow('PROPOSAL_LOOP_STATE_KEY_INVALID');
	});
});
