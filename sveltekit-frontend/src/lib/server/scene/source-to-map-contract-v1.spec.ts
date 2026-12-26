// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	assertMapArtifactCurrentV1,
	compileMapArtifactV1,
	MAP_SOURCE_INPUT_SCHEMA_V1,
	type MapCompilerInputV1
} from './source-to-map-contract-v1.js';

const REV = `sha256:${'a'.repeat(64)}`;
const NEXT = `sha256:${'b'.repeat(64)}`;
const CURRENT = { fixture: REV };

function input(overrides: Partial<MapCompilerInputV1> = {}): MapCompilerInputV1 {
	return {
		schema: MAP_SOURCE_INPUT_SCHEMA_V1,
		projection: { kind: 'LOCAL_METERS' },
		simplificationToleranceMeters: 0.5,
		cellSizeMeters: 100,
		sources: [{
			sourceId: 'fixture', sourceRevision: REV, provider: 'synthetic fixture', datasetVersion: '1',
			retrievedAt: '2026-12-25T00:00:00.000Z', license: 'test-only', attribution: 'synthetic'
		}],
		features: [
			{ featureId: 'road-1', sourceId: 'fixture', kind: 'road', geometry: { type: 'LineString', coordinates: [[0, 0], [50, 0.1], [150, 0]] } },
			{ featureId: 'building-1', sourceId: 'fixture', kind: 'building_footprint', geometry: { type: 'Polygon', coordinates: [[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]] } },
			{ featureId: 'landmark-1', sourceId: 'fixture', kind: 'landmark', geometry: { type: 'Point', coordinates: [-5, -5] } }
		],
		...overrides
	};
}

const withGeometry = (kind: MapCompilerInputV1['features'][number]['kind'], geometry: MapCompilerInputV1['features'][number]['geometry']) =>
	input({ features: [{ featureId: 'f', sourceId: 'fixture', kind, geometry }] });

describe('compileMapArtifactV1', () => {
	it('simplifies, canonicalizes and indexes features by cell', () => {
		const artifact = compileMapArtifactV1(input(), CURRENT);
		expect(artifact.features.map((f) => f.featureId)).toEqual(['building-1', 'landmark-1', 'road-1']);
		expect(artifact.features[0]!.points).toEqual([[10, 10], [20, 10], [20, 20], [10, 20]]);
		expect(artifact.features[2]!.points).toEqual([[0, 0], [150, 0]]);
		expect(artifact.cells).toEqual([
			{ cellKey: 'cell:100:-1:-1', featureIds: ['landmark-1'] },
			{ cellKey: 'cell:100:0:0', featureIds: ['building-1', 'road-1'] },
			{ cellKey: 'cell:100:1:0', featureIds: ['road-1'] }
		]);
		expect(artifact.bounds).toEqual([-5, -5, 150, 20]);
		expect(artifact.canonicalAuthority).toBe(false);
	});

	it('hashes the same geometry identically across feature order, ring start and winding', () => {
		const a = compileMapArtifactV1(input(), CURRENT);
		const reordered = input();
		reordered.features.reverse();
		reordered.features[1]!.geometry = { type: 'Polygon', coordinates: [[20, 20], [20, 10], [10, 10], [10, 20]] };
		expect(compileMapArtifactV1(reordered, CURRENT).artifactSha256).toBe(a.artifactSha256);
	});

	it('projects WGS84 about the declared origin', () => {
		const artifact = compileMapArtifactV1({
			...withGeometry('landmark', { type: 'Point', coordinates: [10, 0.001] }),
			projection: { kind: 'WGS84_LOCAL_EQUIRECTANGULAR', originLonLat: [10, 0] }
		}, CURRENT);
		expect(artifact.features[0]!.points[0]![0]).toBe(0);
		expect(artifact.features[0]!.points[0]![1]).toBeCloseTo(111.319, 2);
	});

	it.each([
		['self-intersecting ring', withGeometry('building_footprint', { type: 'Polygon', coordinates: [[0, 0], [10, 10], [10, 0], [0, 10]] })],
		['wrong geometry for kind', withGeometry('road', { type: 'Point', coordinates: [0, 0] })],
		['out of local extent', withGeometry('landmark', { type: 'Point', coordinates: [20_000, 0] })],
		['collapsed line', withGeometry('road', { type: 'LineString', coordinates: [[1, 1], [1, 1]] })],
		['ring collapsed by tolerance', { ...withGeometry('water', { type: 'Polygon', coordinates: [[0, 0], [100, 0], [50, 0.2]] }), simplificationToleranceMeters: 5 }],
		['unknown source', input({ features: [{ featureId: 'f', sourceId: 'other', kind: 'landmark', geometry: { type: 'Point', coordinates: [0, 0] } }] })],
		['evidence field on map geometry', input({ features: [{ ...input().features[0]!, evidenceId: 'x' } as never] })],
		['missing attribution', input({ sources: [{ ...input().sources[0]!, attribution: ' ' }] })]
	])('fails closed: %s', (_name, value) => {
		expect(() => compileMapArtifactV1(value, CURRENT)).toThrow();
	});

	it('rejects stale or missing source revisions and altered artifacts', () => {
		expect(() => compileMapArtifactV1(input(), { fixture: NEXT })).toThrow('MAP_SOURCE_REVISION_MISMATCH');
		expect(() => compileMapArtifactV1(input(), {})).toThrow('MAP_SOURCE_REVISION_MISMATCH');
		const artifact = compileMapArtifactV1(input(), CURRENT);
		expect(() => assertMapArtifactCurrentV1(artifact, CURRENT)).not.toThrow();
		expect(() => assertMapArtifactCurrentV1(artifact, { fixture: NEXT })).toThrow('MAP_SOURCE_REVISION_MISMATCH');
		artifact.features[0]!.points[0]![0] = 11;
		expect(() => assertMapArtifactCurrentV1(artifact, CURRENT)).toThrow('MAP_ARTIFACT_HASH_MISMATCH');
	});
});

