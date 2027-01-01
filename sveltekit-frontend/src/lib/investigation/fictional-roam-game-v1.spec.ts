import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
	FICTIONAL_ROAM_FEATURES_V1,
	FICTIONAL_ROAM_WORLD_SHA256,
	fictionalRoamGraphV1,
	replayFictionalRoamV1
} from './fictional-roam-game-v1.js';

const ids = fictionalRoamGraphV1.nodes.map((n) => n.id);

describe('fictional roaming game', () => {
	it('pins the digest of the invented world', () => {
		const digest = createHash('sha256').update(JSON.stringify(FICTIONAL_ROAM_FEATURES_V1)).digest('hex');
		expect(FICTIONAL_ROAM_WORLD_SHA256).toBe(`sha256:${digest}`);
	});

	it('replays the same run from the same seed and moves', () => {
		const run = { seed: 42, actions: [{ type: 'wait' }, { type: 'search', nodeId: 'mill' }] };
		expect(replayFictionalRoamV1(run)).toEqual(replayFictionalRoamV1(run));
	});

	it('keeps belief normalised and rules out a searched empty place, for many seeds', () => {
		for (let seed = 0; seed < 200; seed++) {
			const state = replayFictionalRoamV1({
				seed,
				actions: [{ type: 'wait' }, { type: 'wait' }, { type: 'search', nodeId: ids[seed % ids.length]! }]
			});
			expect(Object.values(state.belief).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
			const last = state.reports.at(-1)!;
			expect(state.belief[last.nodeId]).toBe(last.kind === 'caught' ? 1 : 0);
		}
	});

	it('ignores moves after the character is caught', () => {
		const wins = ids.flatMap((nodeId) => {
			const state = replayFictionalRoamV1({ seed: 7, actions: [{ type: 'search', nodeId }, { type: 'wait' }] });
			return state.caught ? [state] : [];
		});
		expect(wins).toHaveLength(1);
		expect(wins[0]!.turn).toBe(1);
	});

	it('rejects unknown places and oversized runs', () => {
		expect(() => replayFictionalRoamV1({ seed: 1, actions: [{ type: 'search', nodeId: 'moon' }] })).toThrow();
		expect(() => replayFictionalRoamV1({ seed: 1, actions: Array(201).fill({ type: 'wait' }) })).toThrow();
	});
});
