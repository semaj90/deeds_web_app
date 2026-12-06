import { describe, it, expect, vi } from 'vitest';
import {
	maskedActionShares,
	legalActionsForState,
	scoreWithFsmMaskV1,
	stepFsmProposalV1,
	type ActionScorerV1,
} from './fsm-action-mask-v1.js';

describe('maskedActionShares', () => {
	it('fails closed for an unknown state', () => {
		expect(maskedActionShares('NOT_A_STATE', [{ actionId: 'AST_EXPAND', score: 1 }])).toEqual({
			status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'UNKNOWN_STATE',
		});
	});

	it('returns no allowed actions when the state has no legal action', () => {
		expect(maskedActionShares('TASK_BLOCKED', [{ actionId: 'AST_EXPAND', score: 1 }])).toEqual({
			status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_LEGAL_ACTION',
		});
	});

	it('excludes illegal actions from the distribution', () => {
		const r = maskedActionShares('RETRIEVAL_COMPLETE', [
			{ actionId: 'AST_EXPAND', score: 2 },
			{ actionId: 'DELETE_EVERYTHING', score: 100 },
		]);
		expect(r.status).toBe('OK');
		if (r.status === 'OK') expect(r.shares.map((s) => s.actionId)).toEqual(['AST_EXPAND']);
	});

	it('returns no allowed actions when every legal score is non-finite', () => {
		expect(maskedActionShares('RETRIEVAL_COMPLETE', [{ actionId: 'AST_EXPAND', score: Number.NaN }])).toEqual({
			status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_FINITE_SCORE',
		});
	});

	it('shares over legal actions sum to about one and are not confidence', () => {
		const r = maskedActionShares('RETRIEVAL_COMPLETE', [
			{ actionId: 'AST_EXPAND', score: 1 },
			{ actionId: 'BM25_SEARCH', score: 1 },
		]);
		expect(r.status).toBe('OK');
		if (r.status === 'OK') {
			expect(r.shares.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 3);
			expect(r.shares[0].share).toBeCloseTo(0.5, 3);
		}
	});

	it('is deterministic for tied scores', () => {
		const input = [{ actionId: 'BM25_SEARCH', score: 1 }, { actionId: 'AST_EXPAND', score: 1 }];
		expect(maskedActionShares('RETRIEVAL_COMPLETE', input)).toEqual(maskedActionShares('RETRIEVAL_COMPLETE', input));
	});

	it('exposes the legal action table for the retrieval state', () => {
		expect(legalActionsForState('RETRIEVAL_COMPLETE')).toEqual(['AST_EXPAND', 'BM25_SEARCH']);
	});
});

describe('scoreWithFsmMaskV1 (scorer swap seam)', () => {
	it('hands the scorer only legal actions and returns masked shares', () => {
		const scorer = vi.fn<ActionScorerV1>(({ legalActionIds }) => legalActionIds.map((actionId, i) => ({ actionId, score: i })));
		const result = scoreWithFsmMaskV1('RETRIEVAL_COMPLETE', scorer);
		expect(scorer).toHaveBeenCalledTimes(1);
		expect(scorer.mock.calls[0]![0].legalActionIds).toEqual([...legalActionsForState('RETRIEVAL_COMPLETE')]);
		expect(result.status).toBe('OK');
	});

	it('drops illegal actions even if a misbehaving scorer returns them', () => {
		const result = scoreWithFsmMaskV1('RETRIEVAL_COMPLETE', () => [
			{ actionId: 'APPLY_PATCH', score: 99 },
			{ actionId: 'AST_EXPAND', score: 1 },
		]);
		expect(result).toEqual({ status: 'OK', shares: [{ actionId: 'AST_EXPAND', share: 1 }] });
	});

	it('does not call the scorer for an unknown state or a state with no legal action', () => {
		const scorer = vi.fn<ActionScorerV1>(() => []);
		expect(scoreWithFsmMaskV1('NOPE', scorer)).toEqual({ status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'UNKNOWN_STATE' });
		expect(scoreWithFsmMaskV1('TASK_BLOCKED', scorer)).toEqual({ status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_LEGAL_ACTION' });
		expect(scorer).not.toHaveBeenCalled();
	});

	it('reports no finite score instead of fabricating shares', () => {
		expect(scoreWithFsmMaskV1('RETRIEVAL_COMPLETE', () => [{ actionId: 'AST_EXPAND', score: Number.NaN }]))
			.toEqual({ status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_FINITE_SCORE' });
	});

	it('lets a scorer failure propagate rather than defaulting', () => {
		expect(() => scoreWithFsmMaskV1('RETRIEVAL_COMPLETE', () => { throw new Error('scorer down'); })).toThrow('scorer down');
	});
});

describe('stepFsmProposalV1', () => {
	it('is legal only for allowed actions and never advances the state', () => {
		expect(stepFsmProposalV1('RETRIEVAL_COMPLETE', 'AST_EXPAND')).toEqual({ legal: true, nextState: null });
		expect(stepFsmProposalV1('RETRIEVAL_COMPLETE', 'APPLY_PATCH')).toEqual({ legal: false, nextState: null, reason: 'ACTION_NOT_LEGAL_IN_STATE' });
		expect(stepFsmProposalV1('TASK_BLOCKED', 'AST_EXPAND')).toEqual({ legal: false, nextState: null, reason: 'ACTION_NOT_LEGAL_IN_STATE' });
		expect(stepFsmProposalV1('NOPE', 'AST_EXPAND')).toEqual({ legal: false, nextState: null, reason: 'UNKNOWN_STATE' });
	});
});
