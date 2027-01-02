// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	BSP_TAXONOMY_RETRIEVAL_REVISION_V1,
	buildSceneBspTaxonomyIndexV1,
	querySceneObjectsByTaxonomyAndViewV1,
	type TaxonomyBoundedSceneObjectV1
} from './bsp-taxonomy-retrieval-v1.js';

describe('bsp-taxonomy-retrieval-v1', () => {
	it('indexes all 24 classroom retrieval-manifest objects in an L1D-fit BSP and queries by taxonomy + viewer position', () => {
		const manifestPath = resolve(process.cwd(), 'static/parent-atlas/retrieval-scenes-v1/retrieval-manifest.json');
		const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
			scenes: Array<{ sceneId: string; objects: TaxonomyBoundedSceneObjectV1[] }>;
		};
		const classroom = manifest.scenes.find((s) => s.sceneId === 'classroom')!;
		expect(classroom.objects).toHaveLength(24);

		const index = buildSceneBspTaxonomyIndexV1(classroom.objects);
		expect(index.revision).toBe(BSP_TAXONOMY_RETRIEVAL_REVISION_V1);
		expect(index.cacheBudget.tier).toBe('L1D_FIT');

		// Query all furniture/prop objects visible from front of classroom, ordered front-to-back
		const allHits = querySceneObjectsByTaxonomyAndViewV1(index, {
			viewerPosition: [0, 1.6, 4.0],
			maxResults: 24
		});
		expect(allHits).toHaveLength(24);
		for (let i = 1; i < allHits.length; i++) {
			expect(allHits[i]!.distance).toBeGreaterThanOrEqual(allHits[i - 1]!.distance);
		}

		// Filter by taxonomy prefix + spatial frustum predicate (Z < 0 half of room)
		const backHalfWalls = querySceneObjectsByTaxonomyAndViewV1(index, {
			viewerPosition: [0, 1.6, 4.0],
			conceptPrefix: 'pa:space.structure.',
			intersectsFrustum: (c) => c.position[2] < 0
		});
		expect(backHalfWalls.length).toBeGreaterThan(0);
		expect(backHalfWalls.every((h) => h.conceptId.startsWith('pa:space.structure.'))).toBe(true);
	});
});
