// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fictionalGisTransitionMatrixV1, fictionalGisWorldToRouteGraphV1, runFictionalGisSimulationV1 } from './fictional-gis-world-v1.js';

const world = { schema: 'atlas.fictional-gis-world.v1', authority: 'SYNTHETIC_WORLD_INPUT', crs: 'EPSG:4326',
	source: { name: 'fixture routes', license: 'CC0-1.0', sha256: 'sha256:' + 'a'.repeat(64) }, features: [
		{ type: 'Feature', id: 'town', properties: { kind: 'node', name: 'Town' }, geometry: { type: 'Point', coordinates: [-122.3, 47.6] } },
		{ type: 'Feature', id: 'route-1', properties: { kind: 'edge', from: 'town', to: 'forest', routeClass: 'road', cost: 1 }, geometry: { type: 'LineString', coordinates: [[-122.3, 47.6], [-122.2, 47.7]] } },
		{ type: 'Feature', id: 'forest', properties: { kind: 'node', name: 'Forest' }, geometry: { type: 'Point', coordinates: [-122.2, 47.7] } }
	] };
describe('fictional GIS world v1', () => {
	it('validates a digest-bound WGS84 world and produces a synthetic route graph', () => {
		const graph = fictionalGisWorldToRouteGraphV1(world);
		expect(graph.nodes).toHaveLength(2); expect(graph.edges[0]).toMatchObject({ from: 'town', to: 'forest', sourceClass: 'inferred' });
		expect(graph.authority).toBe('SYNTHETIC_ONLY');
	});
	it('rejects out-of-range coordinates, stale endpoint IDs, and absent source digests', () => {
		expect(() => fictionalGisWorldToRouteGraphV1({ ...world, features: [...world.features.slice(0, 1), { ...world.features[1]!, properties: { ...world.features[1]!.properties, to: 'absent' } }, world.features[2]] })).toThrow();
		expect(() => fictionalGisWorldToRouteGraphV1({ ...world, features: [{ ...world.features[0]!, geometry: { type: 'Point', coordinates: [220, 90] } }, ...world.features.slice(1)] })).toThrow();
		expect(() => fictionalGisWorldToRouteGraphV1({ ...world, source: { ...world.source, sha256: 'unbound' } })).toThrow();
	});
	it('runs a deterministic end-to-end GIS graph, HMM clue, and forecast pipeline', () => {
		const graph = fictionalGisWorldToRouteGraphV1(world), matrix = fictionalGisTransitionMatrixV1(graph);
		expect(matrix.nodes.map((n) => n.id)).toEqual(['forest', 'town']);
		expect(matrix.transition.every((row) => Math.abs(row.reduce((a, b) => a + b, 0) - 1) < 1e-8)).toBe(true);
		const run = () => runFictionalGisSimulationV1({ world, startNodeId: 'town', seed: 31, turns: 2, observationModel: [[0.8, 0.2], [0.2, 0.8]], forecastTrials: 64, forecastHorizon: 3 });
		expect(run()).toEqual(run());
		expect(run()).toMatchObject({ authority: 'SYNTHETIC_ONLY', turns: [{ turn: 1, mode: 'SYNTHETIC_ONLY' }, { turn: 2, mode: 'SYNTHETIC_ONLY' }], forecast: { trials: 64, horizon: 3 } });
		expect(run().turns.every((turn) => typeof turn.trueNodeId === 'string' && typeof turn.observedNodeId === 'string')).toBe(true);
		expect(run().turns[0]?.belief).toBeInstanceOf(Array);
		expect(() => runFictionalGisSimulationV1({ world, startNodeId: 'absent', seed: 1, turns: 0, observationModel: [[1, 0], [0, 1]] })).toThrow('START_NODE_NOT_IN_WORLD');
	});
});
