#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const repo = process.cwd();
const args = process.argv.slice(2);
function option(name, fallback) {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : fallback;
}
const inputFile = option('--input', '.tmp/review/crime-scene-focused-tests-20261231-v1.json');
const actionTestsFile = option('--action-tests', '.tmp/review/crime-scene-action-tests-20261231-v2.json');
const progressTestsFile = option('--progress-tests', '.tmp/review/crime-scene-progress-event-tests-v1.json');
const taskBatchTestsFile = option('--task-batch-tests', '.tmp/review/crime-scene-pg18-task-batch-tests-v1.json');
const taskFile = option('--task-file', 'legal/openspec/changes/crime-scene-reconstruction/tasks.md');
const taskStateChange = option('--task-state-change', 'none');
const playwrightFile = option('--playwright-json', 'sveltekit-frontend/test-results/e2e-results.json');
const outputFile = option('--output', '.tmp/review/crime-scene-task-validation-v1.json');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const readBytes = (file) => fs.readFileSync(path.resolve(repo, file));
const input = JSON.parse(readBytes(inputFile));
const actionTests = JSON.parse(readBytes(actionTestsFile));
const progressTests = JSON.parse(readBytes(progressTestsFile));
const taskBatchTests = JSON.parse(readBytes(taskBatchTestsFile));
const taskBytes = readBytes(taskFile);
const playwright = JSON.parse(readBytes(playwrightFile));
const testsByPath = new Map((input.testResults ?? []).map((row) => [path.resolve(row.name).toLowerCase(), row]));
function findSuite(rows) {
	for (const row of rows ?? []) {
		const normalizedFile = row.file?.replaceAll('\\', '/') ?? '';
		if (normalizedFile.endsWith('e2e/qa-jester-task-companion.spec.ts')
			|| path.basename(normalizedFile) === 'qa-jester-task-companion.spec.ts') return row;
		const nested = findSuite(row.suites);
		if (nested) return nested;
	}
	return null;
}
function findSpecByFile(rows, suffix) {
	for (const row of rows ?? []) {
		const normalizedFile = row.file?.replaceAll('\\', '/') ?? '';
		if (normalizedFile.endsWith(suffix) || path.basename(normalizedFile) === path.basename(suffix)) return row;
		const nested = findSpecByFile(row.suites, suffix);
		if (nested) return nested;
	}
	return null;
}
const playwrightSpec = findSuite(playwright.suites ?? []);
const playwrightTest = playwrightSpec?.specs?.find((row) => row.title === 'task companion opens receipts, contextual notes, and minimizes without changing ledger state');
const playwrightPassed = Boolean(playwright.stats?.expected >= 1 && playwright.stats?.unexpected === 0 && playwrightTest?.ok && playwrightTest.tests?.some((row) => row.results?.some((result) => result.status === 'passed')));
const authorizedUploadSpec = findSpecByFile(playwright.suites ?? [], 'e2e/crime-scene-evidence-upload-gated.spec.ts');
const authorizedUploadCase = authorizedUploadSpec?.specs?.find((row) => row.title === 'real synthetic evidence upload is bound to its disposable case and appears in reconstruction intake');
const authorizedUploadResult = authorizedUploadCase?.tests?.flatMap((row) => row.results ?? []).at(-1);
const authorizedUploadStatus = authorizedUploadResult?.status === 'passed' ? 'PASS_DURABLE_UPLOAD_AND_INTAKE'
	: authorizedUploadResult?.status === 'skipped' ? 'NOT_RUN_EXPLICIT_DISPOSABLE_CASE_GATE'
		: authorizedUploadResult?.status === 'failed' ? 'FAILED'
			: 'NOT_PRESENT_IN_PLAYWRIGHT_REPORT';

