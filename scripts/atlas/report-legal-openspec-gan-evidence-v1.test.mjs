import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyDatabase,
	extractEvidence,
	hookViolations,
	indexHookClaims,
	ladderFor,
	parseCheckboxTasks,
	rateTask,
	reproduceSummaryHashes,
	resolveCitedPath,
} from './report-legal-openspec-gan-evidence-v1.mjs';

const ROOT = '/repo';

test('hook index preserves failures across scopes and never attributes a nested citation to its parent', () => {
	const task = '- [x] BOX-01 Missing parent proof\n  - [x] BOX-02 Child proof docs/reports/child.json';
	const a = indexHookClaims(task, 'legal/openspec/changes/test/tasks.md', ROOT);
	const b = indexHookClaims(task, 'openspec/changes/test/tasks.md', ROOT);
	assert.equal(a.rows.length, 1);
	assert.deepEqual(a.rows[0].citationLeads, []);
	assert.notEqual(a.rows[0].canonicalTaskRef, b.rows[0].canonicalTaskRef);
	assert.equal(a.rows[0].taskCompletionAuthority, false);
});

test('continuation citations are leads and repeated claims remain unresolved', () => {
	const line = '- [x] BOX-01 Missing first-line proof\n  See docs/reports/unconfirmed.json';
	const file = 'openspec/changes/test/tasks.md';
	const [one] = indexHookClaims(line, file, ROOT).rows;
	assert.deepEqual(one.violations, ['DONE_WITHOUT_EVIDENCE_REF']);
	assert.equal(one.citationLeads[0].line, 2);
	const dup = indexHookClaims(line + '\n' + line, file, ROOT).rows;
	assert.equal(dup.length, 2);
	assert.ok(dup.every(row => row.canonicalTaskRef === null));
});
const existingSet = new Set([
	'/repo/sveltekit-frontend/src/lib/gpu/packed-feature-block-v1.spec.ts',
	'/repo/docs/reports/example-receipt.json',
]);
const fileExists = (abs) => existingSet.has(abs.replace(/\\/g, '/'));

const MD = [
	'## 1. Build',
	'- [x] CAT-01 Implement packed block',
	'  Evidence: sveltekit-frontend/src/lib/gpu/packed-feature-block-v1.spec.ts PASS',
	'  receipt sha256:' + 'a'.repeat(64),
	'- [x] CAT-02 Claimed without evidence',
	'- [ ] CAT-03 Open work, not started',
	'- [~] CAT-04 Partial slice docs/reports/example-receipt.json',
	'- [ ] CAT-05 Waiting on operator approval, blocked by DB',
	'',
	'Not a task line.',
].join('\n');

test('parseCheckboxTasks reads every box state with line numbers and task ids', () => {
	const tasks = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'legal/openspec/changes/demo/tasks.md', fileExists, root: ROOT });
	assert.equal(tasks.length, 5);
	assert.deepEqual(tasks.map((t) => t.state), ['CHECKED', 'CHECKED', 'OPEN', 'PARTIAL_MARK', 'OPEN']);
	assert.deepEqual(tasks.map((t) => t.line), [2, 5, 6, 7, 8]);
	assert.equal(tasks[0].taskId, 'CAT-01');
	assert.match(tasks[0].taskHash, /^sha256:[0-9a-f]{64}$/);
});

test('continuation lines belong to the task block and contribute evidence with absolute line numbers', () => {
	const [first] = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'x', fileExists, root: ROOT });
	const test = first.evidence.find((e) => e.kind === 'TEST_FILE');
	assert.ok(test, 'spec path found on continuation line');
	assert.equal(test.line, 3);
	assert.equal(test.exists, true);
	assert.equal(test.resolvedPath, 'sveltekit-frontend/src/lib/gpu/packed-feature-block-v1.spec.ts');
	assert.ok(first.evidence.some((e) => e.kind === 'SHA256' && e.line === 4));
	assert.ok(first.evidence.some((e) => e.kind === 'PASS_TOKEN' && e.line === 3));
});

test('resolveCitedPath tries repo, sveltekit-frontend, legal and change-local bases', () => {
	assert.deepEqual(resolveCitedPath('docs/reports/example-receipt.json', 'demo', fileExists, ROOT), {
		resolvedPath: 'docs/reports/example-receipt.json',
		exists: true,
	});
	assert.deepEqual(resolveCitedPath('missing/thing.spec.ts', 'demo', fileExists, ROOT), { resolvedPath: null, exists: false });
});

test('extractEvidence reports a missing cited file as exists=false', () => {
	const ev = extractEvidence(['- [x] T gone.spec.ts'], 9, 'demo', { fileExists, root: ROOT });
	assert.equal(ev[0].kind, 'TEST_FILE');
	assert.equal(ev[0].exists, false);
	assert.equal(ev[0].line, 9);
});

