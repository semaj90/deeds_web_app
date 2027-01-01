#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
function option(name, fallback) {
	const index = process.argv.indexOf(name);
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
const reconciliationFile = option('--reconciliation', '.tmp/review/openspec-46-pg18-catalog-reconciliation-20261231-v4.json');
const crimeSummaryFile = option('--crime-summary', '.tmp/review/crime-scene-pg18-evidence-summary-v5.json');
const crimeValidationFile = option('--crime-validation', '.tmp/review/crime-scene-task-validation-v6.json');
const courtroomTestFile = option('--courtroom-tests', '.tmp/review/courtroom-upload-owner-tests-v1.json');
const ganFile = option('--gan', '.tmp/review/crime-scene-gan-advisory-v6.json');
const outputFile = option('--output', '.tmp/review/openspec-pg18-inline-evidence-v1.ndjson');
const receiptFile = option('--receipt', '.tmp/review/openspec-pg18-inline-evidence-index-v1.json');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const abs = (relativePath) => path.resolve(root, relativePath);
const readJson = (relativePath) => JSON.parse(fs.readFileSync(abs(relativePath), 'utf8'));
function ref(relativePath) {
	const fullPath = abs(relativePath);
	if (!fs.existsSync(fullPath)) return { path: relativePath, exists: false };
	const bytes = fs.readFileSync(fullPath);
	return { path: relativePath, exists: true, byteLength: bytes.length, sha256: sha256(bytes) };
}
function resolveSourcePath(relativePath) {
	return [relativePath, `sveltekit-frontend/${relativePath}`, `sveltekit-frontend/src/lib/${relativePath}`, `legal/${relativePath}`]
		.map(abs).find((candidate) => fs.existsSync(candidate)) ?? null;
}

const reconciliation = readJson(reconciliationFile);
const crimeSummary = readJson(crimeSummaryFile);
const crimeValidation = readJson(crimeValidationFile);
const courtroomTests = readJson(courtroomTestFile);
const gan = readJson(ganFile);
if (reconciliation.schema !== 'atlas.openspec-pg18-task-catalog-reconciliation.v2' || reconciliation.taskEvidenceMatchCount !== 46) {
	throw new Error('PG18_RECONCILIATION_NOT_EXPECTED_46_MATCHES');
}
if (reconciliation.catalogReferenceScore !== 1 || reconciliation.taskAcceptanceScore !== null || reconciliation.writesPerformed !== false) {
	throw new Error('PG18_RECONCILIATION_AUTHORITY_INVALID');
}
if (gan.advisoryOnly !== true || gan.canonicalAuthority !== false || gan.writesPerformed !== false) {
	throw new Error('GAN_RECEIPT_NOT_READ_ONLY_ADVISORY');
}
if (courtroomTests.success !== true || courtroomTests.numPassedTests !== courtroomTests.numTotalTests || courtroomTests.numFailedTests !== 0) {
	throw new Error('COURTROOM_TEST_RECEIPT_NOT_GREEN');
}

const tableByName = new Map((reconciliation.tables ?? []).map((table) => [table.name, table]));
const crimeTaskById = new Map((crimeSummary.tasks ?? []).map((task) => [task.taskId, task]));
const crimeTestTaskIds = new Set(crimeValidation.pg18MappedTaskBatch?.mappedTaskIds ?? []);
const allTaskSources = [...new Set((reconciliation.taskEvidence ?? []).map((row) => row.tasksPath))];
const sourceBytesByPath = new Map(allTaskSources.map((filePath) => [filePath, fs.readFileSync(abs(filePath))]));
const sourceLinesByPath = new Map(allTaskSources.map((filePath) => [filePath, fs.readFileSync(abs(filePath), 'utf8').split(/\r?\n/)]));

const records = [];
for (const item of reconciliation.taskEvidence) {
	const lines = sourceLinesByPath.get(item.tasksPath);
	const tableTokens = [...new Set(item.objects.flatMap((object) => object.kind === 'table' ? [object.name] : object.kind === 'column' ? [object.table, object.name] : []).filter(Boolean))];
	const checkboxRows = (lines ?? []).map((text, index) => ({ text, line: index + 1 })).filter((row) => /^\s*[-*]\s+\[[xX~ ]\]\s+/.test(row.text));
	const sameTaskIdRows = checkboxRows.filter((row) => row.text.match(/^\s*[-*]\s+\[[xX~ ]\]\s+([^\s:]+)/)?.[1] === item.taskRef);
	const exactTaskRows = sameTaskIdRows.filter((row) => tableTokens.every((token) => row.text.includes(token)));
	const mappingKind = sameTaskIdRows.length ? 'TASK_ID' : 'SECTION_LABEL_NOT_TASK_ID';
	const reportedLineCandidate = checkboxRows.find((row) => row.line === item.taskLine && tableTokens.every((token) => row.text.includes(token))
		&& (mappingKind === 'TASK_ID' ? sameTaskIdRows.includes(row) : row.text.includes(item.taskRef)));
	const candidates = reportedLineCandidate ? [reportedLineCandidate]
		: exactTaskRows.length ? exactTaskRows
			: sameTaskIdRows.length ? sameTaskIdRows
				: checkboxRows.filter((row) => tableTokens.every((token) => row.text.includes(token)));
	const selected = [...candidates].sort((a, b) => Math.abs(a.line - item.taskLine) - Math.abs(b.line - item.taskLine))[0];
	const lineText = selected?.text ?? '';
	const checkbox = lineText.match(/^\s*[-*]\s+\[([xX~ ])\]/);
	const ledgerState = candidates.length > 1 ? 'MAPPING_AMBIGUOUS'
		: !selected ? 'UNRESOLVED'
			: checkbox?.[1]?.toLowerCase() === 'x' ? 'CHECKED_DECLARED'
		: checkbox?.[1] === '~' ? 'PARTIAL_DECLARED'
			: checkbox ? 'OPEN' : 'REFERENCE_ONLY';
	const tablesUsed = [...new Set(item.objects.filter((object) => object.kind === 'table' || object.kind === 'column').map((object) => object.table ?? object.name))];
	const catalogObjects = item.objects.map((object) => {
		const tableName = object.kind === 'table' ? object.name : object.table;
		const table = tableByName.get(tableName);
		return {
			...object,
			...(table ? { catalog: { exists: table.exists, observedRowCount: table.rowCount, columns: table.columns, indexes: table.indexes } } : {})
		};
	});
	const literals = [...lineText.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
	const sourceOwners = [...new Set(literals.filter((value) => /\.(?:ts|tsx|js|mjs|py|cpp|h|sql)$/i.test(value) && value.includes('/')))]
		.map((sourcePath) => {
			const resolved = resolveSourcePath(sourcePath);
			return { path: sourcePath, exists: Boolean(resolved), resolvedPath: resolved ? path.relative(root, resolved).replaceAll('\\', '/') : null, sha256: resolved ? sha256(fs.readFileSync(resolved)) : null };
		});
	const tests = crimeTestTaskIds.has(item.taskRef) ? {
		status: 'PARTIAL_FIXTURE_OR_CONTRACT',
		passed: crimeValidation.pg18MappedTaskBatch.assertionsPassed,
		total: crimeValidation.pg18MappedTaskBatch.assertionsTotal,
		receipt: crimeValidation.pg18MappedTaskBatch.testReport,
		receiptSha256: crimeValidation.pg18MappedTaskBatch.testReportSha256
	} : item.tasksPath.includes('crime-scene-reconstruction') && crimeSummary.tasks?.find((row) => row.taskId === item.taskRef)?.receiptReferences?.length ? {
		status: 'REFERENCED_NOT_REPLAYED_IN_THIS_INDEX',
		receipts: crimeSummary.tasks.find((row) => row.taskId === item.taskRef).receiptReferences
	} : { status: 'NOT_MAPPED_TO_A_TEST_RECEIPT' };
	const taskSourceBytes = sourceBytesByPath.get(item.tasksPath);
	const record = {
		schema: 'atlas.openspec-inline-evidence.v1',
		recordType: 'catalog-match',
		changeId: item.tasksPath.match(/legal\/openspec\/changes\/([^/]+)\/tasks\.md/)?.[1] ?? null,
		taskId: mappingKind === 'TASK_ID' ? item.taskRef : null,
		catalogAnchor: mappingKind === 'SECTION_LABEL_NOT_TASK_ID' ? item.taskRef : null,
		mappingKind,
		mappingReview: { reportedLine: item.taskLine, currentLine: selected?.line ?? null, candidateCount: candidates.length, lineRebased: selected ? selected.line !== item.taskLine : null, source: reportedLineCandidate ? 'REPORTED_LINE_RECHECKED_AGAINST_TASK_AND_CATALOG_TOKENS' : 'CURRENT_TASK_ID_OR_CATALOG_TOKEN_SEARCH', resolved: candidates.length === 1, status: candidates.length === 1 ? 'UNIQUE_CURRENT_LINE' : candidates.length ? 'AMBIGUOUS_CURRENT_LINE' : 'NO_CURRENT_LINE' },
		ledger: { path: item.tasksPath, line: selected?.line ?? null, text: lineText || null, declaredState: ledgerState, sha256: sha256(taskSourceBytes) },
		ganEvidence: {
			CREATED: { status: sourceOwners.some((owner) => owner.exists) ? 'PARTIAL_SOURCE_PRESENT' : 'UNASSESSED', sourceOwners },
			WIRED: { status: 'UNASSESSED', reason: 'This catalog reconciliation does not validate call sites or runtime execution.' },
			PROVEN: { status: item.catalogValidation?.score === 1 ? 'PROVEN_CATALOG_REFERENCE_ONLY' : 'PARTIAL_CATALOG_MATCH', score: item.catalogValidation?.score ?? null, matchedReferences: item.catalogValidation?.matchedReferences ?? null, totalReferences: item.catalogValidation?.totalReferences ?? null, objects: catalogObjects },
			DONE: { status: ledgerState === 'CHECKED_DECLARED' ? 'CHECKED_DECLARED_UNACCEPTED' : ledgerState === 'PARTIAL_DECLARED' ? 'PARTIAL_DECLARED' : ledgerState === 'OPEN' ? 'OPEN' : 'REFERENCE_ONLY', independentAcceptance: false }
		},
		pg18: { tables: tablesUsed, objects: catalogObjects },
		testEvidence: tests,
		acceptance: { status: 'NOT_ACCEPTED', independentReceipt: false },
		authority: 'OBSERVATION_ONLY'
	};
	records.push(record);
}
records.push({
	schema: 'atlas.openspec-inline-evidence.v1',
	recordType: 'test-batch',
	changeId: 'courtroom-upload-story-pipeline',
	status: 'PARTIAL_FIXTURE_OR_CONTRACT',
	testCount: courtroomTests.numTotalTests,
	passed: courtroomTests.numPassedTests,
	failed: courtroomTests.numFailedTests,
	testFiles: courtroomTests.testResults.map((test) => ({ path: path.relative(root, test.name).replaceAll('\\', '/'), status: test.status, assertionCount: test.assertionResults?.length ?? 0 })),
	receipt: ref(courtroomTestFile),
	limitations: ['No real case upload', 'No live PostgreSQL write/readback', 'No SeaweedFS round-trip', 'No task acceptance'],
	authority: 'OBSERVATION_ONLY'
});
records.push({
	schema: 'atlas.openspec-inline-evidence.v1',
	recordType: 'gan-gate',
	gateId: 'PARENT-ATLAS-GAN-01',
	status: gan.status,
	census: gan.census,
	violations: gan.violations,
	policy: gan.policy,
	advisoryOnly: true,
	canonicalAuthority: false
});

const body = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
fs.mkdirSync(path.dirname(abs(outputFile)), { recursive: true });
fs.writeFileSync(abs(outputFile), body, 'utf8');
const receipt = {
	schema: 'atlas.openspec-inline-evidence-index-receipt.v1',
	status: 'INDEXED_OBSERVATION_ONLY',
	recordCount: records.length,
	matchCount: reconciliation.taskEvidenceMatchCount,
	taskCount: records.filter((record) => record.recordType === 'catalog-match' && record.mappingKind === 'TASK_ID').length,
	sectionAnchorCount: records.filter((record) => record.recordType === 'catalog-match' && record.mappingKind === 'SECTION_LABEL_NOT_TASK_ID').length,
	uniqueCurrentLineCount: records.filter((record) => record.recordType === 'catalog-match' && record.mappingReview.status === 'UNIQUE_CURRENT_LINE').length,
	ambiguousCurrentLineCount: records.filter((record) => record.recordType === 'catalog-match' && record.mappingReview.status === 'AMBIGUOUS_CURRENT_LINE').length,
	unresolvedCurrentLineCount: records.filter((record) => record.recordType === 'catalog-match' && record.mappingReview.status === 'NO_CURRENT_LINE').length,
	gateCount: 1,
	testBatchCount: records.filter((record) => record.recordType === 'test-batch').length,
	changeCount: new Set(records.filter((record) => record.recordType === 'catalog-match').map((record) => record.changeId)).size,
	output: outputFile,
	outputSha256: sha256(Buffer.from(body)),
	inputs: [reconciliationFile, crimeSummaryFile, crimeValidationFile, courtroomTestFile, ganFile, ...allTaskSources].map(ref),
	checkboxesChanged: false,
	canonicalAuthority: false,
	writesPerformed: false
};
fs.mkdirSync(path.dirname(abs(receiptFile)), { recursive: true });
fs.writeFileSync(abs(receiptFile), `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(receipt, null, 2));
