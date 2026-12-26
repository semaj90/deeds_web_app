/**
 * Relief markers carry the depth map they were placed on. Read-only against the app: every
 * non-GET request is answered here, so nothing reaches the database or object store.
 *   RELIEF_TEST_CASE_ID=<case with an image exhibit> npx playwright test --config playwright.relief-binding.config.ts
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';

const source = `sha256:${'a'.repeat(64)}`;
const oldDepth = `sha256:${'b'.repeat(64)}`;
const newDepth = `sha256:${'c'.repeat(64)}`;

test('sends the depth digest, flags older placements and reports a conflict', async ({ page }) => {
	const caseId = process.env.RELIEF_TEST_CASE_ID;
	test.skip(!caseId, 'RELIEF_TEST_CASE_ID is not set');
	const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#7f7f7f' } }).png().toBuffer();
	const errors: string[] = [];
	const saves: { method: string; body: any }[] = [];
	page.on('pageerror', (error) => errors.push(error.message));

	await page.route('**/*', (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 200, json: { success: true } })));
	await page.route(/\/api\/evidence\/[^/]+\/download/, (route) => route.fulfill({ contentType: 'image/png', body: png }));
	await page.route(/\/api\/evidence\/[^/]+\/depth-map/, (route) => route.fulfill({ contentType: 'image/png', body: png, headers: { 'X-Depth-Sha256': newDepth } }));
	await page.route(/\/api\/evidence\/[0-9a-f-]{36}$/, (route) => route.fulfill({ json: {
		id: new URL(route.request().url()).pathname.split('/').at(-1), caseId, title: 'Fixture image', fileName: 'fixture.png',
		fileType: 'image/png', mimeType: 'image/png', hash: source,
		aiAnalysis: { depthAnalysis: { sourceRevision: source, depthMapUrl: 'seaweed://fixture/evidence/depth.png' } },
	} }));
	await page.route(/\/scenes\/[^/]+\/markers/, (route) => {
		const request = route.request();
		if (request.method() === 'GET') {
			const evidenceId = decodeURIComponent(request.url()).match(/evidence:([0-9a-f-]{36})/)?.[1];
			return route.fulfill({ json: { success: true, message: 'OK', data: { markers: [{
				markerId: randomUUID(), evidenceId, label: 'Earlier marker', revision: 1, position: { x: 0.3, y: 0.3, z: 0 },
				anchor: { kind: 'IMAGE_UV', u: 0.3, v: 0.3 }, anchorStatus: 'DRAFT',
				provenance: { sourceRevision: source, sourceSha256: source, depthSha256: oldDepth },
			}] } } });
		}
		saves.push({ method: request.method(), body: request.postDataJSON() });
		return route.fulfill({ status: 409, json: { success: false, message: 'MARKER_CONFLICT', data: { currentRevision: 4 } } });
	});

	await page.goto(`/cases/${caseId}/board`);
	const card = page.getByRole('button', { name: /^Select .*\.(png|jpe?g|webp); press Enter to open details/i }).first();
	await expect(card).toBeVisible({ timeout: 60_000 });
	const relief = page.getByRole('button', { name: '3D relief', exact: true });
	// The card reacts only after hydration, and a second Enter would reopen the dialog and reset the view.
	await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
	await card.press('Enter');
	await relief.waitFor({ timeout: 30_000 });
	await relief.press('Enter');
	await expect(page.locator('.e3d-sub').first()).toContainText('stored monocular depth', { timeout: 60_000 });
	await expect(page.getByTestId('e3d-stale-depth')).toContainText('1 marker(s)', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Place marker' }).click();
	// Enter on the focused canvas places a marker at the centre of the relief surface.
	await page.locator('.evidence-relief-embed canvas').first().focus();
	await page.keyboard.press('Enter');

	await expect.poll(() => saves.length, { timeout: 20_000 }).toBeGreaterThan(0);
	expect(saves[0].body.provenance).toEqual({ sourceRevision: source, sourceSha256: source, depthSha256: newDepth });
	expect(saves[0].body.anchor.kind).toBe('IMAGE_UV');
	expect(saves[0].body.anchor.u).toBeCloseTo(0.5, 1);
	await expect(page.getByTestId('e3d-save-status')).toContainText('Conflict');
	expect(errors).toEqual([]);
});
