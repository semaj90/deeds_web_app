import { expect, test } from '@playwright/test';

/** Every evidence API response is mocked and non-GET requests are blocked, so nothing is written. */
// The case layout loads the case server-side, so the id must name an existing case (read only).
const caseId = process.env.PARTIAL_ANALYSIS_CASE_ID ?? '';
const jobId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '33333333-3333-4333-8333-333333333333';
const stageFailures = [{ stage: 'transcription', status: 'FAILED', error: 'ASR 403' }];
const partialMessage = 'Processing finished with failed stages. Analysis is partial.';

function detail(job: Record<string, unknown>) {
	return {
		evidence: { id: evidenceId, fileName: 'fixture.txt', fileType: 'text/plain', evidenceType: 'document', fileSize: 10, status: 'processing', uploadedAt: null, createdAt: null, updatedAt: null, tags: [], summary: null, text: '', textLength: 0 },
		provenance: { sha256: null, sourceRevision: null, note: 'Fixture.' },
		jobs: [{ id: jobId, jobType: 'upload_pipeline', progress: '100', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...job }],
		vectors: [],
		video: null,
	};
}

test('evidence page shows the partial state live and after reload (E2E-06)', async ({ page }) => {
	test.skip(!caseId, 'set PARTIAL_ANALYSIS_CASE_ID to an existing case');
	test.setTimeout(180_000);
	let finished = false;
	let streams = 0;
	await page.route('**/*', (route) => (['GET', 'HEAD'].includes(route.request().method()) ? route.fallback() : route.abort()));
	await page.route(`**/api/cases/${caseId}/evidence/${evidenceId}/detail`, (route) =>
		route.fulfill({ json: detail(finished ? { status: 'completed', analysisStatus: 'PARTIAL', stageFailures } : { status: 'running', progress: '40' }) }));
	await page.route('**/api/evidence/realtime?**', (route) => {
		streams += 1;
		return route.fulfill({
			contentType: 'text/event-stream',
			body: `event: complete\ndata: ${JSON.stringify({ jobId, evidenceId, analysisStatus: 'PARTIAL', stageFailures })}\n\n`,
		});
	});

	const failed = page.getByRole('list', { name: 'Failed analysis stages' });
	const expectPartial = async () => {
		await expect(page.getByText('partial analysis')).toBeVisible({ timeout: 60_000 });
		await expect(page.getByText(partialMessage)).toBeVisible();
		await expect(failed).toContainText('transcription FAILED: ASR 403');
	};

	await page.goto(`/cases/${caseId}/evidence/${evidenceId}`, { waitUntil: 'domcontentloaded' });
	await expectPartial();
	expect(streams).toBe(1);

	finished = true;
	await page.reload({ waitUntil: 'domcontentloaded' });
	await expectPartial();
	expect(streams).toBe(1); // after reload the state comes from the detail response, not a stream
});
