import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';

test.use({ viewport: { width: 1480, height: 980 }, serviceWorkers: 'block',
	launchOptions: { args: ['--enable-unsafe-swiftshader'] } });

test('edit actor and camera splines, track landmarks and reopen the motion project', async ({ browser, baseURL }, info) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	const open = async () => {
		const page = await browser.newPage({ baseURL, serviceWorkers: 'block', viewport: { width: 1480, height: 980 } });
		page.on('pageerror', e => errors.push(e.message));
		await page.goto('/demos/scene-encoder', { waitUntil: 'domcontentloaded' });
		await expect(page.locator('.se-keyframe img').first()).toBeVisible({ timeout: 65_000 });
		await expect(page.getByTestId('motion-demo')).toBeEnabled();
		return page;
	};
	const save = async (page: Page, name: string) => {
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Export Edit Manifest' }).click();
		const file = info.outputPath(name + '.json.gz');
		await (await download).saveAs(file);
		const bundle = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
		return { file, bundle, project: bundle.manifest.project };
	};
	const page = await open();
	await page.getByTestId('motion-demo').click();
	const panel = page.getByTestId('scene-motion-panel');
	await panel.locator('summary').filter({ hasText: 'humanoid-01' }).click();
	await panel.getByLabel('motion/humanoid-01 landmark').selectOption('left_wrist');
	await panel.locator('details[open]').getByLabel('Start s').fill('2.5');
	await panel.locator('details[open]').getByLabel('Start s').press('Tab');
	await page.getByTestId('pose-toggle').check();
	await expect(page.getByTestId('pose-overlay').locator('circle')).toHaveCount(17);
	const pin = page.getByTestId('motion-landmark');
	await expect(pin).toContainText('left wrist');
	const initial = await pin.getAttribute('data-world');
	await page.getByTestId('pose-toggle').uncheck();
	await page.getByRole('button', { name: 'Edit paths overhead' }).click();
	const view = page.getByTestId('viewport');
	for (const line of [page.getByTestId('pose-toggle').locator('..'), page.getByTestId('scene-pick-status')]) {
		await expect(line).toHaveCSS('color', 'rgb(250, 248, 243)');
		await expect(line).toHaveCSS('background-color', 'rgb(38, 38, 36)');
	}
	await view.scrollIntoViewIfNeeded();
	const drag = async (label: string, cancel = false) => {
		const button = view.getByRole('button', { name: label, exact: true });
		await expect(button).toBeVisible();
		await expect(button).toHaveCSS('color', 'rgb(255, 255, 255)');
		const oldValue = await button.getAttribute('data-point');
		let rect = (await button.boundingBox())!;
		// The overhead view re-projects handles a few frames after the toggle click; wait until the box holds still.
		let unchanged = 0;
		await expect.poll(async () => {
			await page.waitForTimeout(200);
			const next = (await button.boundingBox())!;
			unchanged = next.x === rect.x && next.y === rect.y ? unchanged + 1 : 0;
			rect = next;
			return unchanged;
		}, { timeout: 15000 }).toBeGreaterThanOrEqual(3);
		await page.mouse.move(rect.x + rect.width/2, rect.y + rect.height/2);
		await page.mouse.down();
		await page.mouse.move(rect.x + rect.width/2 + 35, rect.y + rect.height/2 + 6, { steps: 4 });
		await expect(button).not.toHaveAttribute('data-point', oldValue!);
		if (cancel) await page.keyboard.press('Escape');
		await page.mouse.up();
		if (cancel) await expect(button).toHaveAttribute('data-point', oldValue!);
		const point = (await button.getAttribute('data-point'))!.split(',').map(Number);
		expect(point[1]).toBe(Number(oldValue!.split(',')[1]));
		return point;
	};
	await drag('sedan-01 point 2', true);
	const car = await drag('sedan-01 point 2');
	const camera = await drag('Camera point 2');
	await view.screenshot({ path: info.outputPath('overhead.png') });
	await page.getByRole('button', { name: 'Return to camera' }).click();
	await page.getByRole('button', { name: 'Next collision' }).click();
	await expect(page.getByTestId('motion-contacts')).toContainText('Overlap at frame');
	const overlap = await page.getByTestId('motion-contacts').innerText();
	const collisionFrame = await view.getAttribute('data-frame');
	expect(overlap).toContain(`Overlap at frame ${collisionFrame} ·`);
	expect(overlap).toMatch(/(sedan|humanoid)-01 ↔ \S+/);
	const timeline = page.getByRole('slider', { name: 'Timeline frame' });
	await timeline.fill('135');
	await expect(view).toHaveAttribute('data-frame','135');
	await expect(pin).toBeVisible();
	await expect(pin).not.toHaveAttribute('data-world',initial!);
	const world = await pin.getAttribute('data-world');
	const saved = await save(page, 'saved');
	const settings = saved.project.manifest.settings;
	expect(settings.frame).toBe(135);
	expect(settings.durationMs).toBe(20000);
	expect(settings.motions[0].path.points[1]).toEqual(car);
	expect(settings.cameraSpline[1].position).toEqual(camera);
	expect(settings.motions[1].landmark).toBe('left_wrist');
	expect(settings.motions[1].path.startMs).toBe(2500);
	await page.close();
	const reopened = await open();
	await expect(reopened.getByTestId('motion-landmark')).toHaveCount(0);
	// Reject an otherwise valid motion edit if its saved digest is stale.
	const tampered = structuredClone(saved.bundle);
	tampered.manifest.project.manifest.settings.motions[0].path.points[1][0] += 0.125;
	await reopened.getByTestId('open-edit-bundle').setInputFiles({
		name: 'tampered.json.gz', mimeType: 'application/gzip', buffer: gzipSync(JSON.stringify(tampered))
	});
	await expect(reopened.locator('p.se-status')).toContainText('SCENE_EDITOR_BUNDLE_DIGEST_MISMATCH');
	await expect(reopened.getByTestId('motion-landmark')).toHaveCount(0);
	await expect(reopened.getByTestId('viewport')).toHaveAttribute('data-frame','0');
	await reopened.getByTestId('open-edit-bundle').setInputFiles(saved.file);
	await expect(reopened.locator('p.se-status')).toContainText('Opened saved.json.gz');
	await expect(reopened.getByTestId('viewport')).toHaveAttribute('data-frame','135');
	await expect(reopened.getByTestId('motion-landmark')).toHaveAttribute('data-world',world!);
	await reopened.getByTestId('viewport').screenshot({ path: info.outputPath('reopened.png') });
	const again = await save(reopened, 'reopened');
	expect(again.project).toEqual(saved.project);
	expect(again.bundle.manifest).toEqual(saved.bundle.manifest);
	expect(again.bundle.sha256).toBe(saved.bundle.sha256);
	expect(errors).toEqual([]);
	const receipt = info.outputPath('motion-readback.json');
	await writeFile(receipt, JSON.stringify({ car, camera, world, overlap, errors, frame:135, tamperedBundleRejected:true,
		projectSha256:again.project.sha256, bundleSha256:again.bundle.sha256 }, null, 2));
	await info.attach('motion-readback', { path:receipt, contentType:'application/json' });
	await reopened.close();
});
