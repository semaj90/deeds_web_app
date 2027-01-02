import { expect, test } from '@playwright/test';

test.describe('Jester mouth-curve & pose-aware BVH preview', () => {
	test('loads jester-head.glb, switches visemes, bumps poseRevision, maintains ray parity, and packs UINT8/UINT4', async ({
		page
	}) => {
		test.setTimeout(90_000);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const resp = await page.goto('/demos/jester-mouth-curve', { waitUntil: 'domcontentloaded' });
		expect(resp?.status()).toBe(200);

		await expect(page.getByTestId('provenance-badge')).toContainText('DEMONSTRATIVE_ONLY');
		await expect(page.getByTestId('pose-revision')).toHaveText('1', { timeout: 20_000 });
		await expect(page.getByTestId('bvh-readout')).toContainText('morphedMeshCount1');
		await expect(page.getByTestId('bvh-readout')).toContainText('staticMeshCount0');
		await expect(page.getByTestId('morph-atlas-format')).toContainText('RGBA16F · 10L');
		const bytesText = (await page.getByTestId('morph-atlas-bytes').textContent()) ?? '';
		const [packedB, fp32B] = bytesText.split('/').map((s) => Number(s.trim()));
		expect(packedB).toBeGreaterThan(0);
		expect(packedB).toBeLessThan(fp32B!);

		const initialPath = await page.getByTestId('bezier-upper-path').getAttribute('d');
		expect(initialPath).toBeTruthy();

		// Switch to AA viseme -> poseRevision increments, Bézier path updates, BVH matches brute-force
		await page.getByTestId('viseme-AA').click();
		await expect(page.getByTestId('pose-revision')).toHaveText('2');
		const aaPath = await page.getByTestId('bezier-upper-path').getAttribute('d');
		expect(aaPath).not.toEqual(initialPath);
		const deltaAA = Number(await page.getByTestId('ray-delta').textContent());
		expect(Number.isFinite(deltaAA)).toBe(true);
		expect(deltaAA).toBeLessThanOrEqual(0.0001);

		// Check UINT8 (5 bytes) and UINT4 (3 bytes, zeroed high tail nibble on 5th weight)
		await expect(page.getByTestId('codec-bytes')).toHaveText('5');
		await page.getByTestId('codec-UINT4').click();
		await expect(page.getByTestId('codec-bytes')).toHaveText('3');
		const hexU4 = (await page.getByTestId('codec-hex').textContent())?.trim().split(/\s+/) ?? [];
		expect(hexU4.length).toBe(3);
		expect(parseInt(hexU4[2]!, 16) & 0xf0).toBe(0);

		// Switch to SMILE viseme -> poseRevision bumps to 3 and ray parity holds
		await page.getByTestId('viseme-SMILE').click();
		await expect(page.getByTestId('pose-revision')).toHaveText('3');
		const deltaSmile = Number(await page.getByTestId('ray-delta').textContent());
		expect(deltaSmile).toBeLessThanOrEqual(0.0001);

		expect(pageErrors).toEqual([]);
	});
});
