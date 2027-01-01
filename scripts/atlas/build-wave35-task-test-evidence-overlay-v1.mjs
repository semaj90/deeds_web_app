#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const normalizeDigest = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value) ? `sha256:${value.toLowerCase()}` : value;
const canonicalJson = (value) => Array.isArray(value)
	? `[${value.map(canonicalJson).join(',')}]`
	: value && typeof value === 'object'
		? `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
		: JSON.stringify(value);

function readWithinRoot(root, relativePath) {
	if (typeof relativePath !== 'string' || !relativePath.trim()) throw new Error('EVIDENCE_PATH_MISSING');
	if (path.isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes('..')) throw new Error('EVIDENCE_PATH_OUTSIDE_ROOT');
	const full = fs.realpathSync(path.resolve(root, relativePath));
	const rel = path.relative(fs.realpathSync(root), full);
	if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('EVIDENCE_PATH_OUTSIDE_ROOT');
	const bytes = fs.readFileSync(full);
	return { full, bytes, digest: sha256(bytes) };
}

function addCheck(checks, name, expected, actual) {
	const normalizedExpected = normalizeDigest(expected);
	checks.push({ name, expected: normalizedExpected ?? null, actual: actual ?? null, passed: normalizedExpected !== null && normalizedExpected !== undefined && normalizedExpected === actual });
}

export function buildWave35TaskTestEvidenceOverlayV1({ pgRecords, validation, root = ROOT, workspaceRevision }) {
	if (!Array.isArray(pgRecords)) throw new Error('PG18_INLINE_RECORDS_REQUIRED');
	if (validation?.schema !== 'atlas.crime-scene-task-validation.v1'
		|| validation.authority !== 'OBSERVATION_ONLY'
		|| validation.canonicalAuthority !== false
		|| validation.writesPerformed !== false
		|| validation.taskCheckboxesChanged !== false) throw new Error('VALIDATION_REPORT_AUTHORITY_INVALID');
	if (!/^sha256:[a-f0-9]{64}$/i.test(workspaceRevision ?? '')) throw new Error('CURRENT_WORKSPACE_REVISION_REQUIRED');
	const ledgerPath = validation.inputs?.taskFile;
	if (ledgerPath !== 'legal/openspec/changes/crime-scene-reconstruction/tasks.md') throw new Error('WRONG_LEDGER');
	const ledger = readWithinRoot(root, ledgerPath);
	const lines = ledger.bytes.toString('utf8').split(/\r?\n/);
	const cohort = pgRecords.filter(row => row?.recordType === 'catalog-match' && row.changeId === 'crime-scene-reconstruction');
	const indexById = new Map(cohort.map(row => [row.taskId, row]));
	if (indexById.size !== cohort.length || new Set(validation.tasks.map(t => t.taskId)).size !== validation.tasks.length)
		throw new Error('DUPLICATE_TASK_ID');
	const common = [];
	const load = key => {
		const file = readWithinRoot(root, validation.inputs[key]);
		addCheck(common, key + '_checksum', validation.inputs[key + 'Sha256'], file.digest);
		return JSON.parse(file.bytes.toString('utf8'));
	};
	const start = load('before');
	const end = load('after');
	const raw = load('vitestJson');
	const testReceipt = { digest: normalizeDigest(validation.inputs.vitestJsonSha256) };
	addCheck(common, 'ledger_at_validation', validation.inputs.taskFileSha256, ledger.digest);
	addCheck(common, 'ledger_at_start', start.before?.files?.[ledgerPath], ledger.digest);
	addCheck(common, 'workspace_at_start', start.before?.workspaceRevision, workspaceRevision);
	addCheck(common, 'workspace_at_validation', validation.workspaceRevision, workspaceRevision);
	addCheck(common, 'stable_sources', canonicalJson(start.before), canonicalJson(end.after));
	addCheck(common, 'runner_exit_code', 0, end.exitCode);
	const suites = new Map();
	for (const suite of raw.testResults ?? []) {
		const key = path.relative(root, suite.name).replaceAll('\\','/');
		if (suites.has(key)) throw new Error('DUPLICATE_SUITE');
		suites.set(key, suite);
	}
	const all = [...suites.values()].flatMap(s => s.assertionResults);
	addCheck(common, 'successful_run', true, raw.success);
	addCheck(common, 'tests_in_report', all.length, raw.numTotalTests);
	addCheck(common, 'passed_in_report', all.filter(c => c.status === 'passed').length, raw.numPassedTests);
	const rows = [];
	for (const task of validation.tasks ?? []) {
		const indexRecord = indexById.get(task.taskId);
		if (!indexRecord) continue;
		const checks = [...common];
		const line = indexRecord.ledger?.currentLine;
		const taskRef = indexRecord.ledger?.currentSourceRef;
		const taskHash = indexRecord.ledger?.taskBlockSha256;
		const currentLine = Number.isInteger(line) && line > 0 ? lines[line - 1] : null;
		const currentTaskHash = currentLine ? blockHash(taskBlock(lines, line - 1)) : null;
		addCheck(checks, 'index_workspace', indexRecord.workspaceRevision, workspaceRevision);
		addCheck(checks, 'ledger_path', indexRecord.ledger.path, ledgerPath);
		addCheck(checks, 'declaration', task.taskId, currentLine?.match(/^\s*- \[[ x~]\]\s+([^\s:]+)/)?.[1]);
		addCheck(checks, 'execution_ref', task.taskRef, taskRef);
		addCheck(checks, 'execution_block', task.taskBlockSha256, currentTaskHash);
		addCheck(checks, 'current_task_source_revision', indexRecord.ledger?.sha256, ledger.digest);
		addCheck(checks, 'current_task_block_hash', taskHash, currentTaskHash);
		checks.push({ name: 'exact_current_task_ref', expected: `legal/openspec/changes/crime-scene-reconstruction/tasks.md#L${line}`, actual: taskRef, passed: !!line && taskRef === `legal/openspec/changes/crime-scene-reconstruction/tasks.md#L${line}` });
		const files = [];
		const suitesForTask = (task.testFiles ?? []).map(f => suites.get(f.path));
		const cases = suitesForTask.flatMap(s => s?.assertionResults ?? []);
		const total = cases.length;
		const passed = cases.filter(c => c.status === 'passed').length;
		addCheck(checks, 'owns_source', true, (task.implementationOwners?.length ?? 0) > 0);
		addCheck(checks, 'suite_coverage', true, total > 0 && suitesForTask.every(s =>
			s?.status === 'passed' && s.assertionResults.length > 0 && s.assertionResults.every(c => c.status === 'passed' && !!c.fullName)));
		addCheck(checks, 'passed_count', task.assertionsPassed, passed);
		addCheck(checks, 'total_count', task.assertionsTotal, total);
		for (const evidence of [...(task.testFiles ?? []), ...(task.implementationOwners ?? [])]) {
			if (files.some(f => f.path === evidence.path)) throw new Error('DUPLICATE_EVIDENCE_PATH');
			const actual = readWithinRoot(root, evidence.path).digest;
			const declared = (task.testFiles ?? []).includes(evidence) ? evidence.specSha256 : evidence.sha256;
			addCheck(checks, 'at_start:' + evidence.path, start.before?.files?.[evidence.path], actual);
			const normalizedDeclared = normalizeDigest(declared);
			files.push({ path: evidence.path, sha256: actual, expectedSha256: normalizedDeclared ?? null, current: !!normalizedDeclared && normalizedDeclared === actual, role: (task.testFiles ?? []).includes(evidence) ? 'test' : 'implementation-owner' });
			checks.push({ name: `file:${evidence.path}`, expected: normalizedDeclared ?? null, actual, passed: !!normalizedDeclared && normalizedDeclared === actual });
		}
		const boundedScore = Number.isSafeInteger(passed) && Number.isSafeInteger(total) && total > 0 && passed >= 0 && passed <= total
			? passed / total : null;
		const integrityPassed = checks.every((check) => check.passed);
		rows.push({
			schema: 'atlas.wave35-task-test-evidence-overlay-row.v1',
			changeId: 'crime-scene-reconstruction',
			taskId: task.taskId,
			taskRef,
			taskBlockSha256: taskHash,
			sourceRevision: ledger.digest,
			workspaceRevision,
			testEvidence: {
				status: integrityPassed ? 'CURRENT_CANDIDATE_SUITE_PASSED' : !task.testFiles?.length ? 'NO_BOUNDED_UNIT_SUITE' : 'TEST_EVIDENCE_STALE_OR_UNBOUND',
				assertionsPassed: Number.isSafeInteger(passed) ? passed : null,
				assertionsTotal: Number.isSafeInteger(total) ? total : null,
				validationScore: integrityPassed ? boundedScore : null,
				receipt: validation.inputs?.vitestJson ?? null,
				receiptSha256: testReceipt.digest,
				files,
			},
			integrityChecks: checks,
			implementationStatus: task.implementationStatus ?? 'UNASSESSED',
			remainingAcceptance: task.remainingAcceptance ?? [],
			acceptanceInferred: false,
			taskCompletionAuthority: false,
			admission: 'OBSERVATION_ONLY',
		});
	}
	return {
		schema: 'atlas.wave35-task-test-evidence-overlay.v1',
		status: rows.length ? (rows.length === indexById.size && rows.every(row => row.testEvidence.status === 'CURRENT_CANDIDATE_SUITE_PASSED') ? 'OBSERVATION_EVIDENCE_VERIFIED' : 'PARTIAL_COVERAGE_OR_UNBOUND') : 'NO_TASK_OVERLAP',
		authority: 'OBSERVATION_ONLY',
		workspaceRevision,
		currentTaskFile: { path: ledgerPath, sha256: ledger.digest, byteLength: ledger.bytes.length },
		validationReportTaskFileSha256: validation.inputs?.taskFileSha256 ?? null,
		validationTaskFileRevisionMatchesCurrent: normalizeDigest(validation.inputs?.taskFileSha256) === ledger.digest,
		indexTaskCount: indexById.size,
		validationTaskCount: validation.tasks?.length ?? 0,
		joinedTaskCount: rows.length,
		rows,
		canonicalAuthority: false,
		taskCompletionAuthority: false,
		writesPerformed: false,
		taskCheckboxesChanged: false,
	};
}

