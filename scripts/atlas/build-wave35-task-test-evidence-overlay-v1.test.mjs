import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildWave35TaskTestEvidenceOverlayV1 } from './build-wave35-task-test-evidence-overlay-v1.mjs';

const digest = (value) => `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;

import { resolveCatalogOccurrence } from './audit-openspec-pg18-catalog-evidence-v1.mjs';
import { bindCatalogObservationV2 } from './build-openspec-pg18-inline-evidence-index-v2.mjs';

test('PG18 reference presence survives row drift, omitted or conflicting observations fail closed', () => {
	const table = { name: 'jobs', exists: true, rowCount: '0', columns: [{ name: 'id' }] };
	const claim = { kind: 'table', name: 'jobs', claimedRows: '4' };
	const measured = { ...claim, present: true, observedRows: '0', rowCountMatches: false };
	assert.deepEqual(bindCatalogObservationV2(measured, [table]), {
		kind: 'table', table: 'jobs', present: true, claimedRows: '4', observedRows: '0', rowCountMatches: false, catalog: table
	});
	assert.throws(() => bindCatalogObservationV2(claim, [table]), /PRESENCE_MISMATCH/);
	assert.throws(() => bindCatalogObservationV2({ ...measured, observedRows: '4' }, [table]), /COUNT_MISMATCH/);
	assert.throws(() => bindCatalogObservationV2(measured, [table, table]), /BINDING_INVALID/);
	const column = { kind: 'column', name: 'id', table: 'jobs', present: true };
	assert.equal(bindCatalogObservationV2(column, [table]).present, true);
	assert.throws(() => bindCatalogObservationV2({ ...column, name: 'missing' }, [table]), /PRESENCE_MISMATCH/);
});

test('archive disambiguates exact occurrences without joining ambiguous IDs or promoting labels', () => {
	const line = '- [ ] **Stage 1B** verify';
	const prior = [{catalogAnchor:'Stage', mappingReview:{reportedLine:2}, ledger:{text:line}}];
	const match = lines => resolveCatalogOccurrence(lines, 'Stage', 2, prior);
	assert.equal(match(['', '', line]).currentTask.line, 3);
	assert.equal(match([line]).pairJoinEligible, false);
	assert.equal(match([line, line]).currentTask, null);
	assert.equal(match([line + ' new']).currentTask, null);
	assert.equal(resolveCatalogOccurrence(['- [ ] **RH-15b** abc'], 'RH-15b', 1).pairJoinEligible, true);
	assert.equal(resolveCatalogOccurrence(['- [ ] X-1 a', '- [x] X-1 b'], 'X-1', 1).currentTask, null);
});

function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wave35-overlay-'));
	t.after(() => fs.rmSync(root, { recursive:true, force:true }));
	const taskFile = 'legal/openspec/changes/crime-scene-reconstruction/tasks.md';
	const ledger = '- [~] SCENE-02 Durable scene task\n';
	const spec = 'src/task.spec.ts', owner = 'src/task.ts';
	const workspaceRevision = digest('workspace');
	const save = (file, content) => {
		fs.mkdirSync(path.dirname(path.join(root,file)), {recursive:true});
		fs.writeFileSync(path.join(root,file), content);
		return digest(content);
	};
	const files = {[taskFile]:save(taskFile,ledger), [spec]:save(spec,'test'), [owner]:save(owner,'source')};
	const before = {files, workspaceRevision, head:'abc'};
	const raw = {success:true, numPassedTests:1, numTotalTests:1, testResults:[{name:path.join(root,spec),status:'passed',
		assertionResults:[{status:'passed',fullName:'checks current task'}]}]};
	const inputs = {taskFile,taskFileSha256:files[taskFile]};
	function receipt(key,value) {
		inputs[key] = key + '.json';
		inputs[key + 'Sha256'] = save(inputs[key],JSON.stringify(value));
	}
	receipt('before',{before});
	receipt('after',{after:before,exitCode:0});
	receipt('vitestJson',raw);
	const taskRef = taskFile + '#L1', taskBlockSha256 = digest(ledger.trimEnd());
	const task = {taskId:'SCENE-02', taskRef, taskBlockSha256, assertionsPassed:1, assertionsTotal:1,
		testFiles:[{path:spec,specSha256:files[spec]}], implementationOwners:[{path:owner,sha256:files[owner]}]};
	const validation = {schema:'atlas.crime-scene-task-validation.v1',authority:'OBSERVATION_ONLY',canonicalAuthority:false,
		writesPerformed:false,taskCheckboxesChanged:false,workspaceRevision,inputs,tasks:[task]};
	const pgRecords = [{recordType:'catalog-match',changeId:'crime-scene-reconstruction',taskId:task.taskId,workspaceRevision,
		ledger:{path:taskFile,currentLine:1,currentSourceRef:taskRef,taskBlockSha256,sha256:files[taskFile]}}];
	const run = () => buildWave35TaskTestEvidenceOverlayV1({pgRecords,validation,root,workspaceRevision});
	return {run,task,raw,inputs,receipt,pgRecords,validation,save,owner,before};
}

test('raw named passing cases support a candidate score only', t => {
	const {run} = fixture(t);
	const r = run();
	assert.equal(r.rows[0].testEvidence.validationScore,1);
	assert.equal(r.rows[0].taskCompletionAuthority,false);
	assert.equal(r.rows[0].acceptanceInferred,false);
});

for (const [name,change] of Object.entries({
	'stale ledger': f => f.inputs.taskFileSha256 = digest('old'),
	'stale workspace': f => f.pgRecords[0].workspaceRevision = digest('old'),
	'wrong task at valid line': f => f.task.taskId = f.pgRecords[0].taskId = 'SCENE-01',
	'owner changed': f => f.save(f.owner,'new'),
	'empty tests': f => f.task.testFiles = [],
	'empty owners': f => f.task.implementationOwners = [],
	'forged totals': f => f.task.assertionsTotal = f.task.assertionsPassed = 999,
	'zero tests': f => f.task.assertionsTotal = f.task.assertionsPassed = 0,
	'skipped test': f => {f.raw.testResults[0].assertionResults[0].status='pending';f.receipt('vitestJson',f.raw);},
	'wrong suite': f => {f.raw.testResults[0].name += '.other';f.receipt('vitestJson',f.raw);},
	'nonzero exit': f => f.receipt('after',{after:f.before,exitCode:1}),
	'changed post-execution source': f => f.receipt('after',{after:{...f.before,head:'def'},exitCode:0}),
	'bad checksum': f => f.inputs.vitestJsonSha256 = digest('other')
})) test(name + ' suppresses score', t => {
	const f = fixture(t);
	change(f);
	assert.equal(f.run().rows[0].testEvidence.validationScore,null);
});

test('duplicate identities and traversal fail closed', t => {
	const f = fixture(t);
	f.pgRecords.push(f.pgRecords[0]);
	assert.throws(f.run,/DUPLICATE_TASK_ID/);
	f.pgRecords.pop();
	f.task.testFiles[0].path = '../other.ts';
	assert.throws(f.run,/OUTSIDE_ROOT/);
});
