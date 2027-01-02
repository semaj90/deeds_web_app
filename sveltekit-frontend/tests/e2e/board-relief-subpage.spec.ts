import { test, expect } from '@playwright/test';

/**
 * Diagnostic for /cases/:id/board/relief (demo beside the evidence board).
 * The board header link must reach it; the page must show exactly one honest state: image list (with depth/no-depth
 * badges), an empty-case message, or a load error. A no-depth image must never render a relief.
 */
const KNOWN = /ERR_UNKNOWN_URL_SCHEME @ minio:\/\/|\[board-persistence\] IndexedDB save failed/;

test('board header link opens the relief demo and it shows an honest state', async ({ page }, info) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()} @ ${m.location().url}`); });

	await page.goto('/cases');
	const link = page.locator('a[href^="/cases/"]').filter({ hasNot: page.locator('[href$="/new"]') }).first();
	await expect(link).toBeVisible({ timeout: 30_000 });
	const id = ((await link.getAttribute('href')) ?? '').split('/').filter(Boolean)[1];

	await page.goto(`/cases/${id}/board`);
	const demo = page.getByTestId('relief-demo-link');
	await expect(demo).toBeVisible({ timeout: 30_000 });
	await demo.click();
	await expect(page).toHaveURL(new RegExp(`/cases/${id}/board/relief$`));

	const items = page.getByTestId('relief-item');
	const empty = page.getByTestId('relief-empty');
	const loadErr = page.getByTestId('relief-load-error');
	await expect(items.first().or(empty).or(loadErr)).toBeVisible({ timeout: 30_000 });
	expect(await loadErr.count(), 'relief page reported a load error').toBe(0);

	const n = await items.count();
	console.log('RELIEF ITEMS:', n, 'EMPTY:', await empty.count());
	if (n > 0) {
		// Whichever item is selected must be either a rendered viewer (has depth) or an explicit no-depth notice.
		const viewer = page.getByTestId('depth-relief').or(page.getByTestId('saved-spatial-primitive'));
		const noDepth = page.getByTestId('relief-no-depth');
		await expect(viewer.or(noDepth)).toBeVisible({ timeout: 30_000 });
		if (await viewer.count()) {
			await expect(viewer).not.toHaveAttribute('data-backend', 'none', { timeout: 30_000 });
			const box = await viewer.boundingBox();
			expect(box?.width ?? 0).toBeGreaterThan(300);
		}
		// Clicking each item keeps the page in a valid state.
		for (let i = 0; i < Math.min(n, 3); i++) {
			await items.nth(i).click();
			await expect(page.getByTestId('depth-relief').or(page.getByTestId('saved-spatial-primitive')).or(page.getByTestId('relief-no-depth'))).toBeVisible({ timeout: 30_000 });
		}
	}
	await page.screenshot({ path: process.env.RELIEF_SHOT ?? info.outputPath('relief.png') });
	const unexpected = errors.filter((e) => !KNOWN.test(e) && !/^\s+at /.test(e));
	expect(unexpected, unexpected.join('\n')).toEqual([]);
});

/** Fails when the saved mesh does not load: a visible viewer container is not enough. */
test('a saved mesh renders, supports orbit and pan, and reopens from binary bytes', async ({ page }, testInfo) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	const id = process.env.RELIEF_MESH_CASE_ID ?? '8b2b2737-7477-4ffd-baec-d5367ffaa63f';
	await page.goto(`/cases/${id}/board/relief`);
	const item = page.getByTestId('relief-item').filter({ hasText: /saved mesh/i }).first();
	await expect(page.getByTestId('relief-item').first().or(page.getByTestId('relief-empty')).or(page.getByTestId('relief-load-error'))).toBeVisible({ timeout: 30_000 });
	test.skip((await item.count()) === 0, `case ${id} has no saved mesh`);

	const wire = page.waitForResponse((r) => /\/spatial-primitives\//.test(r.url()), { timeout: 30_000 });
	await page.reload();
	await item.click();
	const response = await wire;
	expect(response.status()).toBe(200);
	expect(response.headers()['content-type']).toBe('application/octet-stream');
	expect(response.headers()['x-spatial-schema']).toBe('atlas.spatial-primitive-read.v1');
	expect(response.headers()['x-spatial-source-revision']).toMatch(/^sha256:[a-f0-9]{64}$/);

	const viewer = page.getByTestId('saved-spatial-primitive');
	const status = viewer.getByRole('status');
	await expect(viewer).toBeVisible();
	await expect(status).toHaveAttribute('data-state', 'ok');
	await expect(status).toContainText(/[\d,]+ vertices · [\d,]+ triangles/i, { timeout: 30_000 });
	const canvas = viewer.locator('canvas');
	await expect(canvas).toHaveCount(1);
	await expect(status).toHaveCSS('color', 'rgb(242, 238, 232)');
	const bvh = page.getByTestId('spatial-bvh-status');
	await expect(bvh).toHaveAttribute('data-state', 'ready');
	const canvasBox = await canvas.boundingBox();
	expect(canvasBox).not.toBeNull();
	await page.mouse.click(canvasBox!.x + canvasBox!.width / 2, canvasBox!.y + canvasBox!.height / 2);
	const pick = page.getByTestId('spatial-pick-details');
	await expect(pick).toBeVisible();
	await expect(pick).toContainText('Triangle');
	await expect(pick).toContainText('Barycentric');
	await expect(pick).toContainText('Mesh local XYZ');
	await expect(pick).toContainText('Scene world XYZ');
	await expect(pick).toContainText('Relative depth estimate · unscaled · not persisted');
	await expect(page.getByTestId('spatial-marker-preview')).toContainText('Illustrative surface marker preview · not saved to the case');
	const triplet = async (testId: string) => (await pick.getByTestId(testId).textContent() ?? '').split(',').map(Number);
	const barycentric = await triplet('spatial-pick-barycentric');
	const localPosition = await triplet('spatial-pick-local');
	const worldPosition = await triplet('spatial-pick-world');
	const normal = await triplet('spatial-pick-normal');
	expect(barycentric).toHaveLength(3);
	expect(barycentric.every(Number.isFinite)).toBe(true);
	expect(barycentric.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 3);
	expect(localPosition).toHaveLength(3);
	expect(localPosition.every(Number.isFinite)).toBe(true);
	expect(worldPosition).toHaveLength(3);
	expect(worldPosition.every(Number.isFinite)).toBe(true);
	expect(normal).toHaveLength(3);
	expect(Math.hypot(...normal)).toBeCloseTo(1, 3);

	// A changed canvas image proves the Three.js controls affected the rendered view.
	await page.waitForTimeout(150);
	const initial = await canvas.screenshot();
	const box = await canvas.boundingBox();
	expect(box).not.toBeNull();
	await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
	await page.mouse.down();
	await page.mouse.move(box!.x + box!.width / 2 + 95, box!.y + box!.height / 2 + 35, { steps: 8 });
	await page.mouse.up();
	await page.waitForTimeout(200);
	const orbited = await canvas.screenshot();
	expect(Buffer.compare(initial, orbited), 'left-drag should orbit the saved mesh').not.toBe(0);

	await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
	await page.mouse.down({ button: 'right' });
	await page.mouse.move(box!.x + box!.width / 2 + 45, box!.y + box!.height / 2 + 25, { steps: 6 });
	await page.mouse.up({ button: 'right' });
	await page.waitForTimeout(200);
	const panned = await canvas.screenshot();
	expect(Buffer.compare(orbited, panned), 'right-drag should pan the saved mesh').not.toBe(0);
	await page.screenshot({ path: process.env.RELIEF_SHOT ?? testInfo.outputPath('saved-spatial-primitive.png'), fullPage: true });
	expect(pageErrors, pageErrors.join('\n')).toEqual([]);
});