describe('holes, multipolygons and source extents', () => {
	const square = (x: number, y: number, size: number): [number, number][] =>
		[[x, y], [x + size, y], [x + size, y + size], [x, y + size]];

	it('keeps holes and orders parts deterministically', () => {
		const part = { coordinates: square(0, 0, 10), holes: [square(2, 2, 2)] };
		const other = { coordinates: square(20, 0, 5) };
		const compile = (polygons: { coordinates: [number, number][]; holes?: [number, number][][] }[]) =>
			compileMapArtifactV1(withGeometry('water', { type: 'MultiPolygon', polygons }), CURRENT);
		const artifact = compile([part, other]);
		expect(compile([other, part]).artifactSha256).toBe(artifact.artifactSha256);
		expect(artifact.features[0]!.parts[0]!.holes).toEqual([square(2, 2, 2)]);
		expect(artifact.features[0]!.bounds).toEqual([0, 0, 25, 10]);
		expect(artifact.sourceExtents).toEqual([{ sourceId: 'fixture', bounds: [0, 0, 25, 10], lonLatBounds: null }]);
	});

	it('rejects bad holes and overlapping parts but allows an island in a hole', () => {
		expect(() => compileMapArtifactV1(withGeometry('water', { type: 'Polygon', coordinates: square(0, 0, 10), holes: [square(20, 20, 2)] }), CURRENT))
			.toThrow(/outside/);
		const overlap = [{ coordinates: square(0, 0, 10) }, { coordinates: square(2, 2, 2) }];
		expect(() => compileMapArtifactV1(withGeometry('water', { type: 'MultiPolygon', polygons: overlap }), CURRENT))
			.toThrow('MAP_MULTIPOLYGON_PARTS_OVERLAP:f');
		const island = [{ coordinates: square(0, 0, 10), holes: [square(1, 1, 8)] }, { coordinates: square(3, 3, 2) }];
		expect(compileMapArtifactV1(withGeometry('water', { type: 'MultiPolygon', polygons: island }), CURRENT).features[0]!.parts).toHaveLength(2);
	});

	it('reports a lon/lat extent for WGS84 input', () => {
		const artifact = compileMapArtifactV1({
			...withGeometry('landmark', { type: 'Point', coordinates: [-122, 45] }),
			projection: { kind: 'WGS84_LOCAL_EQUIRECTANGULAR', originLonLat: [-122, 45] }
		}, CURRENT);
		expect(artifact.sourceExtents[0]!.lonLatBounds).toEqual([-122, 45, -122, 45]);
	});
});
