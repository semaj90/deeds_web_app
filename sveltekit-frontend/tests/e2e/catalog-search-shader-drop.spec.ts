import { expect, test } from '@playwright/test';

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

test('drags a shader/texture catalog card onto the Three.js preview canvas', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (err) => errors.push(err.message));

	await page.goto('/demos/catalog-search');

	// Select a previewable object so CatalogMiniPreview3D mounts with its <canvas>
	const searchInput = page.locator('input[placeholder*="Search shaders"]');
	await searchInput.fill('oak_tree_ultra_low');
	await searchInput.press('Enter');
	await page.locator('.catalog-card').first().click();

	const dialog = page.getByRole('dialog');
	const canvas = dialog.getByLabel('3D preview canvas (drop shader or texture cards to apply)');
	await expect(canvas).toBeVisible({ timeout: 15_000 });

	// Dispatch a validated viewport-shader-drop payload onto the Three.js canvas
	await canvas.evaluate((el) => {
		const dt = new DataTransfer();
		dt.setData(
			'application/x-atlas-viewport-shader+json',
			JSON.stringify({
				schema: 'atlas.viewport-shader-drop.v1',
				shader_id: 'ocean_swell',
				title_id: 'Ocean Swell',
				tile_id: 'texture:ocean_swell',
				kind: 'texture'
			})
		);
		el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
		el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
	});

	const status = dialog.getByTestId('viewport-shader-drop-status');
	await expect(status).toBeVisible();
	await expect(status).toContainText('shader_id=ocean_swell');
	await expect(status).toContainText('title_id=Ocean Swell');
	await expect(status).toContainText('tile_id=texture:ocean_swell');
	expect(errors).toEqual([]);
});
