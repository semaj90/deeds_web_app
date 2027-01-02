import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1480, height: 980 }, serviceWorkers: 'block' });

test('imports a locally generated relief GLB into the scene encoder and records its local reference', async ({ page }, info) => {
	test.setTimeout(120_000);
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(error.message));
	const generated = process.env.SCENE_SYNTHETIC_RELIEF_GLB;
	const filePath = generated
		? resolve(generated)
		: resolve(process.cwd(), 'tests/fixtures/scene-studio/synthetic-rigged-textured-animation.glb');
	const bytes = await readFile(filePath);
	const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
	const filename = filePath.split(/[\\/]/).at(-1)!;

	await page.goto('/demos/scene-encoder', { waitUntil: 'domcontentloaded' });
	await expect(page.locator('.se-keyframe img').first()).toBeVisible({ timeout: 65_000 });
	const drop = page.getByTestId('scene-local-asset-drop');
	await drop.locator('input[type="file"]').setInputFiles({
		name: filename,
		mimeType: 'model/gltf-binary',
		buffer: bytes
	});
	await expect(drop.getByRole('status')).toContainText(filename, { timeout: 30_000 });
	await expect(page.getByTestId('imported-asset-status')).toContainText('added');
	await expect(page.getByTestId('viewport')).toBeVisible();

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export Edit Manifest' }).click();
	const bundlePath = info.outputPath('local-relief-bundle.json.gz');
	await (await download).saveAs(bundlePath);
	const bundle = JSON.parse(gunzipSync(await readFile(bundlePath)).toString('utf8'));
	const asset = bundle.manifest.assets.find((entry: { sha256: string }) => entry.sha256 === digest);
	expect(asset).toMatchObject({
		source: 'local-file',
		format: 'glb',
		name: filename,
		byteLength: bytes.byteLength,
		sha256: digest
	});
	expect(bundle.manifest.assetBytesIncluded).toBe(false);
	await expect(page.locator('body')).toContainText('1 mesh references');
	await page.getByTestId('viewport').screenshot({ path: info.outputPath('local-relief-import.png') });
	expect(errors, errors.join('\n')).toEqual([]);
	await info.attach('local-relief-import-reference', { path: bundlePath, contentType: 'application/gzip' });
});
