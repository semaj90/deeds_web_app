#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
function arg(name, fallback) {
	const index = process.argv.indexOf(name);
	return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
function readJson(relativePath) {
	return JSON.parse(fs.readFileSync(path.resolve(root, relativePath), 'utf8'));
}
function sha256(bytes) {
	return crypto.createHash('sha256').update(bytes).digest('hex');
}
function fileRef(relativePath) {
	const resolved = path.resolve(root, relativePath);
	if (!fs.existsSync(resolved)) return { path: relativePath, exists: false };
	const bytes = fs.readFileSync(resolved);
	return { path: relativePath, exists: true, sha256: sha256(bytes), byteLength: bytes.length };
}

const taskFile = arg('--task-file', 'legal/openspec/changes/crime-scene-reconstruction/tasks.md');
const pgSummaryFile = arg('--pg-summary', '.tmp/review/crime-scene-pg18-evidence-summary-v4.json');
const validationFile = arg('--validation', '.tmp/review/crime-scene-task-validation-v5.json');
const ganFile = arg('--gan', '.tmp/review/crime-scene-gan-advisory-v5.json');
const outputFile = arg('--output', '.tmp/review/crime-scene-inline-evidence-v1.ndjson');
const receiptFile = arg('--receipt', '.tmp/review/crime-scene-inline-evidence-index-v1.json');

const taskBytes = fs.readFileSync(path.resolve(root, taskFile));
const summary = readJson(pgSummaryFile);
const validation = readJson(validationFile);
const gan = readJson(ganFile);
const inputRefs = [taskFile, pgSummaryFile, validationFile, ganFile].map(fileRef);
if (inputRefs.some((ref) => !ref.exists)) throw new Error('INLINE_EVIDENCE_INPUT_MISSING');
if (summary.authority !== 'OBSERVATION_ONLY' || summary.summary?.taskCheckboxesChanged !== false) {
	throw new Error('PG18_SUMMARY_AUTHORITY_INVALID');
}
if (gan.advisoryOnly !== true || gan.canonicalAuthority !== false || gan.writesPerformed !== false) {
	throw new Error('GAN_RECEIPT_NOT_READ_ONLY_ADVISORY');
}

const testByTask = new Map();
for (const taskId of validation.pg18MappedTaskBatch?.mappedTaskIds ?? []) {
	testByTask.set(taskId, {
		status: 'PARTIAL',
		passed: validation.pg18MappedTaskBatch.assertionsPassed,
		total: validation.pg18MappedTaskBatch.assertionsTotal,
		receipt: validation.pg18MappedTaskBatch.testReport,
		receiptSha256: validation.pg18MappedTaskBatch.testReportSha256
	});
}
for (const taskId of validation.focusedTaskIds ?? []) {
	if (!testByTask.has(taskId)) testByTask.set(taskId, { status: 'PARTIAL', receipt: validation.inputs?.vitestJson, receiptSha256: validation.inputs?.vitestJsonSha256 });
}

const records = [];
for (const task of [...(summary.tasks ?? [])].sort((a, b) => a.taskId.localeCompare(b.taskId))) {
	const catalog = (task.pg18 ?? []).map((table) => ({
		table: table.table,
		exists: table.exists,
		rowCount: table.rowCount,
		columns: (table.columns ?? []).map(({ name, type, nullable }) => ({ name, type, nullable })),
		indexes: (table.indexes ?? []).map(({ name, definition }) => ({ name, definition }))
	}));
	const checked = (task.ledgerRows ?? []).filter((row) => row.ledgerState === 'CHECKED_DECLARED');
	const partial = (task.ledgerRows ?? []).filter((row) => row.ledgerState === 'PARTIAL_DECLARED');
	const record = {
		schema: 'atlas.crime-scene-inline-evidence.v1',
		recordType: 'task',
		taskId: task.taskId,
		ledger: {
			path: taskFile,
			sha256: sha256(taskBytes),
			rows: (task.ledgerRows ?? []).map(({ line, ledgerState, text }) => ({ line, ledgerState, text }))
		},
		ganEvidence: {
			CREATED: { status: (task.sourceFileEvidence ?? []).length ? 'PARTIAL' : 'MISSING', evidence: task.sourceFileEvidence ?? [] },
			WIRED: { status: 'UNVERIFIED', reason: 'Catalog and test inventories do not prove a live call path.' },
			PROVEN: { status: catalog.length ? 'PARTIAL' : 'MISSING', evidence: catalog },
			DONE: { status: checked.length ? 'DECLARED_UNACCEPTED' : partial.length ? 'PARTIAL_DECLARED' : 'OPEN', checkedLineCount: checked.length, partialLineCount: partial.length, acceptanceReceipt: null }
		},
		sourceOwners: task.sourceFileEvidence ?? [],
		pg18Catalog: catalog,
		testEvidence: testByTask.get(task.taskId) ?? { status: 'NOT_MAPPED', receipt: null },
		receiptReferences: task.receiptReferences ?? [],
		acceptance: { status: 'NOT_ACCEPTED', independentReceipt: false },
		authority: 'OBSERVATION_ONLY'
	};
	records.push(record);
}
records.push({
	schema: 'atlas.crime-scene-inline-evidence.v1',
	recordType: 'gan-gate',
	gateId: 'CRIME-SCENE-GAN-01',
	status: gan.status,
	counts: gan.census ?? null,
	violations: gan.violations ?? [],
	policy: gan.policy,
	evidenceRef: fileRef(ganFile),
	authority: 'OBSERVATION_ONLY'
});

const body = `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
const outputPath = path.resolve(root, outputFile);
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, body, 'utf8');
const outputDigest = sha256(Buffer.from(body));
const receipt = {
	schema: 'atlas.crime-scene-inline-evidence-index-receipt.v1',
	status: 'INDEXED_OBSERVATION_ONLY',
	recordCount: records.length,
	taskCount: records.filter((record) => record.recordType === 'task').length,
	ganGateCount: records.filter((record) => record.recordType === 'gan-gate').length,
	output: outputFile,
	outputSha256: outputDigest,
	receiptPath: receiptFile,
	inputRefs,
	checkboxesChanged: false,
	canonicalAuthority: false,
	writesPerformed: false
};
const receiptPath = path.resolve(root, receiptFile);
fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
console.log(JSON.stringify(receipt, null, 2));
