import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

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
if (sha256(inputBytes) !== indexReceipt.outputSha256 || indexReceipt.canonicalAuthority !== false || indexReceipt.writesPerformed !== false) {
	throw new Error('EVIDENCE_INDEX_RECEIPT_MISMATCH_OR_UNSAFE_AUTHORITY');
}

const rows = inputBytes.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const matches = rows.filter((row) => row.recordType === 'catalog-match');
const tests = rows.filter((row) => row.recordType === 'test-batch');
if (matches.length !== indexReceipt.matchCount) throw new Error('CATALOG_MATCH_COUNT_MISMATCH');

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
	if (row.mappingKind === 'TASK_ID' && row.taskId) group.taskIds++;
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
	canonicalTaskIdCount: matches.filter((row) => row.mappingKind === 'TASK_ID' && row.taskId).length,
	sectionAnchorCount: matches.filter((row) => row.mappingKind !== 'TASK_ID' || !row.taskId).length,
	fourStageCounts: counts,
	byChange,
	testBatches,
	interpretation: {
		catalogReferenceOnlyIsNotBehavioralProof: true,
		modelProposalsAreNotEvidenceOrTaskAcceptance: true,
		openTaskCount: matches.filter((row) => row.ganEvidence?.DONE?.status === 'OPEN').length,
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
