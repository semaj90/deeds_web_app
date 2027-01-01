import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildLegalTaskEvidenceLineageV1, canonicalJson, sha256 } from './audit-legal-openspec-task-evidence-lineage-v1.mjs';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const digest = (value) => `sha256:${crypto.createHash('sha256').update(value).digest('hex')}`;

function makeCensus(root, cardCount = 1) {
  const sourcePath = 'legal/openspec/changes/demo/tasks.md';
  const absolute = path.join(root, sourcePath);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, '- [ ] DEMO-01 Keep source lineage exact\n', 'utf8');
  const bytes = fs.readFileSync(absolute);
  const lines = bytes.toString('utf8').split(/\r?\n/);
  const sourceRevision = digest(bytes);
  const taskHash = blockHash(taskBlock(lines, 0));
  const workspaceRevision = computeOpenSpecWorkspaceRevisionV1(root);
  const task = {
    archived: false,
    tasksPath: sourcePath,
    sourceLine: 1,
    taskRef: `${sourcePath}#L1`,
    taskId: 'DEMO-01',
    taskText: 'DEMO-01 Keep source lineage exact',
    taskHash,
    sourceFileRevision: sourceRevision,
    canonicalTaskRef: 'openspec-task:openspec://legal/demo/DEMO-01',
  };
  const card = {
    taskRef: task.taskRef,
    sourceRef: task.taskRef,
    taskId: task.taskId,
    sourceRevision,
    workspaceRevision,
    proofState: 'CLAIM_ONLY',
    proofUsable: false,
    evidenceIds: [],
    checksum: digest('card'),
  };
  const census = {
    schema: 'atlas.openspec-evidence-portfolio-census.v2',
    source: { workspaceRevision },
    tasks: [task],
    evidenceCards: Array.from({ length: cardCount }, () => ({ ...card })),
  };
  census.checksum = sha256(canonicalJson(census));
  return census;
}

test('joins legal task source to exactly one current evidence card without promoting proof', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-openspec-lineage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const report = buildLegalTaskEvidenceLineageV1({ census: makeCensus(root), root, scopePrefix: 'legal/openspec/changes/demo/' });
  assert.deepEqual(report.lineageStatusCounts, { EXACT_SOURCE_CARD_LINEAGE: 1 });
  assert.deepEqual(report.evidenceCardProofStateCounts, { CLAIM_ONLY: 1 });
  assert.equal(report.canonicalAuthority, false);
  assert.equal(report.taskCompletionAuthority, false);
});

test('rejects duplicate evidence cards for one scoped task', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-openspec-lineage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const report = buildLegalTaskEvidenceLineageV1({ census: makeCensus(root, 2), root, scopePrefix: 'legal/openspec/changes/demo/' });
  assert.equal(report.rows[0].lineageStatus, 'BLOCKED');
  assert.ok(report.rows[0].reasons.includes('EVIDENCE_CARD_DUPLICATE'));
});

test('rejects a stale workspace snapshot', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-openspec-lineage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const census = makeCensus(root);
  fs.appendFileSync(path.join(root, 'legal/openspec/changes/demo/tasks.md'), '\n');
  assert.throws(() => buildLegalTaskEvidenceLineageV1({ census, root, scopePrefix: 'legal/openspec/changes/demo/' }), /WORKSPACE_SNAPSHOT_STALE/);
});

test('rejects a task whose current source block hash differs from the census', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'legal-openspec-lineage-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const census = makeCensus(root);
  fs.writeFileSync(path.join(root, 'legal/openspec/changes/demo/tasks.md'), '- [ ] DEMO-01 Changed claim\n', 'utf8');
  census.source.workspaceRevision = computeOpenSpecWorkspaceRevisionV1(root);
  for (const card of census.evidenceCards) card.workspaceRevision = census.source.workspaceRevision;
  const { checksum: _oldChecksum, ...unsigned } = census;
  census.checksum = sha256(canonicalJson(unsigned));
  const report = buildLegalTaskEvidenceLineageV1({ census, root, scopePrefix: 'legal/openspec/changes/demo/' });
  assert.equal(report.rows[0].lineageStatus, 'BLOCKED');
  assert.ok(report.rows[0].reasons.includes('TASK_FILE_REVISION_MISMATCH'));
  assert.ok(report.rows[0].reasons.includes('TASK_BLOCK_HASH_MISMATCH'));
});