test('rateTask precedence: PROVEN needs ticked + existing artifact + PASS receipt', () => {
	const artifact = [{ kind: 'TEST_FILE', exists: true }];
	assert.equal(rateTask({ state: 'CHECKED', text: 'x', evidence: artifact, receiptPass: true }), 'PROVEN');
	assert.equal(rateTask({ state: 'CHECKED', text: 'x', evidence: artifact, receiptPass: false }), 'PARTIAL');
	assert.equal(rateTask({ state: 'OPEN', text: 'x', evidence: artifact, receiptPass: true }), 'PARTIAL');
	assert.equal(rateTask({ state: 'CHECKED', text: 'x', evidence: [], receiptPass: true }), 'MISSING');
	assert.equal(rateTask({ state: 'OPEN', text: 'blocked by DB', evidence: [], receiptPass: false }), 'BLOCKED');
	assert.equal(rateTask({ state: 'OPEN', text: 'plain', evidence: [], receiptPass: false }), 'MISSING');
	assert.equal(rateTask({ state: 'PARTIAL_MARK', text: 'plain', evidence: [], receiptPass: false }), 'PARTIAL');
});

test('applyDatabase never rates PROVEN when the database is unreachable', () => {
	const tasks = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'x', fileExists, root: ROOT });
	applyDatabase(tasks, { reachable: false, summary: [], receipts: [], screenshots: [] });
	assert.ok(tasks.every((t) => t.rating !== 'PROVEN'));
	assert.equal(tasks[0].rating, 'PARTIAL');
	assert.equal(tasks[0].pg.status, 'UNREACHABLE');
});

test('applyDatabase joins receipts and summary rows by task_hash and rates PROVEN', () => {
	const tasks = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'x', fileExists, root: ROOT });
	const hash = tasks[0].taskHash;
	applyDatabase(tasks, {
		reachable: true,
		summary: [[hash, 'rev1', 'EXTRACTIVE', 'x#L2', 'demo']],
		receipts: [[hash, 'sha256:' + 'b'.repeat(64), 'PASS', '2026-12-30', null, 'x#L2']],
		screenshots: [],
	});
	assert.equal(tasks[0].rating, 'PROVEN');
	assert.deepEqual(tasks[0].pg.summaryRows[0].pk, [hash, 'rev1', 'EXTRACTIVE']);
	assert.equal(tasks[0].ladder.DONE, true);
	assert.equal(tasks[0].ladder.WIRED, true);
});

test('ladderFor: DONE requires a ticked box and PROVEN; PROVEN alone is not DONE', () => {
	const base = { evidence: [{ kind: 'TEST_FILE', exists: true }], pg: { summaryRows: [] } };
	assert.deepEqual(ladderFor({ ...base, state: 'OPEN', rating: 'PROVEN' }), { CREATED: true, WIRED: false, PROVEN: true, DONE: false });
	assert.equal(ladderFor({ ...base, state: 'CHECKED', rating: 'PROVEN' }).DONE, true);
});

test('hookViolations reproduces the hook regexes on [x] lines only', () => {
	const tasks = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'x', fileExists, root: ROOT });
	const v = hookViolations(tasks);
	const unref = v.find((x) => x.code === 'DONE_WITHOUT_EVIDENCE_REF');
	// The hook checks only the task's first line, so CAT-01 (evidence on continuation lines) also counts.
	assert.equal(unref.count, 2);
	assert.deepEqual(unref.samples, ['legal/openspec/changes/demo/tasks.md:2', 'legal/openspec/changes/demo/tasks.md:5'].map((x) => x.replace('legal/openspec/changes/demo/tasks.md', 'x')));
	assert.equal(v.find((x) => x.code === 'FORBIDDEN_EVIDENCE_COERCION'), undefined);
	const coerced = parseCheckboxTasks('- [x] Y halfvec::vector cast\n', { changeId: 'c', relPath: 'p', fileExists, root: ROOT });
	assert.equal(hookViolations(coerced).find((x) => x.code === 'FORBIDDEN_EVIDENCE_COERCION').count, 1);
});

test('reproduceSummaryHashes separates exact, mismatched and missing-line rows', () => {
	const tasks = parseCheckboxTasks(MD, { changeId: 'demo', relPath: 'legal/openspec/changes/demo/tasks.md', fileExists, root: ROOT });
	const good = tasks[0];
	const r = reproduceSummaryHashes(tasks, [
		[good.taskHash, 'legal/openspec/changes/demo/tasks.md#L2'],
		['sha256:' + '0'.repeat(64), 'legal/openspec/changes/demo/tasks.md#L5'],
		['sha256:' + '1'.repeat(64), 'legal/openspec/changes/demo/tasks.md#L999'],
	]);
	assert.deepEqual(r.counts, { total: 3, EXACT: 1, HASH_MISMATCH: 1, NO_TASK_AT_LINE: 1 });
});
