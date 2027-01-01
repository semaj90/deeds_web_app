import { describe, expect, it } from 'vitest';
import { resolveCatalogPreviewIdentityV1 } from './catalog-preview-identity-v1.js';
import { placePrimitiveObjectV1 } from './scene-placed-objects-draft-v1.js';

describe('resolveCatalogPreviewIdentityV1 (COMP-02)', () => {
	it('keeps catalogAssetId immutable and prefers bundled ID over display label when both are set', () => {
		const id = resolveCatalogPreviewIdentityV1({
			catalogAssetId: 'blueprint:oak_tree_ultra_low',
			selectedBundledId: 'crime-scene-primitives-v1',
			localModelLabel: 'Crime Scene Primitives (16 KB)',
			fxMode: 'ocean'
		});
		expect(id.catalogAssetId).toBe('blueprint:oak_tree_ultra_low');
		expect(id.previewAssetId).toBe('bundled:crime-scene-primitives-v1');
		expect(id.previewFx).toBe('ocean');
		expect(id.sceneInstanceId).toBeNull();
		expect(id.previewDiffersFromCatalog).toBe(true);
	});

	it('marks local model uploads separately and reports no override for default procedural preview', () => {
		const local = resolveCatalogPreviewIdentityV1({
			catalogAssetId: 'blueprint:oak_tree_ultra_low',
			localModelLabel: 'oak.glb',
			fxMode: 'none'
		});
		expect(local.previewAssetId).toBe('local:oak.glb');
		expect(local.previewDiffersFromCatalog).toBe(true);

		const clean = resolveCatalogPreviewIdentityV1({
			catalogAssetId: 'blueprint:oak_tree_ultra_low'
		});
		expect(clean.previewAssetId).toBeNull();
		expect(clean.previewDiffersFromCatalog).toBe(false);
		expect(clean.sceneInstanceId).toBeNull();
	});

	it('never lets a preview id become the saved recipe or the scene object id (COMP-02 pin)', () => {
		const identity = resolveCatalogPreviewIdentityV1({
			catalogAssetId: 'blueprint:oak_tree_ultra_low',
			selectedBundledId: 'crime-scene-primitives-v1',
			localModelLabel: 'detective-sample.glb',
			fxMode: 'none'
		});
		const placed = placePrimitiveObjectV1({
			kind: 'box',
			authoredObjects: [],
			geometryRecipes: [],
			createObjectId: () => '00000000-0000-4000-8000-000000000001'
		});
		const saved = JSON.stringify({ recipes: placed.geometryRecipes, objects: placed.authoredObjects });
		expect(placed.placed.objectId).not.toBe(identity.catalogAssetId);
		expect(placed.placed.recipeId).not.toBe(identity.previewAssetId);
		expect(placed.placed.recipeId).not.toBe(identity.catalogAssetId);
		expect(saved).not.toContain('bundled:');
		expect(saved).not.toContain('local:');
		expect(saved).not.toContain('blueprint:oak_tree_ultra_low');
		expect(saved).not.toContain('detective-sample');
		expect(identity.sceneInstanceId).toBeNull();
	});
});
