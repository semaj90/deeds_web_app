// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
	buildCatalogExportPayloadV1,
	buildCatalogSearchUrlV1,
	computeOverallCatalogCountV1,
	formatCodePreviewLinesV1,
	resolveCatalogGlslPresetV1,
	resolveCatalogShaderSpecV1,
	resolveCatalogWgslFileV1,
	sortCatalogHitsV1,
	summarizeMetaChipsV1,
	supportsCatalogMiniPreview3D,
	type CatalogHitViewV1
} from './catalog-search-view-v1.js';

const SAMPLE_HITS: CatalogHitViewV1[] = [
	{
		id: 'pa:prop.vehicle.sedan',
		kind: 'ontology',
		label: 'Sedan',
		summary: 'prop',
		source: 'scene-ontology-catalog-v1',
		score: 4,
		meta: { category: 'prop' }
	},
	{
		id: 'shader:cosine_similarity',
		kind: 'shader',
		label: 'Cosine Similarity',
		summary: 'Batch cosine similarity',
		source: 'shader-registry',
		score: 6,
		meta: { workgroupSize: [256], vectorDim: 768 }
	},
	{
		id: 'blueprint:sedan_140t',
		kind: 'blueprint',
		label: 'sedan_140t',
		summary: 'car',
		source: 'asset-factory-static',
		score: 6,
		meta: { estimatedTris: 136, triBudget: 140 }
	}
];

describe('catalog-search-view-v1', () => {
	it('builds API URLs omitting empty q and kind=all', () => {
		expect(buildCatalogSearchUrlV1({ q: '  ', kind: 'all', source: 'static', limit: 40 })).toBe(
			'/api/reconstruction/catalog-search?source=static&limit=40'
		);
		expect(buildCatalogSearchUrlV1({ q: 'cosine', kind: 'shader', source: 'pg', limit: 100 })).toBe(
			'/api/reconstruction/catalog-search?q=cosine&source=pg&limit=100&kind=shader'
		);
	});

	it('sorts deterministically by relevance, id, and kind order without mutating input', () => {
		const byRel = sortCatalogHitsV1(SAMPLE_HITS, 'relevance');
		expect(byRel.map((h) => h.id)).toEqual([
			'blueprint:sedan_140t',
			'shader:cosine_similarity',
			'pa:prop.vehicle.sedan'
		]);
		expect(sortCatalogHitsV1(SAMPLE_HITS, 'id').map((h) => h.id)).toEqual([
			'blueprint:sedan_140t',
			'pa:prop.vehicle.sedan',
			'shader:cosine_similarity'
		]);
		expect(sortCatalogHitsV1(SAMPLE_HITS, 'kind').map((h) => h.kind)).toEqual([
			'shader',
			'blueprint',
			'ontology'
		]);
		expect(SAMPLE_HITS[0]!.id).toBe('pa:prop.vehicle.sedan');
	});

	it('resolves real WGSL ShaderSpec entries from SHADER_REGISTRY and GLSL presets from retro-shader', () => {
		const cosine = resolveCatalogShaderSpecV1('shader:cosine_similarity');
		expect(cosine).not.toBeNull();
		expect(cosine?.source).toContain('@workgroup_size(256)');
		expect(resolveCatalogShaderSpecV1('shader:retro-n64')).toBeNull();
		expect(resolveCatalogShaderSpecV1('blueprint:sedan_140t')).toBeNull();

		const n64 = resolveCatalogGlslPresetV1('shader:retro-n64');
		expect(n64).not.toBeNull();
		expect(n64?.language).toBe('glsl');
		expect(n64?.uniforms.steps).toBe(3);
		expect(n64?.fragmentSource).toContain('ordered4(gl_FragCoord.xy)');

		const toon = resolveCatalogGlslPresetV1('shader:retro-toon');
		expect(toon?.uniforms.steps).toBe(4);
		expect(resolveCatalogGlslPresetV1('shader:retro-unknown')).toBeNull();
		expect(resolveCatalogGlslPresetV1('shader:cosine_similarity')).toBeNull();

		expect(supportsCatalogMiniPreview3D({ id: 'primitive-recipe:arch_ring', kind: 'parametric_primitive' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'blueprint:sedan_140t', kind: 'blueprint' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'shader:retro-n64', kind: 'shader' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'shader:cosine_similarity', kind: 'shader' })).toBe(false);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:space.room.bedroom', kind: 'ontology' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:structure.stair', kind: 'ontology' })).toBe(false);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:space.structure.stair', kind: 'ontology' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:geometry.composite.staircase', kind: 'ontology' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:object.landscape.fire-pit', kind: 'ontology' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:space.site.beach', kind: 'ontology' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'env:courtroom', kind: 'environment' })).toBe(true);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:provenance.trace', kind: 'ontology' })).toBe(false);
		expect(supportsCatalogMiniPreview3D({ id: 'pa:safety.gate', kind: 'ontology' })).toBe(false);
	});

	it('resolves real on-disk .wgsl?raw sources for postprocess, TAAU, crime-scene, and PageRank shaders', () => {
		for (const id of [
			'shader:ps1-postprocess',
			'shader:crt-postprocess',
			'shader:taau-resolve-v1',
			'shader:crime-scene-wgsl-mesh',
			'shader:crime-scene-wgsl-pointcloud',
			'shader:pagerank-iter'
		]) {
			const entry = resolveCatalogWgslFileV1(id);
			expect(entry, `missing WGSL source for ${id}`).not.toBeNull();
			expect(entry!.source.length).toBeGreaterThan(200);
			expect(entry!.source).toMatch(/@compute|@vertex|@fragment/);
			expect(entry!.sourcePath.endsWith('.wgsl')).toBe(true);
		}
		expect(resolveCatalogWgslFileV1('shader:nonexistent')).toBeNull();
	});

	it('formats code preview lines, overall counts, meta chips, and export payloads cleanly', () => {
		const preview = formatCodePreviewLinesV1('a\nb\nc\nd\ne\nf\ng', 3);
		expect(preview).toBe('a\nb\nc\n...');

		expect(computeOverallCatalogCountV1({ shader: 10, blueprint: 3, ontology: 506 })).toBe(519);

		expect(summarizeMetaChipsV1({ workgroupSize: [16, 16], empty: null, nested: { a: 'x'.repeat(50) }, vectorDim: 768 })).toEqual([
			{ key: 'workgroupSize', value: '16×16' },
			{ key: 'vectorDim', value: '768' }
		]);

		const payload = buildCatalogExportPayloadV1({
			query: 'cosine',
			kind: 'shader',
			source: 'static',
			sortBy: 'relevance',
			latencyMs: 12.4,
			total: 1,
			countsByKind: { shader: 1 },
			results: [SAMPLE_HITS[1]!],
			exportedAt: '2026-12-29T00:00:00.000Z'
		});
		expect(payload).toMatchObject({
			schema: 'atlas.catalog-search-export.v1',
			exportedAt: '2026-12-29T00:00:00.000Z',
			query: 'cosine',
			kind: 'shader',
			source: 'static',
			totalMatching: 1
		});
		expect(payload.results).toHaveLength(1);
		expect(payload.results[0]!.score).toBe(6);
	});
});
