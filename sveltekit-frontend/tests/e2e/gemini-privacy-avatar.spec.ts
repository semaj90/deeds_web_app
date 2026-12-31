import { expect, test } from '@playwright/test';

const assets = '/demos/cutscene-shots/gemini-privacy';

test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } });

test('scrubs 192 covered frames and picks their live Three.js avatars', async ({ page, request }) => {
	test.setTimeout(180_000);
	const url = await request.get(assets + '/manifest.json');
	expect(url.ok()).toBe(true);
	const { frames } = await url.json() as { frames: { frame: number; x: number; y: number; width: number; height: number; coverCheck: [number, number] }[] };
	expect(frames).toHaveLength(192);
	const denied = await request.get(assets + '/source.mp4');
	expect(denied.status()).toBe(404);
	const media = new Set<string>();
	page.on('request', (event) => {
		const pathname = new URL(event.url()).pathname;
		if (pathname.startsWith(assets)) media.add(pathname);
	});
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	await page.goto('/demos/cutscene-shots');
	await page.getByRole('button', { name: 'Open privacy preview' }).click();
	const canvas = page.getByLabel('Gemini privacy avatar preview');
	const slider = page.getByRole('slider', { name: 'Preview frame' });
	const selected = page.getByRole('status').filter({ hasText: 'Selected avatar part:' });
	const missed = page.getByRole('status').filter({ hasText: 'No avatar part at this point.' });
	await expect(canvas).toHaveAttribute('data-frame', '0');
	for (const row of frames) {
		if (row.frame) await slider.press('ArrowRight');
		await expect(canvas).toHaveAttribute('data-frame', String(row.frame));
		const sampled = await canvas.evaluate((element: HTMLCanvasElement, point) => {
			const context = element.getContext('2d')!;
			return {
				cover: Array.from(context.getImageData(...point, 1, 1).data),
				background: Array.from(context.getImageData(2, 2, 1, 1).data)
			};
		}, row.coverCheck);
		expect(sampled.cover[3], 'Opaque cover at frame ' + row.frame).toBe(255);
		const intended = [27, 34, 44];
		expect(Math.max(...intended.map((channel, i) => Math.abs(channel - sampled.cover[i])))).toBeLessThanOrEqual(6);
		expect(sampled.background[3]).toBe(255);
		const bounds = await canvas.boundingBox();
		expect(bounds).not.toBeNull();
		const { width, height } = bounds!;
		let hit = false;
		for (const [dx, dy] of [[0, 0],[0, -0.12],[0, 0.12],[0.11, 0],[-0.11, 0],[0, -0.22],[0, 0.22]]) {
			await canvas.click({ position: { x: (row.x + row.width * dx) * width / 1280, y: (row.y + row.height * dy) * height / 720 } });
			if (await selected.isVisible()) { hit = true; break; }
		}
		expect(hit, 'BVH hit at frame ' + row.frame).toBe(true);
		await canvas.click({ position: { x: row.x > 640 ? 1 : width - 2, y: 2 } });
		await expect(missed).toBeVisible();
	}
	expect(media.size).toBe(385);
	expect([...media].every((name) => /\/(?:manifest\.json|plate-\d{3}\.jpg|depth-\d{3}\.png)$/.test(name))).toBe(true);
	await expect(page.getByLabel('Displayed frame')).toHaveText('Frame 192 / 192 · 7.958 s');
	await slider.press('Home');
	await expect(canvas).toHaveAttribute('data-frame', '0');
	await slider.press('End');
	await expect(canvas).toHaveAttribute('data-frame', '191');
	await page.screenshot({ path: test.info().outputPath('gemini-privacy-last.png') });
	await page.getByRole('button', { name: 'Close privacy preview' }).click();
	await expect(canvas).toHaveCount(0);
	await page.getByRole('button', { name: 'Open privacy preview' }).click();
	await expect(canvas).toHaveAttribute('data-frame', '0');
	expect(errors).toEqual([]);
});

