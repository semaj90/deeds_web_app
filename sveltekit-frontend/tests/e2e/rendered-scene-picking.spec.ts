import { expect, test } from '@playwright/test';

test('picks on the exported scene match the drawn depth, and placeholders are picked by observation', async ({ page }) => {
	test.setTimeout(180_000);
	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	const result = await page.evaluate(async () => {
		const load = (name: string) => import(/* @vite-ignore */ `/src/lib/reconstruction/${name}.ts`);
		const [parse, shots, picking, fixture] = await Promise.all(['cutscene-csv-v1', 'cutscene-shots-v1', 'rendered-scene-picking-v1', 'cutscene-demo-fixture-v1'].map(load));
		const [shot] = shots.buildCutsceneShotsV1(parse.parseCutsceneCsvV1(fixture.CUTSCENE_DEMO_CSV_V1));
		return picking.checkRenderedScenePickingV1(shot, { width: 800, height: 600, fovDeg: 45, perRing: 4, step: 3 });
	});
	console.log(JSON.stringify(result));
	expect(result.objectHits).toBeGreaterThan(1000);
	expect(result.bvhDisagrees).toBe(0);
	expect(result.depthDisagrees).toEqual([]);
	// Pixels where the answer changes within a tenth of a pixel are counted apart, and must stay rare.
	expect(result.edgePixels / result.rays).toBeLessThan(0.005);
	expect(result.placeholders.wrong).toBe(0);
	expect(result.placeholders.picked).toBeGreaterThan(result.placeholders.placed / 2);
});
