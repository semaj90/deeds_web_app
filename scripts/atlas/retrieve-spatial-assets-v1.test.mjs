import assert from 'node:assert/strict';
import test from 'node:test';
import { retrieveSpatialAssetsFromTextV1 } from './retrieve-spatial-assets-v1.mjs';

test('retrieves living room sofa, table, wood floor, and windows with explicit synthetic provenance', () => {
	const res = retrieveSpatialAssetsFromTextV1({
		query: 'Add a small living room with a gray sofa, rectangular coffee table, wooden floor and two windows',
		topK: 5,
	});
	assert.equal(res.schema, 'atlas.spatial-scene-recipe.v1');
	assert.equal(res.semanticMode, 'UNAVAILABLE_LEXICAL_ONLY');
	assert.equal(res.canonicalAuthority, false);
	assert.equal(res.writesPerformed, false);
	assert.match(res.recipeSha256, /^sha256:[a-f0-9]{64}$/);
	const ids = new Set(res.selected.map((s) => s.assetId));
	assert.equal(ids.has('furn_sofa_gray_v1'), true);
	assert.equal(ids.has('furn_coffee_table_rect_v1'), true);
	assert.equal(ids.has('room_apartment_living_v1'), true);
	assert.equal(ids.has('mat_wood_floor_v1'), true);
	assert.equal(ids.has('arch_window_module_v1'), true);
	assert.equal(res.selected.every((s) => s.sourceClass === 'synthetic'), true);
});

test('hard-rejects incompatible frame and missing revision assets', () => {
	const res = retrieveSpatialAssetsFromTextV1({
		query: 'sofa',
		dictionary: [
			{
				assetId: 'bad_rev', kind: 'furniture', dictionaryRevision: '', label: 'Bad',
				tags: ['sofa'], ontologyClass: 'x', defaultDimsM: [1, 1, 1], memoryCost: 0,
				primitiveRecipe: 'box', coordinateFrameOk: true, dimensionsValid: true, evidenceRefResolved: true,
			},
			{
				assetId: 'bad_frame', kind: 'furniture', dictionaryRevision: 'v1', label: 'BadFrame',
				tags: ['sofa'], ontologyClass: 'x', defaultDimsM: [1, 1, 1], memoryCost: 0,
				primitiveRecipe: 'box', coordinateFrameOk: false, dimensionsValid: true, evidenceRefResolved: true,
			},
		],
	});
	assert.equal(res.selected.length, 0);
	assert.deepEqual(res.rejected, [
		{ assetId: 'bad_rev', reason: 'MISSING_DICTIONARY_REVISION' },
		{ assetId: 'bad_frame', reason: 'INCOMPATIBLE_COORDINATE_FRAME' },
	]);
});
