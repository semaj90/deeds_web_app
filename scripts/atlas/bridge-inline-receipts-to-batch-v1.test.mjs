import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertNoForbiddenRuntimeState,
  buildBatchBridgePacket,
  deriveChangeAndDeclaredId,
} from './bridge-inline-receipts-to-batch-v1.mjs';
import { record } from './evidence-receipt-v1.mjs';

const sha = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;

test('deriveChangeAndDeclaredId parses tasks.md ref and receipt basename', () => {
  assert.deepEqual(
    deriveChangeAndDeclaredId(
      'openspec/changes/parent-atlas-ml-graph-retrieval-convergence/tasks.md#L161',
      'docs/reports/task-validation/batch-1/TILE-04.json',
    ),
    { change_id: 'parent-atlas-ml-graph-retrieval-convergence', declared_id: 'TILE-04' },
  );
  assert.deepEqual(deriveChangeAndDeclaredId('other.md#L1', 'no-ext'), { change_id: null, declared_id: null });
});

test('assertNoForbiddenRuntimeState rejects hidden reasoning and tensors', () => {
  assert.throws(() => assertNoForbiddenRuntimeState({ a: { reasoning_content: 'secret' } }), /FORBIDDEN_RUNTIME_STATE_FIELD/);
  assert.throws(() => assertNoForbiddenRuntimeState({ hiddenThoughts: 'x' }), /FORBIDDEN_RUNTIME_STATE_FIELD/);
  assert.doesNotThrow(() => assertNoForbiddenRuntimeState({ summary: 'ok', count: 1 }));
});

test('buildBatchBridgePacket admits valid PROVEN receipts, rejects drifted ones, and isolates inline JSONL', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bridge-'));
  try {
    const srcRel = 'src/foo.ts';
    const srcAbs = path.join(root, srcRel);
    fs.mkdirSync(path.dirname(srcAbs), { recursive: true });
    fs.writeFileSync(srcAbs, 'export const x = 1;\nexport const y = 2;\n');
    const srcSha = sha(fs.readFileSync(srcAbs));

    const provenRel = 'docs/reports/task-validation/batch-1/DEMO-01.json';
    const provenAbs = path.join(root, provenRel);
    fs.mkdirSync(path.dirname(provenAbs), { recursive: true });
    fs.writeFileSync(provenAbs, JSON.stringify({
      taskHash: 'sha256:' + 'a'.repeat(64),
      sourceRef: 'openspec/changes/demo-change/tasks.md#L10',
      validatedAt: '2026-12-29T00:00:00.000Z',
      validator: 'unit-test',
      qualification: 'PROVEN',
      implementation: [{ path: srcRel, sha256: srcSha }],
      commands: [{ name: 'vitest', exitCode: 0 }],
    }));

    const driftedRel = 'docs/reports/task-validation/batch-1/DEMO-02.json';
    fs.writeFileSync(path.join(root, driftedRel), JSON.stringify({
      taskHash: 'sha256:' + 'b'.repeat(64),
      sourceRef: 'openspec/changes/demo-change/tasks.md#L11',
      qualification: 'PROVEN',
      implementation: [{ path: srcRel, sha256: 'sha256:' + '0'.repeat(64) }],
    }));

    record(root, {
      taskId: 'DEMO-01',
      claimId: 'C1',
      claim: 'Has exported constant x',
      needs: ['code'],
      citations: [{ need: 'code', path: srcRel, startLine: 1, endLine: 2 }],
    });
    const inlineRel = '.tmp/atlas/evidence-receipts/DEMO-01.jsonl';

    const tourRel = 'docs/reports/patch-tournament-real-error-run-v1.json';
    fs.writeFileSync(path.join(root, tourRel), JSON.stringify({
      runId: 'real-run-1',
      target: srcRel,
      modelId: 'ornith-1.5-9b',
      originalHashBefore: srcSha,
      originalUnchanged: true,
      candidates: [{ candidateId: 'c1' }],
      ranking: [{ candidateId: 'c1' }],
    }));

    const packet = buildBatchBridgePacket({
      root,
      taskValidationReceipts: [provenRel, driftedRel],
      inlineJsonlPaths: [inlineRel],
      tournamentReportPath: tourRel,
      traceId: '00000000-0000-0000-0000-000000000001',
    });

    assert.equal(packet.writesPerformed, false);
    assert.equal(packet.canonicalAuthority, false);
    assert.equal(packet.matrix.length, 1);
    assert.equal(packet.matrix[0].rowProposal.change_id, 'demo-change');
    assert.equal(packet.matrix[0].rowProposal.declared_id, 'DEMO-01');
    assert.equal(packet.matrix[0].rowProposal.canonical_authority, false);
    assert.equal(packet.rejectedReceipts.length, 1);
    assert.match(packet.rejectedReceipts[0].reason, /IMPLEMENTATION_CHANGED_SINCE_VALIDATION/);
    assert.equal(packet.inlineEvidenceOnly.length, 1);
    assert.equal(packet.inlineEvidenceOnly[0].marker, '[x]');
    assert.equal(packet.inlineEvidenceOnly[0].qualification, 'EVIDENCE_ONLY_NOT_PROVEN');
    assert.equal(packet.inlineEvidenceOnly[0].admittedToRowProposal, false);
    assert.equal(packet.executionRunProposals.length, 1);
    assert.equal(packet.proposedToolCallProposals.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildBatchBridgePacket reads nested target/ornith fields and refuses blocked winners', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bridge-nested-'));
  try {
    const tourRel = 'docs/reports/patch-tournament-real-error-run-v1.json';
    fs.mkdirSync(path.join(root, 'docs/reports'), { recursive: true });
    fs.writeFileSync(path.join(root, tourRel), JSON.stringify({
      target: {
        file: 'sveltekit-frontend/src/lib/utils/file-uploader.ts',
        originalFileSha256Before: 'abc123',
        originalUntouched: true,
      },
      ornith: { model: 'ornith-1.5-9b' },
      candidates: [{ candidateId: 'c1', runId: 'r1' }],
      ranking: [{ candidateId: 'c1', reviewStatus: 'blocked', score: 72 }],
      outcomeReceipts: [{ candidateId: 'c1', outcome: 'CHECK_FAILED' }],
    }));

    const packet = buildBatchBridgePacket({
      root,
      tournamentReportPath: tourRel,
      traceId: '00000000-0000-0000-0000-000000000002',
    });

    assert.equal(packet.executionRunProposals[0].agent, 'ornith-1.5-9b');
    assert.equal(packet.executionRunProposals[0].input.targetPath, 'sveltekit-frontend/src/lib/utils/file-uploader.ts');
    assert.equal(packet.executionRunProposals[0].input.baselineHashBefore, 'abc123');
    assert.equal(packet.executionRunProposals[0].output.originalFileUnchanged, true);
    assert.equal(packet.executionRunProposals[0].output.winnerCandidateId, null);
    assert.equal(packet.executionRunProposals[0].status, 'COMPLETED_NO_WINNER');
    assert.equal(packet.proposedToolCallProposals[0].confidence_score, 0.0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
