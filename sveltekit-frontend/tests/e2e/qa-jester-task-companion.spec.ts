import { expect, test } from '@playwright/test';

test('task companion opens receipts, contextual notes, and minimizes without changing ledger state', async ({ page }, testInfo) => {
	const pageErrors: string[] = [];
	page.on('pageerror', (error) => pageErrors.push(error.message));
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const snapshot = {
		version: 'fixture-v1', available: true,
		tasks: [{ change: 'crime-scene-reconstruction', text: 'SCENE-01 case scene' }],
		progress: [{ change: 'crime-scene-reconstruction', done: 1, partial: 1, open: 2, total: 4 }],
		insights: ['Checkbox totals describe task-ledger state; they do not prove implementation or acceptance.'],
		receipts: [{ logicalTaskKey: 'crime-scene-reconstruction#SCENE-01', result: 'BLOCKED' as const, taskRevision: 'sha256:fixture', evidenceRefs: ['tasks.md#SCENE-01'], blockerClass: 'IDENTITY_SOURCE_REVISION_GATED' }]
	};
	await page.route('**/demos/agentic-errors/openspec-completions/events', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'text/event-stream',
			body: `event: taskboard-snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`
		});
	});
	await page.route('**/demos/agentic-errors/openspec-completions?**', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(snapshot) });
	});

	await page.goto('/demos/agentic-errors');
	await expect(page.getByText('Task ledger')).toBeVisible();
	await expect(page.getByText('1 checked · 1 partial · 2 open · 4 total')).toBeVisible();
	await expect(page.locator('.jester-viewport .holo')).toHaveCSS('display', 'none');
	await expect(page.getByRole('button', { name: /TAAU off/ })).toBeVisible();
	await page.getByRole('button', { name: 'Try WebGPU' }).click();
	await expect(page.getByRole('button', { name: 'Use WebGL' })).toBeVisible();
	await expect(page.getByRole('button', { name: /TAAU off/ })).toBeDisabled();
	await page.getByRole('button', { name: 'Use WebGL' }).click();
	await expect(page.getByRole('button', { name: 'Try WebGPU' })).toBeVisible();
	await expect(page.getByRole('button', { name: /TAAU off/ })).toBeEnabled();
	await page.getByRole('button', { name: 'Task details & receipts' }).click();
	const dialog = page.getByRole('dialog', { name: 'Task progress and execution receipts' });
	await expect(dialog.getByText('BLOCKED')).toBeVisible();
	await expect(dialog.getByText('IDENTITY_SOURCE_REVISION_GATED')).toBeVisible();
	await expect(dialog.getByText(/do not prove implementation or acceptance/)).toBeVisible();
	await expect(dialog.getByRole('link', { name: 'Open OpenSpec task reference crime-scene-reconstruction#SCENE-01' }))
		.toHaveAttribute('href', '/atlas/studio/openspec?task=crime-scene-reconstruction%23SCENE-01');
	const dialogScreenshot = await page.screenshot({ path: testInfo.outputPath('task-companion-receipts-dialog.png') });
	await testInfo.attach('task-companion-receipts-dialog', { body: dialogScreenshot, contentType: 'image/png' });
	await dialog.getByRole('button', { name: 'Close details' }).click();
	await page.getByRole('button', { name: 'Minimize task companion' }).click();
	await page.getByRole('button', { name: 'Open task companion' }).click();
	await expect(page.getByText('Task ledger')).toBeVisible();
	expect(pageErrors).toEqual([]);
});
