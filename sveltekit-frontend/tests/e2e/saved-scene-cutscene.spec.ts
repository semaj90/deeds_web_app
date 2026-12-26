import { expect, test } from '@playwright/test';

/** Needs a case whose saved scene revision has an object, a marker and a cutscene. Read-only. */
const caseId = process.env.SAVED_CUTSCENE_CASE_ID;

test('a saved scene opens its cutscene without changing evidence (DET-05)', async ({ page }) => {
	test.skip(!caseId, 'set SAVED_CUTSCENE_CASE_ID to a test case with a saved cutscene scene');
	test.setTimeout(120_000);
	const problems: string[] = [];
	const writes: string[] = [];
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('request', (request) => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(`${request.method()} ${request.url()}`); });
	const readEvidence = async () => {
		const response = await page.request.get(`/api/cases/${caseId}/evidence`);
		expect(response.ok()).toBe(true);
		return response.json();
	};
	const before = await readEvidence();
	expect(JSON.stringify(before)).toContain('"id"'); // an empty or degraded list would prove nothing

	await page.goto(`/cases/${caseId}/crime-scene`, { waitUntil: 'domcontentloaded' });
	const saved = page.getByTestId('scene-cutscenes').first();
	await saved.locator('summary').click();
	await expect(saved.locator('summary')).toContainText(/scene revision \d+/);
	await expect(saved.locator('canvas.three-crime-canvas')).toHaveAttribute('data-guide', 'rigged', { timeout: 30_000 });

	const object = saved.locator('[data-scene-object] button').first();
	await object.click();
	await expect(object).toHaveAttribute('aria-pressed', 'true');
	await expect(saved.getByTestId('object-origin')).toContainText(await object.innerText());

	await saved.locator('ul').first().getByRole('button').first().click();
	const dialog = page.getByRole('dialog');
	await expect(dialog).toBeVisible();
	await expect(dialog.locator('canvas')).toBeVisible({ timeout: 30_000 });
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();

	expect(await readEvidence()).toEqual(before);
	expect(writes).toEqual([]);
	expect(problems).toEqual([]);
});
