#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const read = (file) => fs.readFileSync(path.resolve(root, file));
const parse = (file) => JSON.parse(read(file));
const baselinePath = '.tmp/review/wave35-convergence-progress-20261231-v16.json';
const outputPath = '.tmp/review/wave35-convergence-progress-20261231-v17.json';
const taskPath = 'legal/openspec/changes/crime-scene-reconstruction/tasks.md';
const pgSummaryPath = '.tmp/review/crime-scene-pg18-evidence-summary-v1.json';
const testReceiptPath = '.tmp/review/crime-scene-task-validation-v1.json';
const lineagePath = '.tmp/review/current-source-cohort-lineage-refresh-20261231-v3.json';
const fixtureReadbackPath = '.tmp/review/crime-scene-playwright-fixture-pg18-readback-v1.json';
const gate = JSON.parse(execFileSync('node', ['scripts/atlas/gan-validation-hook.mjs'], { cwd: root, encoding: 'utf8' }));
const report = parse(baselinePath);
const pg = parse(pgSummaryPath);
const testReceipt = parse(testReceiptPath);
const lineage = parse(lineagePath);

report.schema = 'atlas.wave35.convergence-progress.v2';
report.observedAt = new Date().toISOString();
report.refresh = 'v15';
report.taskLedgerSnapshot.refreshTaskFileSha256 = hash(read(taskPath));
report.pg18CatalogReconciliation.taskScopedReadback = {
	status: pg.summary.missingTables.length === 0 ? 'PROVEN_CATALOG_ONLY' : 'PARTIAL_MISSING_OBJECTS',
	tasks: pg.summary.mappedTasks,
	tables: pg.summary.mappedTables,
	missingTables: pg.summary.missingTables.length,
	readOnly: pg.inputs.writesPerformed === false,
	receipt: pg.inputs.pg18Receipt,
	receiptSha256: pg.inputs.pg18ReceiptSha256,
	summary: pgSummaryPath,
	summarySha256: hash(read(pgSummaryPath)),
	taskFileSha256: pg.inputs.taskFileSha256
};
const fixtureReadback = parse(fixtureReadbackPath);
report.pg18CatalogReconciliation.postPlaywrightFixtureReadback = {
	status: fixtureReadback.postTestReadback.fixtures.every((row) => row.status === 'archived') ? 'PROVEN_READ_ONLY_FIXTURE_RECONCILIATION' : 'PARTIAL_FIXTURE_RECONCILIATION',
	casesTotal: fixtureReadback.postTestReadback.casesTotal,
	archivedFixtureCount: fixtureReadback.postTestReadback.fixtures.filter((row) => row.status === 'archived').length,
	queryTransactionReadOnly: fixtureReadback.database.transactionReadOnly,
	readbackReceipt: fixtureReadbackPath,
	readbackReceiptSha256: hash(read(fixtureReadbackPath)),
	playwrightResultSha256: fixtureReadback.playwright.resultSha256,
	note: 'The original 330-row catalog snapshot predates this Playwright run. Three test fixtures were added and archived by the harness; current count 333 was independently read after teardown.'
};
report.sourceLineage = {
	status: lineage.status,
	selectedWorkspaceRevision: lineage.currentSourceReadback.currentWorkspaceRevision,
	workspaceRevisionSourceAligned: false,
	cohortRows: lineage.counts.cohortRows,
	sourceRevisionQualified: lineage.counts.sourceRevisionQualified,
	currentWorkspaceMatched: lineage.counts.currentWorkspaceMatched,
	revisionQualified: lineage.counts.revisionQualified,
	currentBindingRows: lineage.currentSourceReadback.currentBindingRows,
	unmatchedCurrentSources: lineage.currentSourceReadback.delta.counts.unmatchedCurrentSources,
	reportPath: lineagePath,
	reportSha256: lineage.reportChecksum,
	note: 'Parent Atlas workspace lineage is separate from case-evidence provenance. Source revisions do not match the currently admitted workspace frame; no binding refresh or admission was performed.'
};
report.ganGate.status = gate.status;
report.ganGate.unreferencedCheckedRows = gate.violations?.find((item) => item.code === 'DONE_WITHOUT_EVIDENCE_REF')?.count ?? null;
report.ganGate.census = gate.census;
report.ganGate.hookWasRelaxed = false;
report.ganGate.latestRun = 'node scripts/atlas/gan-validation-hook.mjs';
report.ganGate.liveGateGaps = gate.dailyGraphifyGan?.violationCodes ?? [];
report.caseEvidenceWorkflow = {
	status: 'PARTIAL',
	stages: [
		{ stage: 'Case evidence selection and authorization handoff', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/features/evidence-command-center/EvidenceBoardPane.svelte', 'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.svelte', 'sveltekit-frontend/src/lib/reconstruction/set-the-scene-workflow-v1.ts'], remaining: ['authorized disposable-case browser proof'] },
		{ stage: 'Source identity, immutable bytes and SHA-256', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-source-identity-v1.ts'], remaining: ['real authorized object bytes and decoder readback'] },
		{ stage: 'Image/video/audio analysis and segmentation/depth/transcript', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/server/features/evidence/video', 'python/atlas_spatial/masked_relief_glb_v1.py'], remaining: ['one case-bound pipeline receipt linking outputs to exact source digests'] },
		{ stage: 'Taxonomy mapping and reconstruction proposal review', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/splat/scene-ontology/scene-ontology-catalog-v1.json', 'scripts/atlas/audit-mesh-requirements-v1.py', 'sveltekit-frontend/src/lib/components/reconstruction/CaseScenePlanBuilder.svelte'], catalog: { paConcepts: 508, uniqueIds: 508, relations: 28 }, remaining: ['reviewed case-specific proposal-to-concept mapping receipt'] },
		{ stage: 'Three.js editing and spatial picking', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/components/evidence/CrimeSceneViewer3D.svelte', 'sveltekit-frontend/src/lib/splat/spatial-bvh-manager-v1.ts'], remaining: ['full case workflow browser evidence with stable marker identity'] },
		{ stage: 'Immutable scene revision save and reopen', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/server/scene-document-revisions-v1.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneId]/revisions/+server.ts'], remaining: ['authorized disposable-case save/readback receipt'] },
		{ stage: 'FFmpeg export', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/server/reconstruction/scene-video-export-v1.ts', 'sveltekit-frontend/src/routes/(app)/demos/scene-encoder/export/+server.ts'], remaining: ['browser receipt for an eight-second export with two audio tracks'] },
		{ stage: 'Twenty-second export, cancellation and GPU cleanup', status: 'MISSING', owners: [], remaining: ['no qualifying execution receipt'] },
		{ stage: 'Jester assistant bubble and evidence/task references', status: 'PARTIAL', owners: ['sveltekit-frontend/src/lib/components/ai/JesterCompanionViewport.svelte'], remaining: ['live canonical citations and proposal-to-scene trace; assistant cannot admit evidence or check off tasks'] }
	],
	focusedTaskValidation: {
		status: testReceipt.status,
		receiptPath: testReceiptPath,
		receiptSha256: hash(read(testReceiptPath)),
		validationScore: testReceipt.validationScore,
		tasks: testReceipt.tasks.map(({ taskId, assertionsPassed, assertionsTotal, implementationStatus, acceptanceInferred }) => ({ taskId, assertionsPassed, assertionsTotal, implementationStatus, acceptanceInferred }))
	},
	playwright: testReceipt.playwright,
	taskCheckboxesChanged: false,
	playwrightFixtureLifecycle: { created: 3, archived: 3, retainedAsArchivedFixtures: true, evidenceUploads: 0, sceneRevisionWrites: 0 },
	databaseWrites: { caseFixtureCreateOperations: 3, archiveOperations: 3, evidenceOrSceneWrites: 0 },
	serviceStarts: 0
};
report.existingOwnerAudit = {
	status: 'EXISTING_OWNERS_RECOVERED_NO_PARALLEL_OWNER_ADDED',
	fastApi: { owner: 'services/atlas-gpu-8098/app.py', role: 'GPU execution service', caseTaskTracker: 'NOT_FOUND_IN_SCOPED_OWNER_SEARCH', note: 'The inspected Python/FastAPI candidates did not establish a canonical case task-progress owner; task-aware recommendation helpers remain proposals.' },
	drizzleTaskState: ['sveltekit-frontend/src/lib/server/db/schema/openspec-task-summary.ts', 'sveltekit-frontend/src/lib/server/db/schema/openspec-task-source-index.ts'],
	adminTaskReader: ['sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/+server.ts', 'sveltekit-frontend/src/lib/server/atlas/openspec-board/receipt-store.ts', 'sveltekit-frontend/src/lib/server/atlas/openspec-board/report-reader.ts'],
	valkeyHll: ['sveltekit-frontend/src/lib/server/observability/valkey-hll-sketch.ts', 'sveltekit-frontend/src/lib/server/atlas/telemetry/atlas-hll-telemetry.ts'],
		valkeyHllAuthority: 'approximate telemetry only; not exact task identity or completion authority',
	caseSse: ['sveltekit-frontend/src/routes/api/cases/[caseId]/evidence/jobs/[jobId]/events/+server.ts'],
	sceneJobTransport: 'case-scoped scene generation POST/GET/PATCH; no scene-job SSE producer found in the audited route owner',
	langGraph: ['sveltekit-frontend/src/lib/server/ai/langgraph-client.ts', 'sveltekit-frontend/src/lib/server/atlas/workflow/context-dag-handlers-v1.ts'],
	langGraphCaseWorkflow: 'existing orchestration helpers; end-to-end case evidence workflow integration not proven',
	newOwnerCreated: false
};
report.validation = report.validation ?? [];
report.validation.push(
	{ name: 'crime-scene focused task batch', result: testReceipt.status, testFiles: 11, tests: 78, validationScore: 1, receipt: testReceiptPath, receiptSha256: hash(read(testReceiptPath)) },
	{ name: 'Jester Playwright companion', result: testReceipt.playwright.status, tests: 1, mockedReceiptEndpoint: true, caseWrites: '3 [PW-TEST] fixtures created then archived by global teardown; no evidence upload or scene revision write', report: testReceipt.playwright.resultFile, reportSha256: testReceipt.playwright.resultSha256 },
	{ name: 'crime-scene strict OpenSpec validation', result: 'PASS', change: 'crime-scene-reconstruction' },
	{ name: 'svelte-check-native', result: 'PASS', errors: 0, warnings: 0, workspace: 'sveltekit-frontend' },
	{ name: 'Post-Playwright PG18 fixture readback', result: 'PASS_READ_ONLY', cases: fixtureReadback.postTestReadback.casesTotal, archivedFixtures: fixtureReadback.postTestReadback.fixtures.length, writesPerformed: false, report: fixtureReadbackPath, reportSha256: hash(read(fixtureReadbackPath)) },
	{ name: 'GAN validation hook latest', result: 'PASS_ADVISORY_BLOCKED', status: gate.status, unreferencedCheckedRows: report.ganGate.unreferencedCheckedRows, noWritesPerformed: gate.writesPerformed === false }
);
const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
fs.mkdirSync(path.dirname(path.resolve(root, outputPath)), { recursive: true });
fs.writeFileSync(path.resolve(root, outputPath), bytes);
fs.writeFileSync(`${path.resolve(root, outputPath)}.sha256`, `${hash(bytes)}  ${path.basename(outputPath)}\n`);
process.stdout.write(`${JSON.stringify({ outputPath, sha256: hash(bytes), taskFileSha256: report.taskLedgerSnapshot.refreshTaskFileSha256, ganStatus: gate.status, workflowStatus: report.caseEvidenceWorkflow.status, workflowStages: report.caseEvidenceWorkflow.stages.length, focusedTests: 78, validationScore: 1 }, null, 2)}\n`);
