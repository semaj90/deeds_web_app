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
	const canvas = page.getByRole('dialog').locator('canvas.three-crime-canvas');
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

test('scene markers open and close cutscenes by walking and by click', async ({ page }) => {
	const problems: string[] = [];
	const writes: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
	page.on('request', (request) => { if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`); });

	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Show marker scene' }).click();
	await expect(page.locator('canvas.three-crime-canvas').first()).toHaveAttribute('data-guide', 'rigged', { timeout: 20_000 });
	const dialog = page.getByRole('dialog');
	await expect(dialog).toHaveCount(0);

	// Walking in opens at the first shot, and walking on closes it.
	await page.getByRole('button', { name: 'Walk the scene' }).click();
	await expect(dialog.getByRole('heading', { name: 'The desk' })).toBeVisible({ timeout: 15_000 });
	await expect(dialog.locator('[data-shot]')).toHaveAttribute('data-shot', 'shot-1');
	await expect(dialog.getByRole('heading', { name: 'The desk' })).toHaveCount(0, { timeout: 15_000 });

	// The far marker has no cutscene.
	await expect(dialog.getByText('This cutscene has no shots.')).toBeVisible({ timeout: 15_000 });
	await expect(dialog).toHaveCount(0, { timeout: 15_000 });
	await page.getByRole('button', { name: 'Walk the scene' }).click({ timeout: 15_000 });

	// A click keeps it open; only the cited tip shows, and the choice survives reopening.
	await page.getByRole('button', { name: 'The desk' }).click();
	await expect(dialog.getByText('AI suggestions, not findings')).toBeVisible();
	await expect(dialog.locator('[data-tip]')).toHaveCount(1);
	await expect(dialog.getByText('The clerk took the file.')).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Keep' }).click();
	await page.screenshot({ path: `${test.info().outputDir}/marker.png` });
	await dialog.getByRole('button', { name: 'Close cutscene' }).click();
	await expect(dialog).toHaveCount(0);
	await page.getByRole('button', { name: 'The desk' }).click();
	await expect(dialog.getByRole('button', { name: 'Keep' })).toHaveAttribute('aria-pressed', 'true');

	expect(problems).toEqual([]);
	expect(writes).toEqual([]);
});

test('an actor and camera with CSV paths move on screen', async ({ page }) => {
	const problems: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	// Give only the first shot paths; the shared demo fixture stays still.
	await page.route(/cutscene-demo-fixture-v1\.ts/, async (route) => {
		const response = await route.fetch();
		const body = (await response.text())
			.replace('actor_pos,prop_pos', 'actor_pos,prop_pos,actor_path,camera_path')
			.replace('-2 0 0,1 0 0', '-2 0 0,1 0 0,0 0 1;2 0 0,2 2.6 7;4 2.6 5')
			.replace('close,case file,0 0 0,1 0 0', 'close,case file,0 0 0,1 0 0,,')
			.replace('0 0 -2,1 0 0', '0 0 -2,1 0 0,,');
		await route.fulfill({ response, body });
	});
	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Open cutscene' }).click();
	const canvas = page.getByRole('dialog').locator('canvas.three-crime-canvas');
	const pictures: string[] = [];
	for (const [time, at] of [['0', '-2.00 0.00 0.00'], ['750', '0.00 0.00 1.00'], ['1490', /^1\.9\d 0\.00 0\.0\d$/]] as const) {
		await page.getByLabel('Cutscene time').fill(time);
		await expect(canvas).toHaveAttribute('data-shot-actor-at', at);
		await page.waitForTimeout(300);
		pictures.push((await canvas.screenshot({ path: `${test.info().outputDir}/moving-${time}.png` })).toString('base64'));
	}
	expect(new Set(pictures).size).toBe(3);
	await page.getByRole('button', { name: 'Next shot' }).click();
	await expect(canvas).not.toHaveAttribute('data-shot-actor-at');
	await expect(page.getByText('Camera track not applied')).toHaveCount(0);
	expect(problems).toEqual([]);
});
