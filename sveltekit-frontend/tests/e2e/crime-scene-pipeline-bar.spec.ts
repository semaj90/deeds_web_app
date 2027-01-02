import { expect, test } from '@playwright/test';

test.describe('Crime scene 8-step evidence-to-reconstruction pipeline bar', () => {
	test('renders all 8 steps with honest feature-gate states and real action links on a seeded [PW-TEST] case', async ({
		page
	}) => {
		test.setTimeout(90_000);
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		const casesResp = await page.request.get('/api/cases');
		expect(casesResp.status()).toBe(200);
		const payload = (await casesResp.json()) as
			| { data?: { cases?: Array<{ id: string; title?: string }> }; cases?: Array<{ id: string; title?: string }> }
			| Array<{ id: string; title?: string }>;
		const list = Array.isArray(payload)
			? payload
			: payload.data?.cases ?? payload.cases ?? [];
		const seeded = list.find((c) => c.title?.includes('[PW-TEST]')) ?? list[0];
		expect(seeded?.id, 'expected a seeded [PW-TEST] case from global setup').toBeTruthy();
		const caseId = seeded!.id;

		const resp = await page.goto(`/cases/${encodeURIComponent(caseId)}/crime-scene`, {
			waitUntil: 'domcontentloaded'
		});
		expect(resp?.status()).toBe(200);

		const bar = page.getByTestId('evidence-to-scene-pipeline-bar');
		await expect(bar).toBeVisible({ timeout: 20_000 });
		await expect(bar).toContainText('Evidence-to-reconstruction workflow');
		await expect(bar).toContainText('/8 steps active or ready');

		const items = bar.locator('ol.pipeline-steps > li');
		await expect(items).toHaveCount(8);

		// Verify honest initial states & real href wiring
		await expect(bar).toContainText('Open case');
		await expect(bar).toContainText('Upload evidence');
		await expect(bar).toContainText('Save revision');
		await expect(bar).toContainText('Reopen & export');

		const uploadLink = bar.locator(`a[href="/cases/${encodeURIComponent(caseId)}/evidence/upload"]`);
		await expect(uploadLink).toBeVisible();
		const boardLink = bar.locator(`a[href="/cases/${encodeURIComponent(caseId)}/board"]`);
		await expect(boardLink).toBeVisible();
		const builderLink = bar.locator('a[href="#scene-builder-title"]').first();
		await expect(builderLink).toBeVisible();

		expect(pageErrors).toEqual([]);
	});
});