const specs = {
	'SCENE-02': [
		'sveltekit-frontend/src/lib/components/reconstruction/SceneGenerationJobPanel.spec.ts',
		'sveltekit-frontend/src/lib/server/db/schema/scene-generation-jobs-schema-contract.spec.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/scene-generation-job-lifecycle-v1.spec.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/enqueue-scene-generation-job-v1.spec.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/dispatch-scene-generation-jobs-v1.spec.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/run-scene-generation-job-v1.spec.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/scene-generation-worker-v1.spec.ts',
		'sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/jobs/jobs.route.spec.ts'
	],
	'VR-00': [
		'sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-pipeline-v1.spec.ts'
	],
	'MARK-02': [
		'sveltekit-frontend/src/lib/server/scene-markers/move-marker-mesh-asset.spec.ts',
		'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneKey]/markers/markers-anchor-refs.route.spec.ts'
	]
};
const owners = {
	'SCENE-02': [
		'sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/jobs/+server.ts',
		'sveltekit-frontend/src/lib/components/reconstruction/SceneGenerationJobPanel.svelte',
		'sveltekit-frontend/src/lib/server/db/schema/scene-generation-jobs.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/scene-generation-job-lifecycle-v1.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/enqueue-scene-generation-job-v1.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/dispatch-scene-generation-jobs-v1.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/run-scene-generation-job-v1.ts',
		'sveltekit-frontend/src/lib/server/reconstruction/scene-generation-worker-v1.ts'
	],
	'VR-00': [
		'sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-source-identity-v1.ts'
	],
	'MARK-02': [
		'sveltekit-frontend/src/lib/server/scene-markers/move-marker.ts',
		'sveltekit-frontend/src/lib/server/scene/marker-anchor-binding-v1.ts',
		'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneKey]/markers/+server.ts',
		'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneKey]/markers/[markerId]/+server.ts'
	]
};

