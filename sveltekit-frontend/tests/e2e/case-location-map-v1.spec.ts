import { expect, test } from '@playwright/test';

// The location API is stubbed: observations are append-only, so this test must not write real rows.
// The case page itself is access-checked on the server, so the test reads one real case ID and writes nothing.
const evidenceId = '22222222-2222-4222-8222-222222222222';
const observation = (id: string, patch: object = {}) => ({
	id, evidenceId, evidenceTitle: 'Witness statement A', kind: 'REPORTED_PLACE', reportType: 'EYEWITNESS_REPORTED',
	latitude: 10, longitude: 20, mention: 'north gate', startChar: 12, endChar: 22, observedAt: '2026-05-01T10:00:00.000Z',
	accuracyM: 15, sourceRevision: `sha256:${'a'.repeat(64)}`, stale: false, state: 'CONFIRMED', ...patch
});

// The app's service worker would otherwise answer fetches before the stub sees them.
test.use({ serviceWorkers: 'block' });

test('markers show provenance, respect the time filter and post to this case only', async ({ page, request }) => {
	const caseId: string = (await (await request.get('/api/cases')).json()).data.cases[0].id;
	const errors: string[] = [];
	const posts: Array<{ url: string; body: unknown }> = [];
	page.on('pageerror', (error) => errors.push(error.message));
	page.on('requestfailed', (r) => r.url().includes('location') && errors.push(`${r.url()} ${r.failure()?.errorText}`));
	await page.route(/\/location-observations/, async (route) => {
		const request = route.request();
		if (request.method() === 'POST') {
			posts.push({ url: new URL(request.url()).pathname, body: request.postDataJSON() });
			return route.fulfill({ status: 201, json: { ok: true } });
		}
		return route.fulfill({
			json: {
				available: true,
				evidence: [{ id: evidenceId, title: 'Witness statement A', sourceRevision: `sha256:${'a'.repeat(64)}`, isImage: false }],
				observations: [
					observation('o1'),
					observation('o2', { latitude: 10.002, mention: 'car park', state: 'UNREVIEWED', observedAt: '2026-06-01T10:00:00.000Z' })
				]
			}
		});
	});

	await page.goto(`/cases/${caseId}/map`);
	await expect(page.locator('main[data-hydrated="true"]')).toBeVisible();
	await expect(page.getByText('— 1 observation from 1 source')).toBeVisible();
	await page.getByRole('button', { name: /eyewitness reported, unreviewed: car park/ }).click();
	const detail = page.getByRole('region', { name: 'Selected observation' });
	await expect(detail.getByRole('link', { name: 'Witness statement A' })).toHaveAttribute('href', `/cases/${caseId}/evidence/${evidenceId}`);
	await expect(detail).toContainText('characters 12–22');
	await detail.getByLabel('Reason for your decision').fill('second account differs');
	await detail.getByRole('button', { name: 'disputed' }).click();
	await expect(page.getByText('Decision recorded.')).toBeVisible();
	expect(posts).toEqual([{ url: `/api/cases/${caseId}/location-observations/o2/decisions`, body: { decision: 'DISPUTED', reason: 'second account differs' } }]);
	await page.screenshot({ path: 'test-results/case-location-map-v1.png', fullPage: true });

	await page.getByLabel('From').fill('2027-01-01T00:00');
	await expect(page.getByText('No observations in this time window.')).toBeVisible();
	await expect(page.getByText('None yet.')).toBeVisible();
	expect(errors).toEqual([]);
});
