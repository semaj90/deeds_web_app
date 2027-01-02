// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditTaxonomyRenderableBridgeV1 } from './taxonomy-renderable-bridge-audit-v1.js';

describe('taxonomy-renderable-bridge-audit-v1', () => {
	it('separates concept roles, preview recipes, and the narrower explicit bridge', () => {
		const catalogPath = path.resolve(process.cwd(), 'src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json');
		const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as { concepts: Array<{ id: string }> };
		const report = auditTaxonomyRenderableBridgeV1(catalog.concepts);

		expect(report.schema).toBe('atlas.taxonomy-renderable-bridge-audit.v1');
		expect(report.totalConcepts).toBe(508);
		expect(report.explicitBridgeCount).toBe(15);
		expect(report.recipeCounts.dedicated).toBe(127);
		expect(report.recipeCounts.material_swatch).toBe(16);
		expect(report.previewableNotBridgedCount).toBeGreaterThan(0);
		expect(report.roleCounts.uncategorized).toBe(0);
		expect(Object.values(report.roleCounts).reduce((sum, count) => sum + count, 0)).toBe(508);
		expect(report.entries.filter((entry) => entry.hasExplicitBridge).every((entry) => entry.hasPreviewRecipe)).toBe(true);
		console.log('TAXONOMY_BRIDGE_AUDIT', JSON.stringify({ roleCounts: report.roleCounts, recipeCounts: report.recipeCounts, explicitBridgeCount: report.explicitBridgeCount, previewableNotBridgedCount: report.previewableNotBridgedCount }));
	});

	it('does not call non-geometric concepts missing meshes', () => {
		const report = auditTaxonomyRenderableBridgeV1([
			{ id: 'pa:provenance.reviewed-source' },
			{ id: 'pa:material.surface.wood' },
			{ id: 'pa:object.furniture.table' }
		]);

		expect(report.entries.map((entry) => [entry.role, entry.hasPreviewRecipe, entry.hasExplicitBridge])).toEqual([
			['abstract_concept', false, false],
			['material', true, false],
			['renderable_object', true, true]
		]);
		expect(report.nonGeometricCount).toBe(1);
		expect(report.previewableNotBridgedCount).toBe(1);
	});
});
