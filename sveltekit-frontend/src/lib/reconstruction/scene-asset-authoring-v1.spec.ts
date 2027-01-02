import { describe, expect, it } from 'vitest';
import { attachSpriteMipManifestToSceneAssetAuthoringV1, buildSceneAssetAuthoringFromTaxonomyRecipeV1, sceneAssetAuthoringV1Schema } from './scene-asset-authoring-v1.js';
import { buildTaxonomyPrimitiveRecipeV1 } from './taxonomy-primitive-builders-v1.js';

describe('scene asset authoring v1', () => {
	it('retains canonical concept, each primitive, per-part color, parameters and transform', () => {
		const recipe = buildTaxonomyPrimitiveRecipeV1('pa:object.vehicle.car');
		const authoring = buildSceneAssetAuthoringFromTaxonomyRecipeV1(recipe, 'city-night');
		expect(authoring.schema).toBe('atlas.scene-asset-authoring.v1');
		expect(authoring.paletteId).toBe('city-night');
		expect(authoring.parts.length).toBe(recipe.parts.length);
		expect(authoring.parts.map((part) => part.colorHex)).toEqual(recipe.parts.map((part) => part.color.toLowerCase()));
		expect(authoring.parts.map((part) => part.primitiveId)).toEqual(recipe.parts.map((part) => part.shape));
		expect(authoring.parts.every((part) => part.taxonomyId === recipe.id && part.parameters.length === 3)).toBe(true);
		for (const part of authoring.parts) {
			const q = part.transform!.quaternion;
			expect(Math.hypot(...q)).toBeCloseTo(1, 10);
		}
	});

	it('rejects unknown namespaces, duplicate part IDs and unsupported authoring fields', () => {
		const valid = buildSceneAssetAuthoringFromTaxonomyRecipeV1(buildTaxonomyPrimitiveRecipeV1('pa:object.vehicle.car'));
		expect(() => sceneAssetAuthoringV1Schema.parse({ ...valid, extra: true })).toThrow();
		expect(() => sceneAssetAuthoringV1Schema.parse({ ...valid, parts: [{ ...valid.parts[0], taxonomyId: 'other:car' }] })).toThrow();
		expect(() => sceneAssetAuthoringV1Schema.parse({ ...valid, parts: [valid.parts[0], valid.parts[0]] })).toThrow();
	});

	it('binds validated sprite atlas levels to one logical object and preserves source metadata', () => {
		const authoring = buildSceneAssetAuthoringFromTaxonomyRecipeV1(buildTaxonomyPrimitiveRecipeV1('pa:object.vehicle.car'));
		const manifest = {
			schema: 'atlas.synthetic-sprite-mipmap-pyramid.v1', canonicalAuthority: false, sourceObjectId: 'car-red',
			atlasLayout: { columns: 8, rows: 3 },
			atlasLevels: [{ size: 64, width: 512, height: 192, file: 'atlases/sprite_atlas_64.png', byteLength: 2048, sha256: 'a'.repeat(64) }],
			frames: [{ profileId: 'dawn', azimuthDeg: 0, sourceObjectId: 'car-red' }, { profileId: 'night', azimuthDeg: 315, sourceObjectId: 'car-red' }]
		};
		const attached = attachSpriteMipManifestToSceneAssetAuthoringV1(authoring, manifest, 'car-red');
		expect(attached.logicalObjectId).toBe('car-red');
		expect(attached.parts).toEqual(authoring.parts);
		expect(attached.representations).toEqual([expect.objectContaining({
			kind: 'SPRITE_ATLAS', levelSize: 64, artifactRef: 'atlases/sprite_atlas_64.png',
			lightingProfiles: ['dawn', 'night'], azimuthsDeg: [0, 45, 90, 135, 180, 225, 270, 315]
		})]);
	});

	it('rejects a sprite manifest that changes logical object identity or escapes its asset directory', () => {
		const authoring = buildSceneAssetAuthoringFromTaxonomyRecipeV1(buildTaxonomyPrimitiveRecipeV1('pa:object.vehicle.car'));
		const manifest = {
			schema: 'atlas.synthetic-sprite-mipmap-pyramid.v1', canonicalAuthority: false, sourceObjectId: 'car-red',
			atlasLayout: { columns: 8, rows: 3 },
			atlasLevels: [{ size: 64, width: 512, height: 192, file: 'atlases/sprite.png', byteLength: 2048, sha256: 'a'.repeat(64) }],
			frames: [{ profileId: 'day', azimuthDeg: 0, sourceObjectId: 'car-red' }]
		};
		expect(() => attachSpriteMipManifestToSceneAssetAuthoringV1(authoring, manifest, 'car-blue')).toThrow(/OBJECT_ID_MISMATCH/);
		expect(() => attachSpriteMipManifestToSceneAssetAuthoringV1(authoring, {
			...manifest, atlasLevels: [{ ...manifest.atlasLevels[0], file: '../other/sprite.png' }]
		}, 'car-red')).toThrow();
	});
});
