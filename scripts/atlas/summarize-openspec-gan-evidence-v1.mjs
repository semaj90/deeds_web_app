import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildOpenSpecPg18InlineEvidenceRecordsV2 } from './build-openspec-pg18-inline-evidence-index-v2.mjs';
import { buildWave35TaskTestEvidenceOverlayV1 } from './build-wave35-task-test-evidence-overlay-v1.mjs';

const root = process.cwd();
const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const inputFile = option('--input', '.tmp/review/openspec-pg18-inline-evidence-v4.ndjson');
const receiptFile = option('--index-receipt', '.tmp/review/openspec-pg18-inline-evidence-index-v4.json');
const outputFile = option('--output', '.tmp/review/openspec-pg18-gan-four-stage-summary-v1.json');
const absolute = (file) => path.resolve(root, file);
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

const inputBytes = fs.readFileSync(absolute(inputFile));
const indexReceipt = JSON.parse(fs.readFileSync(absolute(receiptFile), 'utf8'));
const v2 = indexReceipt.schema === 'atlas.openspec-pg18-inline-evidence-index-receipt.v2';
const digest = bytes => v2 ? 'sha256:' + sha256(bytes) : sha256(bytes);
if ((!v2 && indexReceipt.schema !== 'atlas.openspec-inline-evidence-index-receipt.v1')
	|| digest(inputBytes) !== indexReceipt.outputSha256 || indexReceipt.canonicalAuthority !== false || indexReceipt.writesPerformed !== false) {
	throw new Error('EVIDENCE_INDEX_RECEIPT_MISMATCH_OR_UNSAFE_AUTHORITY');
}

const rows = inputBytes.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const matches = rows.filter((row) => row.recordType === 'catalog-match');
const tests = rows.filter((row) => row.recordType === 'test-batch');
if (matches.length !== (v2 ? indexReceipt.recordCount : indexReceipt.matchCount)) throw new Error('CATALOG_MATCH_COUNT_MISMATCH');
const validation = option('--validation', null);
let observations = null;
if (v2) {
	const catalogFile = absolute(indexReceipt.input);
	if (!catalogFile.startsWith(root + path.sep)) throw new Error('INVALID_CATALOG_PATH');
	const bytes = fs.readFileSync(catalogFile);
	if (digest(bytes) !== indexReceipt.inputSha256) throw new Error('CATALOG_CHECKSUM_MISMATCH');
	const catalog = JSON.parse(bytes.toString('utf8'));
	const rebuilt = buildOpenSpecPg18InlineEvidenceRecordsV2(catalog, root);
	if (catalog.workspaceContentRevision !== indexReceipt.workspaceRevision
		|| JSON.stringify(rows) !== JSON.stringify(rebuilt)) throw new Error('INDEX_REPLAY_MISMATCH');
	if (validation) {
		const proof = fs.readFileSync(absolute(validation));
		const overlay = buildWave35TaskTestEvidenceOverlayV1({ pgRecords: matches, root,
			workspaceRevision: indexReceipt.workspaceRevision, validation: JSON.parse(proof.toString('utf8')) });
		observations = { validation, sha256: digest(proof), status: overlay.status,
			rows: overlay.rows.map(({taskId, taskRef, taskBlockSha256, testEvidence: e}) => ({
				taskId, taskRef, taskBlockSha256, status: e.status, score: e.validationScore,
				passed: e.assertionsPassed, total: e.assertionsTotal, receipt: e.receipt, receiptSha256: e.receiptSha256
			})) };
	}
} else if (validation) throw new Error('VALIDATION_REQUIRES_V2');
const isTask = row => Boolean(row.taskId && (v2
	? row.mappingReview.pairJoinEligible && row.mappingReview.status === 'EXACT_CURRENT_TASK'
	: row.mappingKind === 'TASK_ID'));

const fields = ['CREATED', 'WIRED', 'PROVEN', 'DONE'];
const counts = Object.fromEntries(fields.map((field) => [field, {}]));
for (const row of matches) {
	for (const field of fields) {
		const evidence = row.ganEvidence?.[field];
		const status = evidence?.status ?? 'MISSING';
		counts[field][status] = (counts[field][status] ?? 0) + 1;
	}
}

const byChange = {};
for (const row of matches) {
	const group = byChange[row.changeId] ??= { catalogMatches: 0, taskIds: 0, sectionAnchors: 0, created: {}, wired: {}, proven: {}, done: {} };
	group.catalogMatches++;
	if (isTask(row)) group.taskIds++;
	else group.sectionAnchors++;
	for (const [field, key] of [['CREATED', 'created'], ['WIRED', 'wired'], ['PROVEN', 'proven'], ['DONE', 'done']]) {
		const status = row.ganEvidence?.[field]?.status ?? 'MISSING';
		group[key][status] = (group[key][status] ?? 0) + 1;
	}
}

const testBatches = tests.map((row) => ({
	changeId: row.changeId,
	status: row.status,
	passed: row.passed,
	testCount: row.testCount,
	failed: row.failed,
	testFiles: row.testFiles,
	receipt: row.receipt,
	limitations: row.limitations,
	authority: row.authority
}));
const output = {
	schema: 'atlas.openspec-gan-four-stage-summary.v1',
	status: 'OBSERVATION_ONLY',
	inputFile,
	inputSha256: sha256(inputBytes),
	indexReceipt: receiptFile,
	indexReceiptSha256: sha256(fs.readFileSync(absolute(receiptFile))),
	catalogMatchCount: matches.length,
	canonicalTaskIdCount: matches.filter(isTask).length,
	sectionAnchorCount: matches.filter(row => !isTask(row)).length,
	...(v2 && {
		workspaceRevision: indexReceipt.workspaceRevision,
		ledgerMarks: { open: matches.filter(row => row.ledger.declaredState === ' ').length,
			partial: matches.filter(row => row.ledger.declaredState === '~').length,
			checked: matches.filter(row => /^(x|X)$/.test(row.ledger.declaredState)).length },
		catalogCountDrift: matches.filter(row => row.pg18.objects.some(o => o.rowCountMatches === false))
			.map(row => ({ sourceRef: row.ledger.currentSourceRef, taskId: row.taskId,
				deltas: row.pg18.objects.filter(o => o.rowCountMatches === false)
					.map(({table, claimedRows, observedRows}) => ({table, claimedRows, observedRows})) })),
		candidateSuiteObservations: observations,
	}),
	fourStageCounts: counts,
	byChange,
	testBatches,
	interpretation: {
		catalogReferenceOnlyIsNotBehavioralProof: true,
		modelProposalsAreNotEvidenceOrTaskAcceptance: true,
		openTaskCount: matches.filter(row => v2 ? row.ledger.declaredState === ' ' : row.ganEvidence?.DONE?.status === 'OPEN').length,
		unsupportedCompletionClaims: 'Preserve current GAN gate result; this summary does not alter or override it.'
	},
	canonicalAuthority: false,
	databaseWrites: 0,
	taskCheckboxesChanged: false
};
const body = `${JSON.stringify(output, null, 2)}\n`;
fs.mkdirSync(path.dirname(absolute(outputFile)), { recursive: true });
fs.writeFileSync(absolute(outputFile), body, 'utf8');
console.log(JSON.stringify({ outputFile, outputSha256: sha256(Buffer.from(body)), ...output }, null, 2));
