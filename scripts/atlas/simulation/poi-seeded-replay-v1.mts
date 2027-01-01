/** Replay fictional character movement and clue updates from a bounded JSON fixture. No case data. */
import fs from 'node:fs';
import { z } from 'zod';
import { forecastFictionalMovementV1, sampleFictionalObservationV1, sampleFictionalTransitionV1, stepFictionalRoamingHMMV1 } from '../../../sveltekit-frontend/src/lib/investigation/fictional-roaming-hmm-v1.js';

const schema = z.object({ worldId: z.string().min(1), locations: z.array(z.string().min(1)).min(2).max(128),
	transition: z.array(z.array(z.number().min(0).max(1))).min(2).max(128), startLocation: z.number().int().min(0),
	observationModel: z.array(z.array(z.number().min(0).max(1))).min(2).max(128),
	steps: z.array(z.object({ clueId: z.string().min(1).optional() }).strict()).max(1000), seed: z.number().int().min(0).max(0xffffffff),
	forecastTrials: z.number().int().min(1).max(10000).optional(), forecastHorizon: z.number().int().min(1).max(64).optional() }).strict();
const file = process.argv[2];
if (!file) throw new Error('Usage: node --import tsx scripts/atlas/simulation/poi-seeded-replay-v1.mts <fictional-world.json>');
const v = schema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
if (v.transition.length !== v.locations.length || v.observationModel.length !== v.locations.length || v.startLocation >= v.locations.length ||
	v.transition.some((row) => row.length !== v.locations.length) || v.observationModel.some((row) => row.length !== v.locations.length || Math.abs(row.reduce((a, b) => a + b, 0) - 1) > 1e-6)) throw new Error('WORLD_DIMENSION_MISMATCH');
let location = v.startLocation;
let belief = v.locations.map((_, i) => Number(i === location));
const trace = v.steps.map((step, index) => {
	location = sampleFictionalTransitionV1(v.transition[location]!, (v.seed + index + 1) >>> 0);
	const observation = sampleFictionalObservationV1(v.observationModel, location, (v.seed + 0x10001 + index) >>> 0);
	const emission = v.observationModel.map((row) => row[observation.observationIndex]!);
	const hmm = stepFictionalRoamingHMMV1({ worldId: v.worldId, locations: v.locations, transition: v.transition,
		belief, emission, seed: (v.seed + index) >>> 0 });
	belief = hmm.posterior;
	return { mode: 'SYNTHETIC_ONLY' as const, worldId: v.worldId, turn: index + 1,
		trueArea: v.locations[location]!, observedArea: v.locations[observation.observationIndex]!,
		observationConfidence: observation.confidence, clueId: step.clueId ?? null, belief };
});
const forecast = forecastFictionalMovementV1({ locations: v.locations, transition: v.transition, startBelief: belief,
	seed: (v.seed + v.steps.length) >>> 0, trials: v.forecastTrials, horizon: v.forecastHorizon });
process.stdout.write(JSON.stringify({ schema: 'atlas.poi-fictional-seeded-replay.v1', authority: 'SYNTHETIC_ONLY', worldId: v.worldId, seed: v.seed, trace, forecast }, null, 2) + '\n');
