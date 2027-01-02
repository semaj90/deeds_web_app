/**
 * Bounded local OpenStreetMap-compatible GeoJSON fixture & offline MapLibre GL style (P2 GIS).
 *
 * Proves MapLibre integration without requiring PostGIS or external tile servers.
 * Explicit ODbL attribution + synthetic fixture provenance (never fabricated real-case GPS).
 */
import type { StyleSpecification } from 'maplibre-gl';
import { z } from 'zod';

export const LOCAL_OSM_GEOJSON_REVISION_V1 = 'atlas-local-osm-geojson-fixture-v1' as const;
export const OSM_ODBL_ATTRIBUTION_V1 = '© OpenStreetMap contributors (ODbL) · Synthetic Local Fixture' as const;

const lngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const localOsmFeatureSchemaV1 = z.object({
	type: z.literal('Feature'),
	id: z.string().min(1).max(64),
	properties: z.object({
		name: z.string().min(1).max(120),
		layer: z.enum(['road', 'building', 'evidence_marker']),
		provenance: z.literal('SYNTHETIC_FIXTURE'),
		osmHighway: z.string().optional(),
		heightMeters: z.number().positive().max(200).optional()
	}).strict(),
	geometry: z.discriminatedUnion('type', [
		z.object({ type: z.literal('Point'), coordinates: lngLatSchema }),
		z.object({ type: z.literal('LineString'), coordinates: z.array(lngLatSchema).min(2) }),
		z.object({ type: z.literal('Polygon'), coordinates: z.array(z.array(lngLatSchema).min(4)).min(1) })
	])
});

export const localOsmFeatureCollectionSchemaV1 = z.object({
	type: z.literal('FeatureCollection'),
	revision: z.literal(LOCAL_OSM_GEOJSON_REVISION_V1),
	attribution: z.literal(OSM_ODBL_ATTRIBUTION_V1),
	bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
	features: z.array(localOsmFeatureSchemaV1).min(1).max(128)
});

export type LocalOsmFeatureCollectionV1 = z.infer<typeof localOsmFeatureCollectionSchemaV1>;

/** Bounded synthetic courthouse block fixture (WGS84, offline, non-evidentiary). */
export const SYNTHETIC_COURTHOUSE_BLOCK_GEOJSON_V1: LocalOsmFeatureCollectionV1 =
	localOsmFeatureCollectionSchemaV1.parse({
		type: 'FeatureCollection',
		revision: LOCAL_OSM_GEOJSON_REVISION_V1,
		attribution: OSM_ODBL_ATTRIBUTION_V1,
		bounds: [-122.4215, 37.7775, -122.4175, 37.7810],
		features: [
			{
				type: 'Feature',
				id: 'road-civic-main',
				properties: {
					name: 'Civic Plaza Blvd (Synthetic)',
					layer: 'road',
					provenance: 'SYNTHETIC_FIXTURE',
					osmHighway: 'primary'
				},
				geometry: {
					type: 'LineString',
					coordinates: [
						[-122.4210, 37.7790],
						[-122.4180, 37.7790]
					]
				}
			},
			{
				type: 'Feature',
				id: 'bldg-courthouse-annex',
				properties: {
					name: 'Courthouse Annex (Synthetic)',
					layer: 'building',
					provenance: 'SYNTHETIC_FIXTURE',
					heightMeters: 18
				},
				geometry: {
					type: 'Polygon',
					coordinates: [[
						[-122.4202, 37.7793],
						[-122.4192, 37.7793],
						[-122.4192, 37.7801],
						[-122.4202, 37.7801],
						[-122.4202, 37.7793]
					]]
				}
			},
			{
				type: 'Feature',
				id: 'pin-entry-camera',
				properties: {
					name: 'Illustrative Entry Marker',
					layer: 'evidence_marker',
					provenance: 'SYNTHETIC_FIXTURE'
				},
				geometry: {
					type: 'Point',
					coordinates: [-122.4197, 37.7792]
				}
			}
		]
	});

/** Build a self-contained offline MapLibre GL v8 style (zero remote tile/font/sprite fetches). */
export function buildLocalMapLibreStyleV1(
	collection: LocalOsmFeatureCollectionV1 = SYNTHETIC_COURTHOUSE_BLOCK_GEOJSON_V1
): StyleSpecification {
	const validated = localOsmFeatureCollectionSchemaV1.parse(collection);
	return {
		version: 8,
		name: validated.revision,
		sources: {
			'atlas-local-osm': {
				type: 'geojson',
				data: validated as unknown as GeoJSON.FeatureCollection,
				attribution: validated.attribution
			}
		},
		layers: [
			{
				id: 'atlas-bg',
				type: 'background',
				paint: { 'background-color': '#0b1220' }
			},
			{
				id: 'atlas-roads',
				type: 'line',
				source: 'atlas-local-osm',
				filter: ['==', ['get', 'layer'], 'road'],
				paint: { 'line-color': '#64748b', 'line-width': 4 }
			},
			{
				id: 'atlas-buildings',
				type: 'fill',
				source: 'atlas-local-osm',
				filter: ['==', ['get', 'layer'], 'building'],
				paint: { 'fill-color': '#1e293b', 'fill-outline-color': '#38bdf8', 'fill-opacity': 0.85 }
			},
			{
				id: 'atlas-evidence-markers',
				type: 'circle',
				source: 'atlas-local-osm',
				filter: ['==', ['get', 'layer'], 'evidence_marker'],
				paint: { 'circle-radius': 6, 'circle-color': '#f59e0b', 'circle-stroke-width': 2, 'circle-stroke-color': '#0f172a' }
			}
		]
	};
}
