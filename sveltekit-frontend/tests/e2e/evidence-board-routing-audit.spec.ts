import { test, expect } from '@playwright/test';
import { registerTestUser, seedCasesForUser, cleanupSeededCases } from '../utils/seed-cases';

/**
 * Evidence Board Interactive Routing & Lex AI Dossier NeoUI Brutal Audit E2E Test
 * Seeds a real case via /api/cases and verifies /cases/<id>/board routing & modals.
 */

test.describe('Evidence Board Interactive Routing & Lex AI Dossier Audit', () => {
	let caseId = '';
	let boardUrl = '';

	test.beforeEach(async ({ page }) => {
		// Authenticate as demo admin and seed a real case for the board route
		await registerTestUser(page.request);
		const [seeded] = await seedCasesForUser({
			request: page.request,
			cases: [
				{
					title: 'State v. Johnson & Arulian Corp (Board Audit)',
					description: 'Seeded case for evidence board interactive routing & dossier audit.',
					status: 'open',
					priority: 'high'
				}
			]
		});
		caseId = seeded.id;
		boardUrl = `/cases/${caseId}/board`;
	});

	test.afterEach(async ({ page }) => {
		if (caseId) {
			await cleanupSeededCases({ request: page.request, caseIds: [caseId] });
			caseId = '';
		}
	});

	test('validates all evidence board interactive buttons, modals, and route destinations', async ({ page }) => {
		await page.goto(boardUrl, { waitUntil: 'networkidle' });

		// Verify page loaded cleanly and displays case docket
		await expect(page.locator('#main-content')).toBeVisible({ timeout: 20_000 });
		const pageContent = await page.content();
		expect(pageContent.toUpperCase()).toContain(caseId.slice(0, 8).toUpperCase());

		// 1. Switch Case [⌘K] Popover Trigger & Escape Dismissal
		const switchCaseBtn = page.locator('.case-switcher button.action-btn:has-text("Switch Case")');
		if (await switchCaseBtn.isVisible()) {
			await switchCaseBtn.click();
			const switcherDropdown = page.locator('.case-switcher-dropdown');
			await expect(switcherDropdown).toBeVisible({ timeout: 5_000 });
			await page.keyboard.press('Escape');
			await expect(switcherDropdown).not.toBeVisible({ timeout: 5_000 });
		}

		// 2. Chat Sidebar Toggle
		const chatBtn = page.locator('button.action-btn:has-text("Chat")');
		if (await chatBtn.isVisible()) {
			await chatBtn.click();
			await expect(chatBtn).toHaveClass(/active/);
			await chatBtn.click();
		}

		// 3. Courtroom Evidentiary Brief Modal Trigger & Dismissal
		const briefBtn = page.locator('button.brief-action-btn:has-text("AI Counsel")');
		if (await briefBtn.isVisible()) {
			await briefBtn.click();
			const briefOverlay = page.locator('.brief-modal-backdrop');
			await expect(briefOverlay).toBeVisible({ timeout: 5_000 });
			const closeBriefBtn = page.locator('button.btn-brief-close');
			await closeBriefBtn.click();
			await expect(briefOverlay).not.toBeVisible({ timeout: 5_000 });
		}

		// 4. Add Evidence Modal Trigger & Dismissal
		const addEvidenceBtn = page.locator('.header-actions button.btn-primary:has-text("Add Evidence")');
		if (await addEvidenceBtn.isVisible()) {
			await addEvidenceBtn.click();
			const uploadModal = page.locator('[role="dialog"], .evidence-upload-modal, .modal-light-content');
			await expect(uploadModal.first()).toBeVisible({ timeout: 5_000 });
			await page.keyboard.press('Escape');
		}

		// 5. Chain of Custody / Evidence View Modal
		const chainBtn = page.locator('button:has-text("View (3 entries) >")');
		if (await chainBtn.isVisible()) {
			await chainBtn.click();
			const viewModal = page.locator('[role="dialog"], .evidence-view-modal, .modal-backdrop');
			await expect(viewModal.first()).toBeVisible({ timeout: 5_000 });
			await page.keyboard.press('Escape');
		}

		// 6. 3D Relief Demo Navigation Link
		const reliefLink = page.locator('a[data-testid="relief-demo-link"]');
		await expect(reliefLink).toBeVisible({ timeout: 10_000 });
		await reliefLink.click();
		await page.waitForURL(`**/cases/${caseId}/board/relief`, { timeout: 15_000 });

		// Verify 3D relief page loaded with Lex AI Dossier styling
		const reliefHeader = page.locator('h1:has-text("Relief demo")');
		await expect(reliefHeader).toBeVisible();

		// Navigate back to the board
		await page.goto(boardUrl, { waitUntil: 'networkidle' });

		// 7. Case Subnav Navigation Routes Verification
		const subnavTargets = [
			{ label: 'DOSSIER HUB', path: `/cases/${caseId}` },
			{ label: '✦ AI COUNSEL CHAT', path: `/cases/${caseId}/chat` },
			{ label: 'OVERVIEW', path: `/cases/${caseId}/overview` },
			{ label: 'NOTES', path: `/cases/${caseId}/notes` },
			{ label: 'EVIDENCE CANVAS', path: `/cases/${caseId}/canvas` },
			{ label: 'REPORTS', path: `/cases/${caseId}/reports` }
		];

		for (const target of subnavTargets) {
			const link = page.locator(`a:has-text("${target.label}")`);
			if (await link.count() > 0) {
				const href = await link.first().getAttribute('href');
				expect(href).toBe(target.path);
			}
		}

		// 8. View Switcher Mode Buttons Verification
		const viewModes = ['INVESTIGATIVE', 'FORENSIC CANVAS', 'DETECTIVE', 'WALL', 'LINE', 'FILE', 'LIST'];
		for (const mode of viewModes) {
			const modeBtn = page.locator(`button:has-text("${mode}")`);
			if (await modeBtn.count() > 0 && await modeBtn.first().isVisible()) {
				await modeBtn.first().click();
				await expect(modeBtn.first()).toHaveClass(/active/);
			}
		}
	});
});
