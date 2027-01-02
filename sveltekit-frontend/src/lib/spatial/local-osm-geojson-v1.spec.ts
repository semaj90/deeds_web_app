import { describe, expect, it } from 'vitest';
import {
	LOCAL_OSM_GEOJSON_REVISION_V1,
	OSM_ODBL_ATTRIBUTION_V1,
	SYNTHETIC_COURTHOUSE_BLOCK_GEOJSON_V1,
	buildLocalMapLibreStyleV1,
	localOsmFeatureCollectionSchemaV1
} from './local-osm-geojson-v1.js';

describe('local-osm-geojson-v1 (P2 GIS)', () => {
	it('validates the synthetic local GeoJSON fixture with ODbL attribution and closed polygon ring', () => {
		const parsed = localOsmFeatureCollectionSchemaV1.parse(SYNTHETIC_COURTHOUSE_BLOCK_GEOJSON_V1);
		expect(parsed.revision).toBe(LOCAL_OSM_GEOJSON_REVISION_V1);
		expect(parsed.attribution).toBe(OSM_ODBL_ATTRIBUTION_V1);
		expect(parsed.features).toHaveLength(3);
		const bldg = parsed.features.find((f) => f.properties.layer === 'building');
		expect(bldg?.geometry.type).toBe('Polygon');
		if (bldg?.geometry.type === 'Polygon') {
			const ring = bldg.geometry.coordinates[0]!;
			expect(ring[0]).toEqual(ring[ring.length - 1]);
		}
	});

	it('builds a self-contained offline MapLibre GL v8 style with zero external URLs', () => {
		const style = buildLocalMapLibreStyleV1();
		expect(style.version).toBe(8);
		expect(style.sources['atlas-local-osm']).toBeTruthy();
		expect(style.layers.map((l) => l.id)).toEqual([
			'atlas-bg',
			'atlas-roads',
			'atlas-buildings',
			'atlas-evidence-markers'
		]);
		expect(JSON.stringify(style)).not.toMatch(/https?:\/\//);
	});
});
