import { expect, test } from '@playwright/test';

const videoId = 'f8c67f60-52a1-4d37-a8ad-76b984ad15f3';

test('scene timeline seeks the guide from a reviewed evidence PTS event', async ({ page }) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await page.route('**/api/analytics/events', (route) => route.fulfill({ status: 204, body: '' }));
	await page.route('**/api/errors/client-report', (route) => route.fulfill({ status: 204, body: '' }));
	await page.route(`**/api/evidence/${videoId}/video-events`, (route) => route.fulfill({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify({
			success: true,
			reviewEnabled: false,
			eventTimeline: {
				caseId: '2007b040-8b33-4613-8fb8-72f90c8c5317',
				evidenceId: videoId,
				sourceRevision: 'demo-source-rev-1',
				analysisRevision: 'demo-analysis-rev-1',
				status: 'PROPOSED',
				events: [{
					eventId: 'demo-walk-event',
					startMs: 1000,
					endMs: 3000,
					label: 'Person walks across room',
					summary: 'Synthetic reviewed movement for timeline integration.',
					frameIndex: 30,
					sourceReferences: [],
					reviewStatus: 'APPROVED',
					sceneAdmission: 'APPROVED_FOR_SCENE_PROPOSAL'
				}]
			}
		})
	}));
	await page.route(`**/api/evidence/${videoId}/versions?*`, (route) => route.fulfill({
		status: 200,
		contentType: 'application/json',
		body: JSON.stringify({ success: true, versions: [] })
	}));

	await page.goto('/demos/detective-mode');
	await page.getByRole('button', { name: '3D LiDAR', exact: true }).click();
	await page.getByRole('button', { name: /3D CRIME SCENE/ }).click();
	await page.getByText('Synthetic CCTV Video (demo)', { exact: true }).click();
	const timeline = page.getByTestId('crime-scene-timeline');
	await expect(timeline).toBeVisible({ timeout: 30_000 });
	await expect(timeline).toContainText('Person walks across room');
	await expect(timeline.getByTestId('timeline-readout')).toContainText('Active: 2');

	const scrubber = timeline.getByRole('slider', { name: 'Scrub timeline seconds' });
	await scrubber.evaluate((element: HTMLInputElement) => {
		element.value = '1.5';
		element.dispatchEvent(new Event('input', { bubbles: true }));
	});
	await expect(timeline.getByTestId('timeline-readout')).toContainText('t = 1.50s');
	await expect(page.locator('canvas.three-crime-canvas')).toHaveAttribute('data-guide-scrub-time', '0.5');
	await expect(page.getByRole('button', { name: /Deterministic Review/ })).toBeVisible();
	await expect(pageErrors).toEqual([]);
});
