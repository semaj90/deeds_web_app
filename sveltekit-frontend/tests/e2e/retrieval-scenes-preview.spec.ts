import { expect, test } from '@playwright/test';

test.describe('Retrieval scene GLB Three.js preview', () => {
	test('loads classroom.glb from /api/reconstruction/catalog-search inside CatalogMiniPreview3D with zero page errors', async ({
		page
	}) => {
		test.setTimeout(90_000);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const resp = await page.goto('/demos/catalog-search?q=classroom', { waitUntil: 'domcontentloaded' });
		expect(resp?.status()).toBe(200);

		const card = page.getByRole('button', { name: /Classroom Scene Template/i }).first();
		await expect(card).toBeVisible({ timeout: 20_000 });
		await card.click();

		const dialog = page.getByRole('dialog');
		await expect(dialog).toBeVisible({ timeout: 15_000 });
		await expect(dialog.locator('canvas').first()).toBeVisible({ timeout: 15_000 });

		// Verify classroom.glb actually fetched, parsed by GLTFLoader, and reported mesh count in the preview label
		await expect(dialog.getByText(/Classroom Scene Template.*meshes/i).first()).toBeVisible({ timeout: 20_000 });

		// Verify Focus Scene Object selector populates named nodes and frames via camera-only + screen-space LOD
		const focusBar = dialog.getByTestId('scene-object-focus-bar');
		await expect(focusBar).toBeVisible({ timeout: 10_000 });
		const focusSelect = dialog.getByLabel('Focus scene object');
		const firstObjValue = await focusSelect.locator('option').nth(1).getAttribute('value');
		expect(firstObjValue).toBeTruthy();
		await focusSelect.selectOption(firstObjValue!);
		await expect(focusBar).toContainText(/LOD:/);
		await expect(focusBar).toContainText(/camera-only/);
		expect(pageErrors).toEqual([]);
	});
});
