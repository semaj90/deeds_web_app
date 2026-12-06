/**
 * Deterministic FSM legality mask for proposal actions.
 *
 * Legality comes from a fixed table, not from a learned model. Scores come from a
 * scorer, and the mask is applied before the softmax:
 *   z_i = score_i if action_i is legal in the current state, else -infinity
 *   share_i = exp(z_i) / sum_j exp(z_j)
 * A share is a relative preference among legal actions. It is NOT a probability of success.
 * If nothing is legal, or the state is unknown, the result is NO_ALLOWED_FSM_ACTIONS.
 */

export const FSM_ACTION_STATES = ['RETRIEVAL_COMPLETE', 'TASK_BLOCKED'] as const;
export type FsmActionState = (typeof FSM_ACTION_STATES)[number];

const LEGAL_ACTIONS: Readonly<Record<FsmActionState, readonly string[]>> = {
	RETRIEVAL_COMPLETE: ['AST_EXPAND', 'BM25_SEARCH'],
	TASK_BLOCKED: [],
};

export interface ScoredAction {
	actionId: string;
	score: number;
}

export type FsmMaskResult =
	| { status: 'OK'; shares: Array<{ actionId: string; share: number }> }
	| { status: 'NO_ALLOWED_FSM_ACTIONS'; reason: 'UNKNOWN_STATE' | 'NO_LEGAL_ACTION' | 'NO_FINITE_SCORE' };

export function isFsmActionState(value: unknown): value is FsmActionState {
	return typeof value === 'string' && (FSM_ACTION_STATES as readonly string[]).includes(value);
}

export function legalActionsForState(state: FsmActionState): readonly string[] {
	return LEGAL_ACTIONS[state];
}

export function maskedActionShares(state: unknown, scored: readonly ScoredAction[]): FsmMaskResult {
	if (!isFsmActionState(state)) return { status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'UNKNOWN_STATE' };
	const legal = new Set(LEGAL_ACTIONS[state]);
	if (legal.size === 0) return { status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_LEGAL_ACTION' };

	const eligible = scored
		.filter((s) => legal.has(s.actionId) && Number.isFinite(s.score))
		.slice()
		.sort((a, b) => (b.score - a.score) || (a.actionId < b.actionId ? -1 : a.actionId > b.actionId ? 1 : 0));
	if (eligible.length === 0) return { status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_FINITE_SCORE' };

	const max = eligible[0].score;
	const exps = eligible.map((s) => Math.exp(s.score - max));
	const total = exps.reduce((sum, e) => sum + e, 0);
	return {
		status: 'OK',
		shares: eligible.map((s, i) => ({ actionId: s.actionId, share: Math.round((exps[i] / total) * 10000) / 10000 })),
	};
}

/**
 * Swap seam for scorers (a deterministic rule table today, a learned ranker later).
 *
 * The scorer is handed ONLY the actions the FSM already allows, so a learned model never scores
 * an illegal action, and its output is masked again by maskedActionShares. Legality stays here;
 * the scorer only ranks inside the mask. An exception from the scorer propagates: no proposals
 * are produced and nothing is silently defaulted.
 */
export type ActionScorerV1 = (input: {
	state: FsmActionState;
	legalActionIds: readonly string[];
}) => readonly ScoredAction[];

export function scoreWithFsmMaskV1(state: unknown, scorer: ActionScorerV1): FsmMaskResult {
	if (!isFsmActionState(state)) return { status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'UNKNOWN_STATE' };
	const legalActionIds = legalActionsForState(state);
	if (legalActionIds.length === 0) return { status: 'NO_ALLOWED_FSM_ACTIONS', reason: 'NO_LEGAL_ACTION' };
	return maskedActionShares(state, scorer({ state, legalActionIds: [...legalActionIds] }));
}

export type FsmProposalStepV1 =
	| { legal: true; nextState: null }
	| { legal: false; nextState: null; reason: 'UNKNOWN_STATE' | 'ACTION_NOT_LEGAL_IN_STATE' };

/**
 * Whether one action is legal in a state. nextState is always null: a proposal never executes,
 * so it never advances the FSM. A transition table belongs with the future execution owner.
 */
export function stepFsmProposalV1(state: unknown, actionId: string): FsmProposalStepV1 {
	if (!isFsmActionState(state)) return { legal: false, nextState: null, reason: 'UNKNOWN_STATE' };
	return legalActionsForState(state).includes(actionId)
		? { legal: true, nextState: null }
		: { legal: false, nextState: null, reason: 'ACTION_NOT_LEGAL_IN_STATE' };
}
