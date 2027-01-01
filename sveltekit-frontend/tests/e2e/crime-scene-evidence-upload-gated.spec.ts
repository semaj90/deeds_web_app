import { createHash } from 'node:crypto';
import pg from 'pg';
import { expect, test } from '@playwright/test';

const caseId = process.env.SCENE_RECONSTRUCTION_E2E_CASE_ID?.trim();
const authorization = process.env.SCENE_RECONSTRUCTION_E2E_UPLOAD_AUTHORIZED?.trim();
const databaseUrl = process.env.DATABASE_URL?.trim();

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } });
test.skip(
	!caseId || authorization !== 'I_AUTHORIZE_DISPOSABLE_CASE_UPLOAD' || !databaseUrl,
	'Requires a disposable [PW-TEST] case ID, DATABASE_URL, and explicit upload authorization.'
);

test('real synthetic evidence upload is bound to its disposable case and appears in reconstruction intake', async ({ page }, testInfo) => {
	const sessionResponse = await page.goto('/api/auth/session');
	expect(sessionResponse?.status(), 'the browser must have an authenticated session').toBe(200);
	const session = (await sessionResponse!.json()) as {
		authenticated?: boolean;
		user?: { id?: string | number } | null;
	};
	const actorId = Number(session.user?.id);
	expect(session.authenticated, 'session endpoint must confirm authentication').toBe(true);
	expect(Number.isSafeInteger(actorId) && actorId > 0, 'session must return a valid actor id').toBe(true);

	const pool = new pg.Pool({ connectionString: databaseUrl!, max: 1 });
	let disposableCase: { id: string; title: string; status: string } | undefined;
	const client = await pool.connect();
	try {
		await client.query('BEGIN TRANSACTION READ ONLY');
		const result = await client.query<{ id: string; title: string; status: string }>(
			`SELECT id::text, title, status
			 FROM cases
			 WHERE id = $1::uuid
			   AND (user_id = $2::integer OR assigned_attorney = $2::integer)`,
			[caseId, actorId]
		);
		disposableCase = result.rows[0];
		await client.query('COMMIT');
	} catch (error) {
		await client.query('ROLLBACK').catch(() => undefined);
		throw error;
	} finally {
		client.release();
		await pool.end();
	}

	expect(disposableCase, 'the supplied case must belong to or be assigned to the authenticated browser actor').toBeTruthy();
	expect(disposableCase!.title.startsWith('[PW-TEST] '), 'refuse non-test cases').toBe(true);
	expect(disposableCase!.status).not.toBe('archived');

	const fileName = `scene-reconstruction-fixture-${testInfo.workerIndex}-${Date.now()}.png`;
	const bytes = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP9sAAAAASUVORK5CYII=',
		'base64'
	);
	const expectedSha256 = createHash('sha256').update(bytes).digest('hex');
	let accepted: { caseId?: string; id?: string; jobId?: string; hash?: string } | undefined;

	const uploadResponse = page.waitForResponse((response) =>
		response.url().endsWith('/api/evidence/upload') && response.request().method() === 'POST'
	);
	await page.goto(`/cases/${encodeURIComponent(caseId!)}/evidence/upload`);
	const fileInput = page.getByLabel('File drop zone').locator('input[type="file"]');
	await expect(fileInput).toBeEnabled();
	await fileInput.setInputFiles({
		name: fileName,
		mimeType: 'image/png',
		buffer: bytes,
	});
	const response = await uploadResponse;
	expect(response.status()).toBe(201);
	accepted = await response.json();
	expect(accepted?.caseId).toBe(caseId);
	expect(accepted?.hash).toBe(expectedSha256);
	expect(accepted?.id).toMatch(/^[0-9a-f-]{36}$/i);
	expect(accepted?.jobId).toMatch(/^[0-9a-f-]{36}$/i);

	await expect(page.getByRole('link', { name: `Place in scene: ${fileName}` })).toBeVisible();
	await page.goto(`/cases/${encodeURIComponent(caseId!)}/crime-scene`);
	await expect(page.getByRole('heading', { name: 'Add evidence to the scene' })).toBeVisible();
	// The name also appears in the storybook link and heading, so look only in the intake panel.
	await expect(page.getByLabel('Add evidence to the scene').getByText(fileName, { exact: true })).toBeVisible();
	const createReconstruction = page.getByRole('link', { name: 'Create reconstruction from evidence' });
	await expect(createReconstruction).toHaveAttribute('href', new RegExp(`setScene=1.*sourceEvidenceId=${accepted?.id}`));
	await createReconstruction.click();
	await expect(page).toHaveURL(new RegExp(`setScene=1.*sourceEvidenceId=${accepted?.id}`));
	await expect(page.getByRole('button', { name: 'Add evidence first' })).toHaveAttribute('aria-pressed', 'true');

	const receipt = {
		schema: 'atlas.crime-scene-evidence-upload-e2e.v1',
		status: 'PASS_UPLOAD_AND_INTAKE_ONLY',
		caseId,
		evidenceId: accepted?.id,
		jobId: accepted?.jobId,
		fileName,
		sha256: expectedSha256,
		checks: {
			caseIsExplicitlyDisposable: true,
			browserUploadedSyntheticBytes: true,
			serverHashMatchesInput: true,
			caseIdMatches: true,
		reconstructionIntakeListsEvidence: true,
		},
		limitations: [
			'Upload creates durable evidence and a SeaweedFS object; evidence is not deleted by this test.',
			'The current upload UI queues analysis with OCR, embeddings, and AI enabled.',
			'This receipt does not prove analysis completion, scene proposal review, scene save/reopen, or MP4 export.',
		],
	};
	await testInfo.attach('crime-scene-evidence-upload-receipt.json', {
		body: Buffer.from(JSON.stringify(receipt, null, 2)),
		contentType: 'application/json',
	});
});
