import { expect, test } from '@playwright/test';

test('plays, saves, reloads and replays a fictional roaming run', async ({ page }) => {
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/demos/detective-sim/roam');
	await expect(page.getByTestId('roam')).toHaveAttribute('data-hydrated', 'true', { timeout: 60_000 });

	await page.getByRole('button', { name: 'Wait for a witness' }).click();
	await page.getByRole('button', { name: 'Search Old Mill' }).click();
	await expect(page.getByTestId('reports').locator('li')).toHaveCount(2);
	const reports = await page.getByTestId('reports').innerText();

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export JSON' }).click();
	expect((await download).suggestedFilename()).toBe('roam-seed-1-turn-2.json');

	await page.getByRole('button', { name: 'Save run' }).click();
	await expect(page.getByTestId('notice')).toHaveText(/Run saved|Already saved/);
	await page.reload();
	await expect(page.getByTestId('roam')).toHaveAttribute('data-hydrated', 'true');
	await page.getByRole('button', { name: /^Seed 1, 2 turns/ }).first().click();
	expect(await page.getByTestId('reports').innerText()).toBe(reports);
	await page.screenshot({ path: 'test-results/fictional-roam-v1.png', fullPage: true });
	expect(errors).toEqual([]);
});
