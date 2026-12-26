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
	await expect(dialog.getByText('None for this shot.')).toBeVisible(); // the tip is about shot 2 (DET-03)
	await dialog.getByRole('button', { name: 'Next shot' }).click();
	await expect(dialog.locator('[data-tip]')).toHaveCount(1);
	await expect(dialog.getByText('The clerk took the file.')).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Keep' }).click();
	await page.screenshot({ path: `${test.info().outputDir}/marker.png` });
	await dialog.getByRole('button', { name: 'Close cutscene' }).click();
	await expect(dialog).toHaveCount(0);
	await page.getByRole('button', { name: 'The desk' }).click();
	await dialog.getByRole('button', { name: 'Next shot' }).click();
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

test('selecting an object shows where it came from (DET-02)', async ({ page }) => {
	const writes: string[] = [];
	const problems: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
	page.on('request', (request) => { if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`); });
	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Show marker scene' }).click();
	const canvas = page.locator('canvas.three-crime-canvas').first();
	await expect(canvas).toHaveAttribute('data-shot-objects', 'crate chair', { timeout: 20_000 });
	await expect(canvas).toHaveAttribute('data-guide', 'rigged', { timeout: 20_000 });
	const origin = page.getByTestId('object-origin');
	await expect(origin).toHaveCount(0);

	await page.getByRole('button', { name: 'Chair', exact: true }).click();
	await expect(origin).toContainText('Illustrative, no evidence link');
	await expect(origin).toContainText('Not recorded');

	// Find the crate, the yellow box in the right half, in the picture and click it there.
	const picture = (await canvas.screenshot({ path: `${test.info().outputDir}/objects.png` })).toString('base64');
	const at = await page.evaluate(async (png) => {
		const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
		const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, image.height);
		let x = 0, y = 0, n = 0;
		for (let i = 0; i < data.length; i += 4) {
			const px = (i / 4) % image.width;
			if (px > image.width / 2 && data[i]! > 140 && data[i + 1]! > 90 && data[i + 2]! < 70) { x += px; y += Math.floor(i / 4 / image.width); n++; }
		}
		return { x: x / n, y: y / n, n };
	}, picture);
	expect(at.n).toBeGreaterThan(200);
	await canvas.click({ position: { x: at.x, y: at.y } });
	await expect(origin).toContainText('Crate');
	await expect(origin).toContainText('Observed');
	await expect(origin).toContainText('fixture-observation-1');
	await expect(origin).toContainText('1.250 s');
	await expect(page.getByTestId('object-tips').getByRole('listitem')).toHaveText([/Based on crate/]);
	await expect(page.getByText('The crate was moved on purpose.')).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Crate', exact: true })).toHaveAttribute('aria-pressed', 'true');
	expect(problems).toEqual([]);
	expect(writes).toEqual([]);
});

test('a scene time always gives the same picture (SCENE-DYN-02)', async ({ page }) => {
	const writes: string[] = [];
	const problems: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
	page.on('request', (request) => { if (request.method() !== 'GET') writes.push(`${request.method()} ${request.url()}`); });
	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Show moving scene' }).click();
	const canvas = page.locator('canvas.three-crime-canvas');
	await expect(canvas).toHaveAttribute('data-guide', 'rigged', { timeout: 20_000 });
	await expect(canvas).toHaveAttribute('data-dynamics-at', '0', { timeout: 20_000 });
	await expect(page.getByTestId('packed-sizes')).toContainText('25 poses, 400 bytes packed');
	const slider = page.getByLabel('Scene time');
	const shoot = async (ms: number) => {
		await slider.fill(String(ms));
		await expect(canvas).toHaveAttribute('data-dynamics-at', String(ms));
		await page.waitForTimeout(400);
		return canvas.screenshot({ path: `${test.info().outputDir}/at-${ms}.png` });
	};
	const early = await shoot(1500);
	await page.waitForTimeout(700);
	expect((await canvas.screenshot()).equals(early)).toBe(true); // nothing moves on its own
	const late = await shoot(5500);
	expect(late.equals(early)).toBe(false);
	expect((await shoot(1500)).equals(early)).toBe(true);
	expect(problems).toEqual([]);
	expect(writes).toEqual([]);
});

test('the mode-7 floor turns, zooms and switches off cleanly (REG-OPT-13)', async ({ page }) => {
	const problems: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
	await page.goto('/demos/cutscene-shots', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Show moving scene' }).click();
	const canvas = page.locator('canvas.three-crime-canvas');
	await expect(canvas).toHaveAttribute('data-guide', 'rigged', { timeout: 20_000 });
	const shoot = async () => { await page.waitForTimeout(400); return canvas.screenshot(); };
	const toggle = page.getByLabel('Mode 7 tile floor');
	await toggle.scrollIntoViewIfNeeded(); // scrolling moves the page's fixed corner button across the picture
	const plain = await shoot();
	await toggle.check();
	await expect(canvas).toHaveAttribute('data-floor', 'mode-7');
	const tiled = await shoot();
	expect(tiled.equals(plain)).toBe(false);
	await page.getByLabel('Floor turn').fill('70');
	const turned = await shoot();
	expect(turned.equals(tiled)).toBe(false);
	await page.getByLabel('Floor zoom').fill('2');
	expect((await shoot()).equals(turned)).toBe(false);
	await toggle.uncheck();
	await expect(canvas).not.toHaveAttribute('data-floor', 'mode-7');
	expect((await shoot()).equals(plain)).toBe(true);
	expect(problems).toEqual([]);
});
