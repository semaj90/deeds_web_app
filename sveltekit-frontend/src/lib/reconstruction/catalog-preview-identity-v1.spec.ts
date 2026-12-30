import { describe, expect, it } from 'vitest';
import { resolveCatalogPreviewIdentityV1 } from './catalog-preview-identity-v1.js';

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
});
