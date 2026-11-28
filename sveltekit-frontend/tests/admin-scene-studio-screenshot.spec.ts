import { expect, test } from '@playwright/test';

test.describe('Admin Scene Studio screenshot & error check', () => {
	test('renders /admin/scene-studio with zero page errors and captures screenshot', async ({ page }) => {
		const pageErrors: string[] = [];
		const consoleErrors: string[] = [];

		page.on('pageerror', (err) => pageErrors.push(err.message));
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text());
		});

		await page.goto('/admin/scene-studio', { waitUntil: 'networkidle' });
		await expect(page.getByTestId('admin-scene-studio')).toBeVisible();
		await expect(page.getByTestId('destructible-card')).toContainText('window_01: intact');

		// Scrub timeline past t_break_ms (4500ms) -> shattered
		const scrubber = page.getByTestId('timeline-scrubber');
		await scrubber.fill('5000');
		await scrubber.dispatchEvent('input');
		await expect(page.getByTestId('destructible-card')).toContainText('window_01: shattered');

		await page.screenshot({
			path: 'test-results/admin-scene-studio-screenshot.png',
			fullPage: true,
		});

		// Verify all 4 studio tabs switch cleanly
		await page.getByTestId('tab-ingest').click();
		await expect(page.getByTestId('panel-ingest')).toBeVisible();
		await page.getByTestId('tab-build').click();
		await expect(page.getByTestId('panel-build')).toBeVisible();
		await page.getByTestId('tab-search').click();
		await expect(page.getByTestId('panel-search')).toBeVisible();

		expect(pageErrors).toEqual([]);
		expect(consoleErrors).toEqual([]);
	});
});
