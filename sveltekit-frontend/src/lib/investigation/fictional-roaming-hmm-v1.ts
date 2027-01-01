import { z } from 'zod';

export const fictionalRoamingInputV1Schema = z.object({
	worldId: z.string().min(1),
	locations: z.array(z.string().min(1)).min(2).max(128),
	transition: z.array(z.array(z.number().min(0).max(1))).min(2).max(128),
	belief: z.array(z.number().min(0).max(1)).min(2).max(128),
	emission: z.array(z.number().min(0).max(1)).min(2).max(128),
	seed: z.number().int().min(0).max(0xffffffff)
}).strict().superRefine((v, ctx) => {
	const n = v.locations.length;
	if (new Set(v.locations).size !== n || v.transition.length !== n || v.belief.length !== n || v.emission.length !== n) {
		ctx.addIssue({ code: 'custom', message: 'location, transition, belief and emission dimensions must agree' }); return;
	}
	for (const [i, row] of v.transition.entries()) if (row.length !== n || Math.abs(row.reduce((a, b) => a + b, 0) - 1) > 1e-6)
		ctx.addIssue({ code: 'custom', path: ['transition', i], message: 'each transition row must be stochastic' });
	if (Math.abs(v.belief.reduce((a, b) => a + b, 0) - 1) > 1e-6)
		ctx.addIssue({ code: 'custom', path: ['belief'], message: 'belief vector must sum to one' });
	if (!v.emission.some((likelihood) => likelihood > 0))
		ctx.addIssue({ code: 'custom', path: ['emission'], message: 'observation likelihoods must have positive total mass' });
});

export type FictionalRoamingInputV1 = z.input<typeof fictionalRoamingInputV1Schema>;

/** Draw a player-visible noisy location from a simulator-only true area. The HMM receives only the likelihood vector. */
export function sampleFictionalObservationV1(observationModel: number[][], trueAreaIndex: number, seed: number) {
	const n = observationModel.length;
	if (!Number.isInteger(trueAreaIndex) || trueAreaIndex < 0 || trueAreaIndex >= n ||
		!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || n < 2 || n > 128 ||
		observationModel.some((row) => row.length !== n || row.some((p) => !Number.isFinite(p) || p < 0 || p > 1) || Math.abs(row.reduce((a, b) => a + b, 0) - 1) > 1e-6)) {
		throw new Error('INVALID_OBSERVATION_MODEL');
	}
	const probabilities = observationModel[trueAreaIndex]!;
	const observationIndex = sampleFictionalTransitionV1(probabilities, seed);
	return { observationIndex, confidence: probabilities[observationIndex]! };
}

export function sampleFictionalTransitionV1(weights: number[], seed: number) {
	if (!weights.length || weights.some((x) => !Number.isFinite(x) || x < 0) || Math.abs(weights.reduce((a, b) => a + b, 0) - 1) > 1e-6)
		throw new Error('TRANSITION_WEIGHTS_MUST_SUM_TO_ONE');
	let state = seed >>> 0;
	state = (state + 0x6d2b79f5) >>> 0;
	let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	const draw = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	let sum = 0;
	for (let i = 0; i < weights.length; i++) { sum += weights[i]!; if (draw < sum) return i; }
	return weights.length - 1;
}

export function forecastFictionalMovementV1(input: { locations: string[]; transition: number[][]; startBelief: number[]; seed: number; trials?: number; horizon?: number }) {
	const n = input.locations.length, trials = input.trials ?? 256, horizon = input.horizon ?? 4;
	if (n < 2 || n > 128 || input.transition.length !== n || input.startBelief.length !== n ||
		input.startBelief.some((p) => !Number.isFinite(p) || p < 0 || p > 1) || Math.abs(input.startBelief.reduce((a, b) => a + b, 0) - 1) > 1e-6
		|| !Number.isInteger(trials) || trials < 1 || trials > 10000 || !Number.isInteger(horizon) || horizon < 1 || horizon > 64)
		throw new Error('INVALID_FORECAST_BOUNDS');
	if (input.transition.some((row) => row.length !== n || row.some((x) => !Number.isFinite(x) || x < 0) || Math.abs(row.reduce((a, b) => a + b, 0) - 1) > 1e-6))
		throw new Error('INVALID_TRANSITION_MATRIX');
	const counts = input.locations.map(() => 0);
	for (let trial = 0; trial < trials; trial++) {
		const seed = (input.seed + trial * (horizon + 1)) >>> 0;
		let current = sampleFictionalTransitionV1(input.startBelief, seed);
		for (let step = 0; step < horizon; step++) current = sampleFictionalTransitionV1(input.transition[current]!, (seed + step + 1) >>> 0);
		counts[current]++;
	}
	return { schema: 'atlas.fictional-roaming-monte-carlo.v1' as const, authority: 'SYNTHETIC_ONLY' as const,
		seed: input.seed, trials, horizon, probabilities: Object.fromEntries(input.locations.map((id, i) => [id, counts[i]! / trials])) };
}

export function stepFictionalRoamingHMMV1(input: FictionalRoamingInputV1) {
	const v = fictionalRoamingInputV1Schema.parse(input);
	const predicted = v.transition.map((_, j) => v.belief.reduce((sum, p, i) => sum + p * v.transition[i]![j]!, 0));
	const weighted = predicted.map((p, i) => p * v.emission[i]!);
	const total = weighted.reduce((a, b) => a + b, 0);
	if (!(total > 0)) throw new Error('OBSERVATION_HAS_ZERO_LIKELIHOOD');
	return { schema: 'atlas.fictional-roaming-hmm.v1' as const, authority: 'SYNTHETIC_ONLY' as const,
		worldId: v.worldId, seed: v.seed, predicted, posterior: weighted.map((x) => x / total),
		mostLikelyLocation: v.locations[weighted.indexOf(Math.max(...weighted))]! };
}
