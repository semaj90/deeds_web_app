/**
 * MAP-10 verification gates, FIXTURE level only. No local service, browser or live authorized
 * storage is exercised here, including scene save/reopen through the revision owner.
 */
import { describe, expect, it } from 'vitest';
import { compileMaskContoursV1 } from '$lib/splat/mask-contour-compiler-v1.js';
import { createTileBudgetCacheV1 } from '$lib/splat/n64-tile-budget-cache-v1.js';
import { createSourceFrameTransformV1, outputToSourcePointV1, sourceToOutputPointV1 } from '$lib/splat/source-frame-transform-v1.js';
import { assertMapArtifactCurrentV1, compileMapArtifactV1 } from './source-to-map-contract-v1.js';
import { mapAttributionLinesV1 } from './map-attribution-v1.js';
import { syntheticFixtureManifestV1Schema } from './synthetic-fixture-manifest-v1.js';

const revision = `sha256:${'a'.repeat(64)}`;
const ring = [[0, 0], [20, 0], [20, 10], [0, 10]];
const input = (coordinates: number[][] = ring) => ({
	schema: 'atlas.map-source-input.v1',
	projection: { kind: 'LOCAL_METERS' },
	simplificationToleranceMeters: 0,
	cellSizeMeters: 100,
	sources: [{ sourceId: 's1', sourceRevision: revision, provider: 'fixture', datasetVersion: '1', retrievedAt: '2026-12-25T00:00:00.000Z', license: 'test-only', attribution: 'synthetic map' }],
	features: [{ featureId: 'b1', sourceId: 's1', kind: 'building_footprint', geometry: { type: 'Polygon', coordinates } }],
});
const current = { s1: revision };

describe('MAP-10 fixtures', () => {
	it('produces deterministic polygon output from a mask and from map geometry', () => {
		const values = new Uint8Array(64);
		for (let y = 2; y < 6; y++) values.fill(255, y * 8 + 1, y * 8 + 7);
		const mask = () => compileMaskContoursV1({ values, width: 8, height: 8 });
		expect(mask()).toEqual(mask());
		expect(mask().polygons).toHaveLength(1);
		expect(compileMapArtifactV1(input(), current).artifactSha256)
			.toBe(compileMapArtifactV1(input([...ring].reverse()), current).artifactSha256);
	});

	it('round trips a mask contour from mask resolution to source pixels and back', () => {
		const t = createSourceFrameTransformV1({ sourceWidth: 1280, sourceHeight: 720, outputWidth: 256, outputHeight: 256, mode: 'STRETCH' });
		const source = outputToSourcePointV1(t, [64, 128]);
		expect(source).toEqual([320, 360]);
		expect(sourceToOutputPointV1(t, source)).toEqual([64, 128]);
	});

	it('bounds malformed geometry', () => {
		expect(() => compileMapArtifactV1(input([[0, 0], [10, 10], [10, 0], [0, 10]]), current)).toThrow();
		expect(() => compileMapArtifactV1(input([[0, 0], [20_000, 0], [0, 10]]), current)).toThrow('MAP_COORDINATE_OUTSIDE_LOCAL_EXTENT');
		expect(() => compileMapArtifactV1(input([[0, 0], [NaN, 0], [0, 10]]), current)).toThrow();
	});

	it('evicts the least recently used tile', () => {
		const cache = createTileBudgetCacheV1<string>(10);
		cache.put('a', 'a', 5);
		cache.put('b', 'b', 5);
		cache.get('a');
		cache.put('c', 'c', 5);
		expect([cache.has('a'), cache.has('b'), cache.has('c')]).toEqual([true, false, true]);
	});

	it('rejects a superseded source revision', () => {
		const artifact = compileMapArtifactV1(input(), current);
		expect(() => assertMapArtifactCurrentV1(artifact, { s1: `sha256:${'b'.repeat(64)}` })).toThrow('MAP_SOURCE_REVISION_MISMATCH');
	});

	it('rejects frame timestamps that do not increase', () => {
		const result = syntheticFixtureManifestV1Schema.safeParse({
			schema: 'atlas.synthetic-fixture-manifest.v1', label: 'SYNTHETIC_FIXTURE', admissibleAsEvidence: false,
			clipId: 'c', frameWidth: 8, frameHeight: 8, scriptCsvSha256: revision, sourceVideoSha256: revision, generatedAudioSha256: [],
			tools: [{ name: 't', version: '1' }],
			frames: [{ frameIndex: 0, framePtsUs: 100 }, { frameIndex: 1, framePtsUs: 50 }],
			groundTruth: { actors: [], boxes: [], events: [] },
		});
		expect(result.success).toBe(false);
		expect(result.error?.issues.map((issue) => issue.message)).toContain('FRAME_TIMESTAMPS_NOT_INCREASING');
	});

	it('provides the attribution lines a view must display', () => {
		expect(mapAttributionLinesV1(compileMapArtifactV1(input(), current))).toEqual(['synthetic map (fixture, 1; test-only)']);
	});
});
