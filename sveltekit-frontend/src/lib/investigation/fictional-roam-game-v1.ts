// Fictional roaming game on a synthetic map. Deterministic: the same seed and moves give the same run.
// Synthetic only. Do not feed case reports or real people's movements into this module.
import { z } from 'zod';
import { fictionalGisTransitionMatrixV1, fictionalGisWorldToRouteGraphV1 } from './fictional-gis-world-v1.js';
import {
	forecastFictionalMovementV1,
	sampleFictionalTransitionV1,
	stepFictionalRoamingHMMV1
} from './fictional-roaming-hmm-v1.js';

const node = (id: string, name: string, lon: number, lat: number) => ({
	type: 'Feature' as const,
	id,
	properties: { kind: 'node' as const, name },
	geometry: { type: 'Point' as const, coordinates: [lon, lat] }
});
const places = [
	node('lake', 'Mirror Lake', 0, 0),
	node('mill', 'Old Mill', 0.02, 0.012),
	node('grove', 'Cedar Grove', 0.045, 0.004),
	node('tower', 'Bell Tower', 0.018, 0.035),
	node('cave', 'Echo Cave', 0.05, 0.032),
	node('dock', 'North Dock', 0.035, 0.055)
];
const at = (id: string) => places.find((p) => p.id === id)!.geometry.coordinates;
const routes: [string, string, number][] = [
	['lake', 'mill', 1],
	['mill', 'grove', 2],
	['mill', 'tower', 1],
	['grove', 'cave', 1],
	['tower', 'cave', 2],
	['tower', 'dock', 1],
	['cave', 'dock', 3]
];

export const FICTIONAL_ROAM_FEATURES_V1 = [
	...places,
	...routes.map(([from, to, cost]) => ({
		type: 'Feature' as const,
		id: `${from}-${to}`,
		properties: { kind: 'edge' as const, from, to, routeClass: 'trail', cost },
		geometry: { type: 'LineString' as const, coordinates: [at(from), at(to)] }
	}))
];
/** SHA-256 of JSON.stringify(FICTIONAL_ROAM_FEATURES_V1); the spec checks it. */
export const FICTIONAL_ROAM_WORLD_SHA256 = 
	'sha256:b37f003272e2c8ae4c958b162002d4ca38c1baa68c3e929a19c15e5243070829';

export const fictionalRoamGraphV1 = fictionalGisWorldToRouteGraphV1({
	schema: 'atlas.fictional-gis-world.v1',
	authority: 'SYNTHETIC_WORLD_INPUT',
	crs: 'EPSG:4326',
	source: {
		name: 'Invented island fixture',
		license: 'CC0-1.0 (invented, not survey data)',
		sha256: FICTIONAL_ROAM_WORLD_SHA256
	},
	features: FICTIONAL_ROAM_FEATURES_V1
});

// Route weights come from the shared GIS owner; this game only adds a chance of staying put.
const routeMatrix = fictionalGisTransitionMatrixV1(fictionalRoamGraphV1);
const ids = routeMatrix.nodes.map((n) => n.id);
const neighbours = routeMatrix.transition.map((row) => row.flatMap((p, to) => (p > 0 ? [to] : [])));
const STAY = 0.2;
const transition = routeMatrix.transition.map((row, i) => row.map((p, j) => (1 - STAY) * p + (i === j ? STAY : 0)));

export const fictionalRoamRunV1Schema = z
	.object({
		seed: z.number().int().min(0).max(0xffffffff),
		actions: z
			.array(
				z.discriminatedUnion('type', [
					z.object({ type: z.literal('wait') }).strict(),
					z.object({ type: z.literal('search'), nodeId: z.enum(ids as [string, ...string[]]) }).strict()
				])
			)
			.max(200)
	})
	.strict();
export type FictionalRoamRunV1 = z.infer<typeof fictionalRoamRunV1Schema>;
export type FictionalRoamActionV1 = FictionalRoamRunV1['actions'][number];
export type FictionalRoamReportV1 = {
	turn: number;
	kind: 'sighting' | 'empty-search' | 'caught';
	nodeId: string;
};

const normalise = (row: number[]) => {
	const total = row.reduce((a, b) => a + b, 0);
	return row.map((x) => x / total);
};

export function replayFictionalRoamV1(input: unknown) {
	const run = fictionalRoamRunV1Schema.parse(input);
	const draw = (weights: number[], turn: number, salt: number) =>
		sampleFictionalTransitionV1(weights, (run.seed + turn * 7919 + salt) >>> 0);
	const uniform = ids.map(() => 1 / ids.length);

	let location = draw(uniform, 0, 0);
	let belief = uniform;
	let turn = 0;
	let caught = false;
	const reports: FictionalRoamReportV1[] = [];

	for (const action of run.actions) {
		if (caught) break;
		turn++;
		location = draw(transition[location]!, turn, 1);
		let likelihood: number[];
		if (action.type === 'search') {
			const target = ids.indexOf(action.nodeId);
			caught = target === location;
			likelihood = ids.map((_, i) => Number(caught ? i === target : i !== target));
			reports.push({ turn, kind: caught ? 'caught' : 'empty-search', nodeId: action.nodeId });
		} else {
			// A witness names the right place 60% of the time, otherwise a neighbouring one.
			const witness = (truth: number) =>
				ids.map((_, i) => {
					const near = neighbours[truth]!;
					return i === truth ? 0.6 : near.includes(i) ? 0.4 / near.length : 0;
				});
			const said = draw(normalise(witness(location)), turn, 2);
			likelihood = ids.map((_, truth) => witness(truth)[said]!);
			reports.push({ turn, kind: 'sighting', nodeId: ids[said]! });
		}
		belief = stepFictionalRoamingHMMV1({
			worldId: fictionalRoamGraphV1.worldId,
			locations: ids,
			transition,
			belief,
			emission: normalise(likelihood),
			seed: run.seed
		}).posterior;
	}

	const best = belief.indexOf(Math.max(...belief));
	const next = ids.map((_, j) => belief.reduce((sum, p, i) => sum + p * transition[i]![j]!, 0));
	return {
		schema: 'atlas.fictional-roam-state.v1' as const,
		authority: 'SYNTHETIC_ONLY' as const,
		worldSha256: FICTIONAL_ROAM_WORLD_SHA256,
		seed: run.seed,
		turn,
		caught,
		reports,
		belief: Object.fromEntries(ids.map((id, i) => [id, belief[i]!])),
		suggestedSearch: ids[next.indexOf(Math.max(...next))]!,
		forecast: forecastFictionalMovementV1({
			locations: ids,
			transition,
			startBelief: belief,
			seed: (run.seed + turn) >>> 0,
			trials: 500,
			horizon: 3
		}).probabilities
	};
}
export type FictionalRoamStateV1 = ReturnType<typeof replayFictionalRoamV1>;