async function main() {
	const inputPath = path.resolve(ROOT, process.argv[2] ?? '.tmp/review/openspec-pg18-inline-evidence-wave35-owners-20270101.ndjson');
	const validationPath = path.resolve(ROOT, process.argv[3] ?? '.tmp/review/crime-scene-task-validation-wave35-current-20270101.json');
	const outputPath = path.resolve(ROOT, process.argv[4] ?? '.tmp/review/wave35-task-test-evidence-overlay-v1-20270101.json');
	for (const candidate of [inputPath, validationPath, outputPath]) {
		const rel = path.relative(ROOT, candidate);
		if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('PATH_OUTSIDE_ROOT');
	}
	if (fs.existsSync(outputPath)) throw new Error('OUTPUT_ALREADY_EXISTS');
	const pgRecords = fs.readFileSync(inputPath, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
	const validation = JSON.parse(fs.readFileSync(validationPath, 'utf8'));
	const workspaceRevision = computeOpenSpecWorkspaceRevisionV1(ROOT);
	const body = buildWave35TaskTestEvidenceOverlayV1({ pgRecords, validation, root: ROOT, workspaceRevision });
	body.inputs = {
		pgInlineEvidencePath: path.relative(ROOT, inputPath).replaceAll('\\', '/'),
		pgInlineEvidenceSha256: sha256(fs.readFileSync(inputPath)),
		validationPath: path.relative(ROOT, validationPath).replaceAll('\\', '/'),
		validationSha256: sha256(fs.readFileSync(validationPath)),
	};
	const serialized = `${JSON.stringify(body, null, 2)}\n`;
	fs.mkdirSync(path.dirname(outputPath), { recursive: true });
	fs.writeFileSync(outputPath, serialized, { flag: 'wx' });
	const readback = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
	if (canonicalJson(readback) !== canonicalJson(body)) throw new Error('OVERLAY_READBACK_MISMATCH');
	console.log(JSON.stringify({ status: body.status, joinedTaskCount: body.joinedTaskCount, candidateSuiteRows: body.rows.filter(row => row.testEvidence.status === 'CURRENT_CANDIDATE_SUITE_PASSED').length, currentTaskFileMatchesValidationReceipt: body.validationTaskFileRevisionMatchesCurrent, output: path.relative(ROOT, outputPath).replaceAll('\\', '/'), sha256: sha256(Buffer.from(serialized)), databaseWrites: 0, taskCheckboxesChanged: false }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
	main().catch((error) => { console.error(error.stack ?? error); process.exitCode = 1; });
}
