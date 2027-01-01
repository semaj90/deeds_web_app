// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { forecastFictionalMovementV1, sampleFictionalObservationV1, sampleFictionalTransitionV1, stepFictionalRoamingHMMV1 } from './fictional-roaming-hmm-v1.js';

const input = { worldId: 'johto-demo', locations: ['town', 'route'], transition: [[0.2, 0.8], [0.5, 0.5]],
	belief: [1, 0], emission: [0.1, 0.9], seed: 7 };
describe('fictional roaming HMM v1', () => {
	it('predicts then conditions a normalized state belief on a synthetic clue', () => {
		const r = stepFictionalRoamingHMMV1(input);
		expect(r.authority).toBe('SYNTHETIC_ONLY');
		expect(r.predicted).toEqual([0.2, 0.8]);
		expect(r.posterior[0]).toBeCloseTo(0.02702702702702703, 14);
		 expect(r.posterior[1]).toBeCloseTo(0.972972972972973, 14);
		expect(r.mostLikelyLocation).toBe('route');
	});
	it('rejects malformed transition dimensions and non-stochastic rows', () => {
		expect(() => stepFictionalRoamingHMMV1({ ...input, transition: [[1], [0, 1]] })).toThrow();
		expect(() => stepFictionalRoamingHMMV1({ ...input, transition: [[0.5, 0.5], [0.5, 0.4]] })).toThrow();
		expect(() => stepFictionalRoamingHMMV1({ ...input, emission: [0, 0] })).toThrow();
	});
	it('replays a seeded synthetic movement deterministically', () => {
		expect(sampleFictionalTransitionV1([0.2, 0.8], 17)).toBe(sampleFictionalTransitionV1([0.2, 0.8], 17));
		expect(() => sampleFictionalTransitionV1([0.2, 0.2], 17)).toThrow('TRANSITION_WEIGHTS_MUST_SUM_TO_ONE');
	});
	it('samples a separate noisy observation and rejects invalid observation models', () => {
		const model = [[0.8, 0.2], [0.25, 0.75]];
		const a = sampleFictionalObservationV1(model, 0, 17);
		expect(a).toEqual(sampleFictionalObservationV1(model, 0, 17));
		expect([0, 1]).toContain(a.observationIndex);
		expect(a.confidence).toBe(model[0]![a.observationIndex]);
		expect(() => sampleFictionalObservationV1([[1, 0], [0.4, 0.4]], 0, 17)).toThrow('INVALID_OBSERVATION_MODEL');
	});
	it('returns a deterministic bounded Monte Carlo forecast', () => {
		const forecast = () => forecastFictionalMovementV1({ locations: input.locations, transition: input.transition, startBelief: input.belief, seed: 17, trials: 64, horizon: 3 });
		expect(forecast()).toEqual(forecast());
		expect(Object.values(forecast().probabilities).reduce((a, b) => a + b, 0)).toBe(1);
		expect(() => forecastFictionalMovementV1({ locations: input.locations, transition: input.transition, startBelief: input.belief, seed: 17, horizon: 100 })).toThrow('INVALID_FORECAST_BOUNDS');
	});
});
