// Task 3.3: two real accounts; the owner authors a summary, the assigned attorney approves it in the UI.
// First start investigation-scratch-dev-server.mjs (port 5199, scratch database), then run this file.
// Needs llama-server on :8090. Registration is rate limited: wait a few minutes between runs.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const shot = (name) => join(tmpdir(), `investigation-${name}.png`);
const BASE = 'http://localhost:5199';
const sql = (statement) => execFileSync('docker', ['exec', 'legal-ai-postgres', 'psql', '-U', 'legal_admin', '-d', 'legal_ai_live_integration_scratch', '-qAt', '-c', statement], { encoding: 'utf8' }).trim();
const tag = randomUUID().slice(0, 8);
const browser = await chromium.launch();
const log = [];
async function signUp(role) {
	const context = await browser.newContext();
	const email = `${role}-${tag}@scratch.invalid`;
	const response = await context.request.post(`${BASE}/api/auth/register`, { data: { email, password: `Scratch-${randomUUID()}`, firstName: role, lastName: 'Scratch' }, timeout: 180000 });
	assert.ok(response.ok(), `register ${role}: ${response.status()} ${await response.text()}`);
	const id = Number(sql(`select id from users where email='${email}'`));
	assert.ok(id > 0, `${role} must exist in the scratch database`);
	return { context, id };
}
try {
	const owner = await signUp('owner');
	const reviewer = await signUp('reviewer');
	assert.notEqual(owner.id, reviewer.id);
	const caseId = sql(`insert into cases(title,status,priority,user_id,assigned_attorney) values('Second user ${tag}','open','medium',${owner.id},${reviewer.id}) returning id`);
	const evidenceId = sql(`insert into evidence(case_id,user_id,title,evidence_type,ai_summary) values('${caseId}',${owner.id},'Badge log','document','Badge swipe for the clerk at 22:04 on the vault door.') returning id`);
	const api = `${BASE}/api/cases/${caseId}/investigation`;
	const post = async (path, data) => {
		const response = await owner.context.request.post(`${api}${path}`, { data, timeout: 200000 });
		const body = await response.json();
		assert.ok(response.ok(), `${path}: ${response.status()} ${JSON.stringify(body)}`);
		return body.data;
	};
	const facet = await post('/facets', { facetKind: 'WHO', claimText: 'The clerk had vault access' });
	await post(`/facets/${facet.id}/evidence`, { evidenceId });
	await post('/summary-exports', { commandId: randomUUID() });

	async function openPanel(context, name) {
		const page = await context.newPage();
		page.on('pageerror', (error) => log.push(`${name} pageerror: ${error.message}`));
		page.on('response', (response) => { if (response.status() >= 400 && response.url().includes('/investigation')) log.push(`${name} ${response.status()} ${response.url().replace(BASE, '')}`); });
		await page.goto(`${BASE}/cases/${caseId}/board`, { waitUntil: 'networkidle', timeout: 240000 });
		try {
			await page.locator('button', { hasText: /^\s*detective\s*$/i }).first().click({ timeout: 45000 });
			await page.locator('button', { hasText: /^\s*Investigation\s*$/ }).first().click({ timeout: 45000 });
		}
		catch (error) {
			await page.screenshot({ path: shot(`${name}-debug`) });
			log.push(`${name} url=${page.url().replace(BASE, '')} buttons=${JSON.stringify((await page.locator('button').allInnerTexts()).slice(0, 25))} text=${(await page.locator('body').innerText()).slice(0, 300)}`);
			throw error;
		}
		await page.locator('pre.summary-text').waitFor({ timeout: 60000 });
		return page;
	}
	const ownerPage = await openPanel(owner.context, 'owner');
	await ownerPage.getByRole('button', { name: 'Approve', exact: true }).click();
	await ownerPage.getByText('The author of a summary export cannot review it').waitFor({ timeout: 30000 });
	const reviewsAfterSelf = sql(`select count(*) from case_ai_summary_export_reviews r join case_ai_summary_exports e on e.id=r.export_id where e.case_id='${caseId}'`);
	assert.equal(reviewsAfterSelf, '0');

	const reviewerPage = await openPanel(reviewer.context, 'reviewer');
	await reviewerPage.getByRole('button', { name: 'Approve', exact: true }).click();
	await reviewerPage.locator('strong', { hasText: 'APPROVED' }).waitFor({ timeout: 30000 });
	await reviewerPage.screenshot({ path: shot('approved'), fullPage: false });
	const row = sql(`select r.decision||' '||r.reviewed_by||' '||e.created_by from case_ai_summary_export_reviews r join case_ai_summary_exports e on e.id=r.export_id where e.case_id='${caseId}'`);
	assert.equal(row, `APPROVED ${reviewer.id} ${owner.id}`);
	console.log(JSON.stringify({ result: 'PASS', caseId, ownerId: owner.id, reviewerId: reviewer.id, ledger: row, log }, null, 2));
} catch (error) {
	console.log(JSON.stringify({ result: 'FAIL', message: error.message.slice(0, 900), log }, null, 2));
	process.exitCode = 1;
} finally {
	await browser.close();
}
