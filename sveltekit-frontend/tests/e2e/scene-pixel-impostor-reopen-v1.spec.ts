import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

test.use({ viewport: { width: 1480, height: 980 }, serviceWorkers: 'block',
	launchOptions: { args: ['--enable-unsafe-swiftshader', '--enable-unsafe-webgpu'] } });

test('synthetic car mesh and directional sprite keep identity through local save and fresh-page reopen', async ({ browser, baseURL }, info) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	const rendererBackends: string[] = [];
	const rendererFallbackReasons: (string | null)[] = [];
	const rendererConsoleMessages: string[] = [];
	const open = async () => {
		const page = await browser.newPage({ baseURL, serviceWorkers: 'block', viewport: { width: 1480, height: 980 } });
		page.on('pageerror', (error) => errors.push(error.message));
		page.on('console', (message) => {
			if (/WebGPU|WebGLBackend|WebGPURenderer/i.test(message.text())) rendererConsoleMessages.push(message.text().slice(0, 300));
		});
		await page.goto('/demos/scene-encoder', { waitUntil: 'domcontentloaded' });
		await expect(page.locator('.se-chips')).toContainText(/Three\.js · (WebGPU|WebGL2) \+ TSL/, { timeout: 30_000 });
		const backendCanvas = page.locator('canvas[data-renderer-backend="webgpu"], canvas[data-renderer-backend="webgl2"]');
		await expect(backendCanvas).toBeVisible({ timeout: 30_000 });
		rendererBackends.push((await backendCanvas.getAttribute('data-renderer-backend')) ?? 'missing');
		rendererFallbackReasons.push(await backendCanvas.getAttribute('data-renderer-fallback-reason'));
		await expect(page.getByTestId('pixel-lod-fixture')).toBeVisible();
		await expect(page.locator('.se-keyframe img').first()).toBeVisible({ timeout: 65_000 });
		return page;
	};

	const page = await open();
	await page.getByTestId('load-pixel-fixture').click();
	await expect(page.getByTestId('pixel-fixture-status')).toContainText('car-red · mesh · day · 24 directional cells · synthetic', { timeout: 30_000 });
	await page.getByLabel('Pixel fixture representation').selectOption('sprite');
	await page.getByLabel('Pixel fixture lighting profile').selectOption('night');
	await expect(page.getByTestId('pixel-fixture-status')).toContainText('car-red · sprite · night · 24 directional cells · synthetic');
	await page.getByRole('slider', { name: 'Timeline frame' }).fill('150');
	await expect(page.getByTestId('viewport')).toHaveAttribute('data-frame', '150');
	await page.getByTestId('viewport').screenshot({ path: info.outputPath('pixel-sprite-night.png') });

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export Edit Manifest' }).click();
	const file = info.outputPath('pixel-fixture.json.gz');
	await (await download).saveAs(file);
	const bundle = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
	const savedProject = bundle.manifest.project;
	expect(savedProject.manifest.settings.pixelFixture).toEqual({
		objectId: 'car-red',
		sourceSha256: 'd1c5d2de40b89da0307045ad061b18f2f72c9d9b2aa1dab0b510475e66d3b9d4',
		atlasSha256: 'e9ec2ad36e901576a5b1be9d635963ce7823ea7ea5c0fb722b2f409d4df8a59b',
		profile: 'night', representation: 'sprite'
	});
	await page.close();

	const reopened = await open();
	await reopened.getByTestId('open-edit-bundle').setInputFiles(file);
	await expect(reopened.locator('p.se-status')).toContainText('Opened pixel-fixture.json.gz');
	await expect(reopened.getByTestId('pixel-fixture-status')).toContainText('car-red · sprite · night · 24 directional cells · synthetic', { timeout: 30_000 });
	await expect(reopened.getByLabel('Pixel fixture representation')).toHaveValue('sprite');
	await expect(reopened.getByLabel('Pixel fixture lighting profile')).toHaveValue('night');
	await reopened.getByTestId('viewport').screenshot({ path: info.outputPath('pixel-sprite-night-reopened.png') });
	const againDownload = reopened.waitForEvent('download');
	await reopened.getByRole('button', { name: 'Export Edit Manifest' }).click();
	const againFile = info.outputPath('pixel-fixture-reopened.json.gz');
	await (await againDownload).saveAs(againFile);
	const again = JSON.parse(gunzipSync(await readFile(againFile)).toString('utf8'));
	expect(again.manifest.project).toEqual(savedProject);
	expect(again.manifest.project.sha256).toBe(savedProject.sha256);
	expect(errors).toEqual([]);
	const receipt = info.outputPath('pixel-fixture-reopen-receipt.json');
	await writeFile(receipt, JSON.stringify({
		objectId: 'car-red', profile: 'night', representation: 'sprite', sourceSha256: savedProject.manifest.settings.pixelFixture.sourceSha256,
		atlasSha256: savedProject.manifest.settings.pixelFixture.atlasSha256, projectSha256: savedProject.sha256,
		rendererBackends, rendererFallbackReasons, rendererConsoleMessages, errors
	}, null, 2));
	await info.attach('pixel-fixture-reopen-receipt', { path: receipt, contentType: 'application/json' });
	await reopened.close();
});
