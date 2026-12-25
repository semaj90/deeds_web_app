import { expect, test } from '@playwright/test';

test('cutscene modal steps, scrubs and plays every shot without writing', async ({ page }) => {
	const problems: string[] = [];
	const writes: string[] = [];
	const models: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
	page.on('request', (request) => {
		if (request.url().endsWith('.glb')) models.push(request.url()); if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`); });

	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Open cutscene' }).click();
	const canvas = page.locator('canvas.three-crime-canvas');
	const pictures: string[] = [];
	for (const n of [1, 2, 3]) {
		await expect(canvas).toHaveAttribute('data-shot-objects', `shot-${n}:actor shot-${n}:prop`);
		await expect(page.locator('[data-shot]')).toHaveAttribute('data-shot', `shot-${n}`);
		// Only the close shot is within the actor-model distance.
		await expect(canvas).toHaveAttribute('data-shot-actor', n === 2 ? 'model' : 'prism');
		if (n === 1) expect(models).toEqual([]);
		await page.waitForTimeout(300);
		pictures.push((await canvas.screenshot({ path: `${test.info().outputDir}/shot-${n}.png` })).toString('base64'));
		if (n < 3) await page.getByRole('button', { name: 'Next shot' }).click();
	}
	expect(new Set(pictures).size).toBe(3);
	await page.getByRole('button', { name: 'Show actor detail' }).click();
	await expect(canvas).toHaveAttribute('data-shot-actor', 'model');
	await page.getByRole('button', { name: 'Show actor detail' }).click();
	await expect(canvas).toHaveAttribute('data-shot-actor', 'prism');
	expect(models).toHaveLength(1);
	await expect(page.getByText('Camera track not applied')).toHaveCount(0);

	await page.getByLabel('Cutscene time').fill('0');
	await expect(page.locator('[data-shot]')).toHaveAttribute('data-shot', 'shot-1');
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	await expect(page.locator('[data-shot]')).toHaveAttribute('data-shot', 'shot-3', { timeout: 15_000 });
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 });
	await page.getByRole('button', { name: 'Close cutscene' }).click();
	await expect(canvas).toHaveCount(0);

	expect(problems).toEqual([]);
	expect(writes).toEqual([]);
});
