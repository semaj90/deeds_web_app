import { z } from 'zod';
import { forecastFictionalMovementV1, sampleFictionalObservationV1, sampleFictionalTransitionV1, stepFictionalRoamingHMMV1 } from './fictional-roaming-hmm-v1.js';

const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const coordinate = z.number().finite();
const point = z.tuple([coordinate, coordinate]);

const nodeFeature = z.object({ type: z.literal('Feature'), id, properties: z.object({ kind: z.literal('node'), name: z.string().min(1).max(160) }).strict(), geometry: z.object({ type: z.literal('Point'), coordinates: point }).strict() }).strict();
const edgeFeature = z.object({ type: z.literal('Feature'), id, properties: z.object({ kind: z.literal('edge'), from: id, to: id, routeClass: z.string().min(1).max(64), cost: z.number().finite().positive().max(1_000_000) }).strict(), geometry: z.object({ type: z.literal('LineString'), coordinates: z.array(point).min(2).max(10_000) }).strict() }).strict();

export const fictionalGisWorldV1Schema = z.object({
	schema: z.literal('atlas.fictional-gis-world.v1'), authority: z.literal('SYNTHETIC_WORLD_INPUT'),
	crs: z.literal('EPSG:4326'), source: z.object({ name: z.string().min(1).max(160), license: z.string().min(1).max(160), sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/) }).strict(),
	features: z.array(z.union([nodeFeature, edgeFeature])).min(2).max(20_000)
}).strict().superRefine((v, ctx) => {
	const nodes = new Set<string>(), edges = new Set<string>();
	for (const [i, feature] of v.features.entries()) {
		const points = feature.geometry.type === 'Point' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
		for (const [j, [lon, lat]] of points.entries()) if (lon < -180 || lon > 180 || lat < -90 || lat > 90)
			ctx.addIssue({ code: 'custom', path: ['features', i, 'geometry', 'coordinates', j], message: 'WGS84 coordinate out of range' });
		const seen = feature.properties.kind === 'node' ? nodes : edges;
		if (seen.has(feature.id)) ctx.addIssue({ code: 'custom', path: ['features', i, 'id'], message: 'duplicate stable feature ID' });
		seen.add(feature.id);
	}
	for (const [i, feature] of v.features.entries()) if (feature.properties.kind === 'edge') {
		if (feature.properties.from === feature.properties.to || !nodes.has(feature.properties.from) || !nodes.has(feature.properties.to))
			ctx.addIssue({ code: 'custom', path: ['features', i, 'properties'], message: 'edge endpoints must name two existing nodes' });
	}
	if (nodes.size < 2) ctx.addIssue({ code: 'custom', path: ['features'], message: 'at least two GIS nodes are required' });
});

export type FictionalGisWorldV1 = z.infer<typeof fictionalGisWorldV1Schema>;

/** Stable node/edge graph adapter. GIS source geometry remains inferred map context, never case evidence. */
export function fictionalGisWorldToRouteGraphV1(input: unknown) {
	const world = fictionalGisWorldV1Schema.parse(input);
	const nodes: Array<{ id: string; name: string; coordinates: [number, number]; sourceClass: 'inferred' }> = [];
	const edges: Array<{ id: string; from: string; to: string; routeClass: string; cost: number; geometry: [number, number][]; sourceClass: 'inferred' }> = [];
	for (const feature of world.features) {
		if (feature.properties.kind === 'node') nodes.push({ id: feature.id, name: feature.properties.name, coordinates: feature.geometry.coordinates as [number, number], sourceClass: 'inferred' });
		else edges.push({ id: feature.id, from: feature.properties.from, to: feature.properties.to, routeClass: feature.properties.routeClass, cost: feature.properties.cost, geometry: feature.geometry.coordinates as [number, number][], sourceClass: 'inferred' });
	}
	return { schema: 'atlas.fictional-gis-route-graph.v1' as const, authority: 'SYNTHETIC_ONLY' as const,
		worldId: world.source.sha256, crs: world.crs, sourceSha256: world.source.sha256,
		nodes, edges };
}

/** Build a row-stochastic, bidirectional synthetic movement matrix from route costs. */
export function fictionalGisTransitionMatrixV1(graph: ReturnType<typeof fictionalGisWorldToRouteGraphV1>) {
	const nodes = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
	const ordinal = new Map(nodes.map((node, i) => [node.id, i]));
	const weights = nodes.map(() => nodes.map(() => 0));
	for (const edge of graph.edges) {
		const a = ordinal.get(edge.from)!, b = ordinal.get(edge.to)!, weight = 1 / edge.cost;
		weights[a]![b] += weight; weights[b]![a] += weight;
	}
	const transition = weights.map((row, i) => {
		const total = row.reduce((a, b) => a + b, 0);
		return total > 0 ? row.map((value) => value / total) : row.map((_, j) => Number(i === j));
	});
	return { nodes, transition };
}

/** End-to-end synthetic GIS route → movement → clue-conditioned belief → bounded forecast. */
export function runFictionalGisSimulationV1(input: { world: unknown; startNodeId: string; seed: number; turns: number; observationModel: number[][]; forecastTrials?: number; forecastHorizon?: number }) {
	const graph = fictionalGisWorldToRouteGraphV1(input.world);
	const { nodes, transition } = fictionalGisTransitionMatrixV1(graph);
	const startLocation = nodes.findIndex((node) => node.id === input.startNodeId);
	if (startLocation < 0) throw new Error('START_NODE_NOT_IN_WORLD');
	let current = startLocation, belief = nodes.map((_, i) => Number(i === current));
	if (!Number.isInteger(input.turns) || input.turns < 0 || input.turns > 1000 || input.observationModel.length !== nodes.length || input.observationModel.some((row) => row.length !== nodes.length)) throw new Error('INVALID_OBSERVATION_MODEL');
	const turns = Array.from({ length: input.turns }, (_, turn) => {
		current = sampleFictionalTransitionV1(transition[current]!, (input.seed + turn + 1) >>> 0);
		const observation = sampleFictionalObservationV1(input.observationModel, current, (input.seed + 0x10001 + turn) >>> 0);
		const emission = input.observationModel.map((row) => row[observation.observationIndex]!);
		const hmm = stepFictionalRoamingHMMV1({ worldId: graph.worldId, locations: nodes.map((n) => n.id), transition, belief, emission, seed: (input.seed + turn) >>> 0 });
		belief = hmm.posterior;
		return { mode: 'SYNTHETIC_ONLY' as const, turn: turn + 1, trueNodeId: nodes[current]!.id,
			observedNodeId: nodes[observation.observationIndex]!.id, observationConfidence: observation.confidence, belief };
	});
	return { schema: 'atlas.fictional-gis-simulation-run.v1' as const, authority: 'SYNTHETIC_ONLY' as const, worldId: graph.worldId, sourceSha256: graph.sourceSha256, seed: input.seed, turns,
		forecast: forecastFictionalMovementV1({ locations: nodes.map((n) => n.id), transition, startBelief: belief, seed: (input.seed + turns.length + 1) >>> 0, trials: input.forecastTrials, horizon: input.forecastHorizon }) };
}
