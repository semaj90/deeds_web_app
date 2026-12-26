// @vitest-environment node
/** PSW-04: WGS84 -> local metres -> tile offset -> scene axes, using the owning module at each step. */
import { describe, expect, it } from 'vitest';
import { compileMapArtifactV1, MAP_SOURCE_INPUT_SCHEMA_V1 } from '../server/scene/source-to-map-contract-v1.js';
import { mapEastNorthToSceneV1 } from './scene-coordinate-frame-v1.js';
import { dequantizeTileOffsetV1, maxTileRoundingErrorMetresV1, quantizeTileOffsetV1 } from './scene-tile-quantization-v1.js';

const REV = `sha256:${'a'.repeat(64)}`;
const ORIGIN: [number, number] = [-122, 37];
const RADIUS_M = 6_378_137;
const RADIANS = Math.PI / 180;
const TILE_M = 100;
const EAST_M = 30;
const NORTH_M = 40;

describe('WGS84 to quantized tile offset', () => {
	it('stays within the declared error bound through all three steps', () => {
		const lon = ORIGIN[0] + EAST_M / (RADIUS_M * Math.cos(ORIGIN[1] * RADIANS)) / RADIANS;
		const lat = ORIGIN[1] + NORTH_M / RADIUS_M / RADIANS;
		const artifact = compileMapArtifactV1({
			schema: MAP_SOURCE_INPUT_SCHEMA_V1,
			projection: { kind: 'WGS84_LOCAL_EQUIRECTANGULAR', originLonLat: ORIGIN },
			simplificationToleranceMeters: 0,
			cellSizeMeters: TILE_M,
			sources: [{
				sourceId: 'fixture', sourceRevision: REV, provider: 'synthetic fixture', datasetVersion: '1',
				retrievedAt: '2026-12-25T00:00:00.000Z', license: 'test-only', attribution: 'synthetic'
			}],
			features: [{ featureId: 'landmark-1', sourceId: 'fixture', kind: 'landmark', geometry: { type: 'Point', coordinates: [lon, lat] } }]
		}, { fixture: REV });

		const [east, north] = artifact.features[0]!.points[0]!;
		const restored = [east, north].map((v) => dequantizeTileOffsetV1(quantizeTileOffsetV1(v, TILE_M, 16), TILE_M, 16)) as [number, number];
		const [x, y, z] = mapEastNorthToSceneV1(restored);

		// The map compiler rounds to millimetres before quantization does.
		const bound = 0.0005 + maxTileRoundingErrorMetresV1(TILE_M, 16);
		expect(Math.abs(x - EAST_M)).toBeLessThanOrEqual(bound);
		expect(y).toBe(0);
		expect(Math.abs(z + NORTH_M)).toBeLessThanOrEqual(bound);
	});
});