const taskText = taskBytes.toString('utf8');
const tasks = Object.entries(specs).map(([taskId, specFiles]) => {
	const evidence = specFiles.map((relativePath) => {
		const row = testsByPath.get(path.resolve(repo, relativePath).toLowerCase());
		if (!row) throw new Error(`TEST_REPORT_MISSING_SPEC:${taskId}:${relativePath}`);
		const assertions = row.assertionResults ?? [];
		return {
			path: relativePath,
			status: row.status,
			assertions: assertions.length,
			passed: assertions.filter((test) => test.status === 'passed').length,
			failed: assertions.filter((test) => test.status !== 'passed').length,
			specSha256: hash(readBytes(relativePath))
		};
	});
	if (evidence.some((row) => row.status !== 'passed' || row.failed !== 0)) throw new Error(`TASK_TESTS_NOT_GREEN:${taskId}`);
	const ownerFiles = owners[taskId].map((relativePath) => ({ path: relativePath, sha256: hash(readBytes(relativePath)) }));
	return {
		taskId,
		ledgerEntryPresent: new RegExp(`\\b${taskId}\\b`).test(taskText),
		implementationStatus: 'PARTIAL',
		acceptanceInferred: false,
		validationScore: evidence.reduce((total, row) => total + row.passed, 0) / Math.max(1, evidence.reduce((total, row) => total + row.assertions, 0)),
		assertionsPassed: evidence.reduce((total, row) => total + row.passed, 0),
		assertionsTotal: evidence.reduce((total, row) => total + row.assertions, 0),
		testFiles: evidence,
		implementationOwners: ownerFiles,
		remainingAcceptance: taskId === 'SCENE-02'
			? ['authorized case-scoped execution', 'live database persistence/readback', 'browser upload-to-scene workflow']
			: taskId === 'VR-00'
				? ['real authorized evidence bytes', 'current source digest and decoder observation', 'browser workflow receipt']
				: ['real authorized case mesh marker save/readback', 'stale mesh revision handling', 'browser picking-to-save flow']
	};
});
const sceneActionTestPath = 'sveltekit-frontend/src/lib/reconstruction/set-the-scene-workflow-v1.spec.ts';
const sceneActionTest = (actionTests.testResults ?? []).find((row) => path.resolve(row.name).toLowerCase() === path.resolve(repo, sceneActionTestPath).toLowerCase());
if (!sceneActionTest || sceneActionTest.status !== 'passed' || sceneActionTest.assertionResults?.some((row) => row.status !== 'passed')) {
	throw new Error('SCENE_01_HANDOFF_ADVERSARIAL_TEST_NOT_GREEN');
}
const sceneActionOwners = [
	'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.svelte',
	'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.server.ts',
	'sveltekit-frontend/src/lib/reconstruction/set-the-scene-workflow-v1.ts'
].map((relativePath) => ({ path: relativePath, sha256: hash(readBytes(relativePath)) }));
const progressSpecPath = 'sveltekit-frontend/src/lib/components/evidence/evidence-progress-event-client-v1.spec.ts';
const progressTest = (progressTests.testResults ?? []).find((row) => path.resolve(row.name).toLowerCase() === path.resolve(repo, progressSpecPath).toLowerCase());
if (!progressTest || progressTest.status !== 'passed' || progressTest.assertionResults?.some((row) => row.status !== 'passed')) {
	throw new Error('CASE_EVIDENCE_PROGRESS_ADMISSION_TEST_NOT_GREEN');
}
const progressOwners = [
	'sveltekit-frontend/src/lib/components/agent/OpenSpecJester.svelte',
	'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.svelte',
	'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.server.ts',
	'sveltekit-frontend/src/lib/components/evidence/evidence-progress-event-client-v1.ts',
	'sveltekit-frontend/src/routes/api/cases/[caseId]/evidence/jobs/[jobId]/events/+server.ts',
	'sveltekit-frontend/src/lib/server/db/schema-postgres.ts'
].map((relativePath) => ({ path: relativePath, sha256: hash(readBytes(relativePath)) }));
if (!taskBatchTests.success || taskBatchTests.numFailedTests !== 0 || taskBatchTests.numPassedTests !== 58) {
	throw new Error('PG18_TASK_BATCH_NOT_GREEN_OR_EXPECTED_ASSERTION_COUNT_CHANGED');
}
const taskBatchRows = taskBatchTests.testResults.map((row) => ({
	path: path.relative(repo, row.name).replaceAll('\\', '/'),
	status: row.status,
	assertionsPassed: row.assertionResults.filter((test) => test.status === 'passed').length,
	assertionsTotal: row.assertionResults.length,
	sha256: hash(fs.readFileSync(row.name))
}));
const taskBatchOwners = [
	'sveltekit-frontend/src/lib/components/reconstruction/CaseScenePlanBuilder.audit.spec.ts',
	'sveltekit-frontend/src/lib/server/db/schema/scene-generation-jobs-schema-contract.spec.ts',
	'sveltekit-frontend/src/lib/server/scene-document-revisions-v1.spec.ts',
	'sveltekit-frontend/src/lib/splat/scene-document-v1.spec.ts',
	'sveltekit-frontend/src/lib/server/features/evidence/video/video-storybook-coverage-v1.spec.ts',
	'sveltekit-frontend/src/routes/api/cases/[id]/evidence/[evidenceId]/location-candidates/location-candidates.route.spec.ts'
].map((relativePath) => ({ path: relativePath, sha256: hash(readBytes(relativePath)) }));
tasks.unshift({
	taskId: 'SCENE-01',
	ledgerEntryPresent: new RegExp('\\bSCENE-01\\b').test(taskText),
	implementationStatus: 'PARTIAL',
	acceptanceInferred: false,
	validationScore: sceneActionTest.assertionResults.length
		? sceneActionTest.assertionResults.filter((row) => row.status === 'passed').length / sceneActionTest.assertionResults.length : 0,
	assertionsPassed: sceneActionTest.assertionResults.filter((row) => row.status === 'passed').length,
	assertionsTotal: sceneActionTest.assertionResults.length,
	testFiles: [{ path: sceneActionTestPath, status: sceneActionTest.status,
		assertions: sceneActionTest.assertionResults.length,
		passed: sceneActionTest.assertionResults.filter((row) => row.status === 'passed').length,
		failed: sceneActionTest.assertionResults.filter((row) => row.status !== 'passed').length,
		specSha256: hash(readBytes(sceneActionTestPath)) }],
	implementationOwners: sceneActionOwners,
	remainingAcceptance: ['browser proof for the new evidence-row action', 'authorized disposable-case upload', 'current PG18 evidence-to-case readback']
});
const output = {
	schema: 'atlas.crime-scene-task-validation.v1',
	generatedAtUtc: new Date().toISOString(),
	status: input.success && input.numFailedTests === 0 ? 'PARTIAL_IMPLEMENTATION_TESTS_PASS' : 'BLOCKED_TESTS_NOT_GREEN',
	authority: 'OBSERVATION_ONLY',
	canonicalAuthority: false,
	writesPerformed: authorizedUploadStatus === 'PASS_DURABLE_UPLOAD_AND_INTAKE',
	taskCheckboxesChanged: taskStateChange !== 'none',
	taskStateChange,
	inputs: {
		vitestJson: inputFile,
		vitestJsonSha256: hash(readBytes(inputFile)),
		actionTestsJson: actionTestsFile,
		actionTestsJsonSha256: hash(readBytes(actionTestsFile)),
		taskFile,
		taskFileSha256: hash(taskBytes),
		vitestSuccess: input.success,
		testSuitesPassed: input.numPassedTestSuites,
		testSuitesTotal: input.numTotalTestSuites,
		testsPassed: input.numPassedTests,
		testsTotal: input.numTotalTests,
		testsFailed: input.numFailedTests,
		playwrightJson: playwrightFile,
		playwrightJsonSha256: hash(readBytes(playwrightFile))
	},
	validationScore: input.numPassedTests / Math.max(1, input.numTotalTests),
	playwright: {
		status: playwrightPassed ? 'PASS_FIXTURE_ONLY' : 'NOT_PROVEN',
		testFile: 'sveltekit-frontend/tests/e2e/qa-jester-task-companion.spec.ts',
		testTitle: playwrightTest?.title ?? null,
		passed: playwrightPassed,
		resultFile: playwrightFile,
		resultSha256: hash(readBytes(playwrightFile)),
		receiptEndpointMockedByTest: true,
		caseEvidenceUploadTested: false,
		disposableCaseUploadGate: {
			status: authorizedUploadStatus,
			testFile: 'sveltekit-frontend/tests/e2e/crime-scene-evidence-upload-gated.spec.ts',
			requiresExplicitDisposableCaseAndUploadAuthorization: true,
			durableEvidenceWriteOccurred: authorizedUploadStatus === 'PASS_DURABLE_UPLOAD_AND_INTAKE',
			acceptanceInferred: false
		},
		caseSceneSaveTested: false,
		acceptanceInferred: false
	},
	caseEvidenceProgress: {
		status: 'PARTIAL',
		implementation: 'Jester subscribes to existing case-authorized SSE only for up to eight SSR-selected active jobs; validates case/job/evidence identity, source revision and monotonic event cursor before UI updates.',
		testFile: progressSpecPath,
		testStatus: progressTest.status,
		assertionsPassed: progressTest.assertionResults.filter((row) => row.status === 'passed').length,
		assertionsTotal: progressTest.assertionResults.length,
		testReport: progressTestsFile,
		testReportSha256: hash(readBytes(progressTestsFile)),
		implementationOwners: progressOwners,
		liveCaseStreamObserved: false,
		caseWritePerformed: false,
		acceptanceInferred: false,
		remainingAcceptance: ['live authorized disposable-case event stream', 'progress visible through terminal job status in browser', 'event history gap and authorization revocation UI review']
	},
	pg18MappedTaskBatch: {
		status: 'PARTIAL',
		testReport: taskBatchTestsFile,
		testReportSha256: hash(readBytes(taskBatchTestsFile)),
		assertionsPassed: taskBatchTests.numPassedTests,
		assertionsTotal: taskBatchTests.numTotalTests,
		validationScore: taskBatchTests.numPassedTests / Math.max(1, taskBatchTests.numTotalTests),
		testFiles: taskBatchRows,
		implementationOwners: taskBatchOwners,
		mappedTaskIds: ['SCENE-02', 'LOC-PERSIST-01', 'STORYBOOK-03', 'CASE-SCENE-E2E-02b', 'COMP-01'],
		acceptanceInferred: false,
		remainingAcceptance: ['tasks without matching source/test owners remain unaudited', 'fixture tests are not live PG18 or authorized case acceptance']
	},
	tasks
};
if (!input.success || input.numFailedTests !== 0 || !playwrightPassed) throw new Error('VALIDATION_REPORT_NOT_GREEN');
fs.mkdirSync(path.dirname(path.resolve(repo, outputFile)), { recursive: true });
fs.writeFileSync(path.resolve(repo, outputFile), `${JSON.stringify(output, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: output.status, tasks: tasks.map(({ taskId, assertionsPassed, assertionsTotal }) => ({ taskId, assertionsPassed, assertionsTotal })), validationScore: output.validationScore, outputFile }, null, 2)}\n`);
