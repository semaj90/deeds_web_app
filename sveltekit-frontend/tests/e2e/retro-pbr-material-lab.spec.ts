import { expect, test } from '@playwright/test';

test.describe('Retro-PBR Material Lab browser channel readback (Gap B)', () => {
	test('preserves CI4 default and renders unpacked Albedo/Normal/Roughness/AO channels on opt-in', async ({
		page
	}) => {
		test.setTimeout(90_000);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const resp = await page.goto('/demos/procedural-world-canary', { waitUntil: 'domcontentloaded' });
		expect(resp?.status()).toBe(200);

		const toggle = page.getByTestId('retro-pbr-tsl-toggle');
		await expect(toggle).toBeVisible({ timeout: 20_000 });
		await expect(toggle).not.toBeChecked();
		await expect(page.getByTestId('retro-pbr-channel-strip')).toHaveCount(0);

		// Wait for Svelte 5 hydration + $effect to paint the default 64x64 CI4 tile preview
		await expect
			.poll(async () => {
				return page
					.getByLabel('Procedural CI4 material tile preview')
					.evaluate((el: HTMLCanvasElement) => {
						const ctx = el.getContext('2d');
						if (!ctx || el.width !== 64 || el.height !== 64) return 0;
						const data = ctx.getImageData(0, 0, el.width, el.height).data;
						const unique = new Set<number>();
						for (let i = 0; i < data.length; i += 4) {
							unique.add((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!);
						}
						return unique.size;
					});
			}, { timeout: 15_000 })
			.toBeGreaterThan(1);

		// Enable opt-in Retro-PBR preview
		await toggle.check();
		await expect(page.getByTestId('retro-pbr-tsl-budget')).toBeVisible();
		await expect(page.getByTestId('retro-pbr-channel-strip')).toBeVisible();

		// Wait for $effect to paint all 4 unpacked 64x64 Retro-PBR channel canvases
		await expect
			.poll(async () => {
				return page.getByLabel('Retro-PBR Albedo').evaluate((el: HTMLCanvasElement) => el.width);
			}, { timeout: 10_000 })
			.toBe(64);

		// Read back all 4 unpacked channel canvases and verify invariants
		const readChannel = async (label: string) =>
			page.getByLabel(label).evaluate((el: HTMLCanvasElement) => {
				const ctx = el.getContext('2d');
				if (!ctx || el.width === 0 || el.height === 0) return null;
				const data = ctx.getImageData(0, 0, el.width, el.height).data;
				let allOpaque = true;
				let allGrayscale = true;
				let minBlue = 255;
				const unique = new Set<number>();
				for (let i = 0; i < data.length; i += 4) {
					const r = data[i]!;
					const g = data[i + 1]!;
					const b = data[i + 2]!;
					const a = data[i + 3]!;
					if (a !== 255) allOpaque = false;
					if (r !== g || g !== b) allGrayscale = false;
					if (b < minBlue) minBlue = b;
					unique.add((r << 16) | (g << 8) | b);
				}
				return { width: el.width, height: el.height, allOpaque, allGrayscale, minBlue, uniqueColors: unique.size };
			});

		const albedo = await readChannel('Retro-PBR Albedo');
		const normal = await readChannel('Retro-PBR Normal');
		const rough = await readChannel('Retro-PBR Roughness');
		const ao = await readChannel('Retro-PBR AO');

		expect(albedo).not.toBeNull();
		expect(albedo!.allOpaque).toBe(true);
		expect(albedo!.uniqueColors).toBeGreaterThan(1);

		expect(normal).not.toBeNull();
		expect(normal!.allOpaque).toBe(true);
		// Tangent-space +Z hemisphere normals always have B > 128
		expect(normal!.minBlue).toBeGreaterThan(128);

		expect(rough).not.toBeNull();
		expect(rough!.allOpaque).toBe(true);
		expect(rough!.allGrayscale).toBe(true);

		expect(ao).not.toBeNull();
		expect(ao!.allOpaque).toBe(true);
		expect(ao!.allGrayscale).toBe(true);
		expect(ao!.uniqueColors).toBeGreaterThan(1);

		expect(pageErrors).toEqual([]);
	});
});
