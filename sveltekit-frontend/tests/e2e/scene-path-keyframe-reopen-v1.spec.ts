// KF4W-06: add a who/what/why/how keyframe at a chosen second, save the local bundle, reopen, seek, read back.
// Covers the downloaded edit bundle only. Server-revision persistence (KF4W-05) is not exercised.
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

test.use({ viewport: { width: 1480, height: 980 }, serviceWorkers: 'block',
	launchOptions: { args: ['--enable-unsafe-swiftshader'] } });

const claims = {
	who: { status: 'hypothesis', text: 'Synthetic figure A walks the path', evidence: '11111111-1111-4111-8111-111111111111' },
	what: { status: 'disputed', text: 'Synthetic figure A carries a parcel', evidence: '22222222-2222-4222-8222-222222222222' },
	why: { status: 'hypothesis', text: 'Synthetic delivery round', evidence: '33333333-3333-4333-8333-333333333333' },
	how: { status: 'hypothesis', text: 'On foot from the kerb', evidence: '44444444-4444-4444-8444-444444444444' }
};

test('a path keyframe survives save, reopen and seek with all four fields', async ({ browser, baseURL }, info) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	const open = async (): Promise<Page> => {
		const page = await browser.newPage({ baseURL, serviceWorkers: 'block', viewport: { width: 1480, height: 980 } });
		page.on('pageerror', (e) => errors.push(e.message));
		await page.goto('/demos/scene-encoder', { waitUntil: 'domcontentloaded' });
		await expect(page.locator('.se-keyframe img').first()).toBeVisible({ timeout: 65_000 });
		await expect(page.getByTestId('motion-demo')).toBeEnabled();
		return page;
	};

	const page = await open();
	await page.getByTestId('motion-demo').click();
	const timeline = page.getByRole('slider', { name: 'Timeline frame' });
	await timeline.fill('135');
	const panel = page.getByTestId('scene-path-keyframes');
	await panel.getByLabel('Path').selectOption('motion/humanoid-01');
	for (const [name, claim] of Object.entries(claims)) {
		await panel.getByLabel(`${name} status`).selectOption(claim.status);
		await panel.getByLabel(`${name} statement`).fill(claim.text);
		await panel.getByLabel(`${name} evidence`).fill(claim.evidence);
	}
	await panel.getByRole('button', { name: 'Add keyframe at playhead' }).click();
	await expect(panel.getByRole('alert')).toHaveCount(0);
	const entry = panel.locator('dl');
	await expect(entry).toHaveCount(1);
	const written = await entry.innerText();

	// Save away from the keyframe so the reopened project has to be sought to it.
	await timeline.fill('0');
	await expect(entry).toHaveCount(0);
	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export Edit Manifest' }).click();
	const file = info.outputPath('keyframe.json.gz');
	await (await download).saveAs(file);
	const bundle = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'));
	expect(bundle.manifest.pathKeyframes).toHaveLength(1);
	await page.close();

	const reopened = await open();
	const again = reopened.getByTestId('scene-path-keyframes');
	await expect(again.locator('dl')).toHaveCount(0);
	await reopened.getByTestId('open-edit-bundle').setInputFiles(file);
	await expect(reopened.locator('p.se-status')).toContainText('Opened keyframe.json.gz');
	await expect(reopened.getByTestId('viewport')).toHaveAttribute('data-frame', '0');
	await expect(again.locator('dl')).toHaveCount(0);
	await reopened.getByRole('slider', { name: 'Timeline frame' }).fill('135');
	await expect(again.locator('dl')).toHaveCount(1);
	for (const [name, claim] of Object.entries(claims)) {
		const row = again.locator('dd').filter({ has: reopened.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
		await expect(row).toContainText(claim.text);
		await expect(row).toContainText(claim.status);
		await expect(row).toContainText(claim.evidence);
	}
	expect(await again.locator('dl').innerText()).toBe(written);
	await again.screenshot({ path: info.outputPath('keyframe-reopened.png') });
	expect(errors).toEqual([]);
	await reopened.close();
});
