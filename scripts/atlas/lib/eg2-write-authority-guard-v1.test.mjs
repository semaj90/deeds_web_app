import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEg2BlockedApplyReceiptV1, EG2_BINDING_DERIVED_PROVENANCE_V1, EG2_WRITE_OPERATION_SCOPE_V1, evaluateEg2WriteAuthorityV1, loadActiveActorWorkspaceGrantV1, verifyEg2BindingDerivedChunkProvenanceV1, INCIDENT_WORKSPACE_REVISION } from './eg2-write-authority-guard-v1.mjs';
import { createHash } from 'node:crypto';

const WS = 'sha256:09e1d40886a982f66a17ec1e068774559d12f012dde412228d909dca49247590';
const NOW = '2026-11-29T12:00:00Z';
const trusted = { status: 'TRUSTED', workspaceRevision: WS, source: 'OPERATOR_PIN' };
const untrusted = { status: 'UNAVAILABLE', workspaceRevision: null, reason: 'NO_OPERATOR_PIN' };
const grant = { status: 'GRANTED', actorId: 'actor-1', taskId: 'task-1', scope: EG2_WRITE_OPERATION_SCOPE_V1, taskIdentityVerified: true, actorIdentityVerified: true, issuerAuthorityVerified: true, permittedSourceRefs: ['src/a.ts'], expiresAt: '2026-12-01T00:00:00Z' };
const row = { relativePath: 'src/a.ts', workspaceRevision: WS, sourceRevision: 'sha256:' + 'a'.repeat(64), bindingSourceRevision: 'sha256:' + 'a'.repeat(64), diskSourceRevision: 'sha256:' + 'a'.repeat(64), bindingWorkspaceRevision: WS, bindingPresent: true, contentHash: 'chunk-hash', inputSha256: 'i'.repeat(64) };
const derivedProof = {
  verified: true,
  schema: EG2_BINDING_DERIVED_PROVENANCE_V1,
  policy: 'EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CHUNK_BYTES_V1',
  sourceRef: row.relativePath,
  sourceRevision: row.bindingSourceRevision,
  workspaceRevision: WS,
  bindingChecksum: 'b'.repeat(64),
  storedChunkHash: row.contentHash,
  inputSha256: row.inputSha256,
  canonicalAuthority: false,
  evidenceAdmitted: false,
};
row.bindingDerivedProof = derivedProof;

test('refuses a row whose source revision differs from the admitted binding', () => {
  for (const bindingSourceRevision of ['sha256:' + 'b'.repeat(64), null, undefined]) {
    const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, bindingSourceRevision } });
    assert.equal(r.allowed, false);
    assert.ok(r.reasons.includes('SOURCE_REVISION_BINDING_MISMATCH'));
  }
});
const base = { workspaceAuthority: trusted, grant, row, requiredScope: EG2_WRITE_OPERATION_SCOPE_V1, now: NOW, actorId: 'actor-1', taskId: 'task-1' };

test('blocked apply receipt declares no DB, embedding, or worker side effects', () => {
  const receipt = createEg2BlockedApplyReceiptV1({
    createdAt: NOW,
    manifestSha256: 'a'.repeat(64),
    representationId: 'semantic_768_eg2_trt_rtx_v1',
  });
  assert.equal(receipt.status, 'BLOCKED_UNQUALIFIED_SOURCE_REVISION');
  assert.equal(receipt.decision, 'REFUSE_BEFORE_DATABASE_OR_WORKER_ACCESS');
  assert.equal(receipt.writesPerformed, false);
  assert.equal(receipt.embeddingsPerformed, false);
  assert.equal(receipt.databaseConnected, false);
  assert.equal(receipt.workerStarted, false);
  assert.ok(receipt.blockers.includes('SOURCE_REVISION_WRITES_DEFERRED_UNTIL_PHASE_20'));
  assert.equal(receipt.authority, false);
  assert.deepEqual(receipt.sideEffects, {
    databaseWrites: 0,
    embeddingRequests: 0,
    workerStarts: 0,
    checkpointAdvances: 0,
    projectionWrites: 0,
  });
});

test('allows only when every authority input agrees', () => {
  const r = evaluateEg2WriteAuthorityV1(base);
  assert.equal(r.allowed, true);
  assert.deepEqual(r.reasons, []);
});

test('refuses when workspace authority is not trusted', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, workspaceAuthority: untrusted });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('WORKSPACE_AUTHORITY_UNTRUSTED:NO_OPERATOR_PIN'));
});

test('refuses when grant is missing', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: null });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_MISSING'));
});

test('refuses a revoked grant', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, status: 'REVOKED' } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_NOT_ACTIVE:REVOKED'));
});

test('refuses an expired grant', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, expiresAt: '2026-11-01T00:00:00Z' } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_EXPIRED'));
});

test('refuses a grant with no expiry', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, expiresAt: null } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_EXPIRY_MISSING'));
});

test('refuses a grant for a different actor or task', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, actorId: 'actor-2', taskId: 'task-9' });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_ACTOR_MISMATCH'));
  assert.ok(r.reasons.includes('GRANT_TASK_MISMATCH'));
});

test('refuses a grant with the wrong scope', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, scope: 'READ_ONLY' } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_SCOPE_MISMATCH'));
});

test('refuses an actor absent from the active application-user registry', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, actorIdentityVerified: false } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_ACTOR_NOT_VERIFIED_APPLICATION_USER'));
});

test('refuses a grant bound to a task missing from the task registry', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, taskIdentityVerified: false } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_TASK_NOT_VERIFIED'));
});

test('refuses a grant whose issuer is not an active application administrator', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, issuerAuthorityVerified: false } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_ISSUER_NOT_VERIFIED_APPLICATION_ADMIN'));
});

test('refuses a row without a source binding', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, bindingPresent: false } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('SOURCE_BINDING_MISSING'));
});

test('allows missing historical labels only when the separate binding-derived proof is valid', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: null, sourceRevision: null } });
  assert.equal(r.allowed, true);
  const withoutProof = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: null, sourceRevision: null, bindingDerivedProof: null } });
  assert.equal(withoutProof.allowed, false);
  assert.ok(withoutProof.reasons.includes('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED'));
});

test('refuses incident-revision rows even when authority is otherwise trusted', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: INCIDENT_WORKSPACE_REVISION } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('INCIDENT_REVISION_EXCLUDED'));
});

test('allows a different chunk workspace label when binding and disk bytes prove the source', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: 'sha256:' + 'e'.repeat(64) } });
  assert.deepEqual(r.reasons, []);
  assert.equal(r.allowed, true);
});

test('binding-derived byte proof checks exact source, unique chunk bytes, stored hash, input digest, and incident exclusion', () => {
  const sourceBytes = Buffer.from('export const x = 1;\n', 'utf8');
  const content = 'export const x = 1;';
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const contentDigest = createHash('sha256').update(content, 'utf8').digest('hex');
  const inputDigest = 'a'.repeat(64);
  const producerRevision = 'atlas-source-binding-v1';
  const bindingChecksum = createHash('sha256').update(`deeds-web-app:${WS}:src/x.ts:${sourceDigest}:${sourceDigest.slice(7)}:${sourceBytes.length}:${producerRevision}`, 'utf8').digest('hex');
  const proofRow = {
    relativePath: 'src/x.ts', sourceRef: 'src/x.ts', bindingSourceRef: 'src/x.ts', bindingPresent: true,
    bindingRepoId: 'deeds-web-app', bindingProducerRevision: producerRevision, bindingChecksum,
    bindingWorkspaceRevision: WS, bindingSourceRevision: sourceDigest, bindingContentDigest: sourceDigest,
    bindingByteLength: sourceBytes.length, sourceRevision: null, workspaceRevision: 'sha256:' + 'e'.repeat(64),
    fileContentHash: sourceDigest, content, contentHash: contentDigest, contentHashScope: 'chunk',
    contentHashAlgorithm: 'sha256', contentHashLength: 64, contentHashVersion: 1, lineStart: 1, lineEnd: 1,
  };
  const args = { row: proofRow, sourceBytes, trustedWorkspaceRevision: WS, manifestSha256: `sha256:${'b'.repeat(64)}`, expectedInputSha256: inputDigest, actualInputSha256: inputDigest };
  const good = verifyEg2BindingDerivedChunkProvenanceV1(args);
  assert.equal(good.verified, true, JSON.stringify(good));
  assert.equal(good.startByte, 0);
  assert.equal(good.endByte, Buffer.byteLength(content));
  assert.equal(good.canonicalAuthority, false);

  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, sourceRef: 'src/other.ts' } }).reasons.includes('SOURCE_REF_BINDING_MISMATCH'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, contentHash: 'f'.repeat(64) } }).reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, lineStart: 2 } }).reasons.includes('CHUNK_LINE_RANGE_MISMATCH'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, actualInputSha256: 'c'.repeat(64) }).reasons.includes('EMBEDDING_INPUT_DIGEST_MISMATCH'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, workspaceRevision: INCIDENT_WORKSPACE_REVISION } }).reasons.includes('INCIDENT_REVISION_EXCLUDED'));

  const ambiguousSource = Buffer.from(`${content}\n${content}\n`, 'utf8');
  const ambiguousRevision = `sha256:${createHash('sha256').update(ambiguousSource).digest('hex')}`;
  const ambiguous = verifyEg2BindingDerivedChunkProvenanceV1({
    ...args,
    sourceBytes: ambiguousSource,
    row: { ...proofRow, bindingSourceRevision: ambiguousRevision, bindingContentDigest: ambiguousRevision, bindingByteLength: ambiguousSource.length, fileContentHash: ambiguousRevision },
  });
  assert.ok(ambiguous.reasons.includes('CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE'));
});

test('refuses a binding from a workspace revision other than the trusted one', () => {
  for (const bindingWorkspaceRevision of ['sha256:' + 'e'.repeat(64), null, undefined]) {
    const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, bindingWorkspaceRevision } });
    assert.ok(r.reasons.includes('BINDING_WORKSPACE_REVISION_MISMATCH'));
  }
});

test('refuses a file on disk that no longer matches the binding', () => {
  for (const diskSourceRevision of ['sha256:' + 'f'.repeat(64), null, undefined]) {
    const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, diskSourceRevision } });
    assert.ok(r.reasons.includes('DISK_SOURCE_REVISION_MISMATCH'));
  }
});

test('refuses when no row is supplied', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: null });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('ROW_MISSING'));
});

test('refuses when row relativePath is outside grant permittedSourceRefs', () => {
  const r = evaluateEg2WriteAuthorityV1({
    ...base,
    grant: { ...grant, permittedSourceRefs: ['src/allowed.ts'] },
    row: { ...row, relativePath: 'src/other.ts' },
  });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('GRANT_SOURCE_REF_NOT_PERMITTED'));
});

test('allows only exact permittedSourceRefs members; a wildcard or missing list permits nothing', () => {
  const exact = evaluateEg2WriteAuthorityV1({
    ...base,
    grant: { ...grant, permittedSourceRefs: ['src/allowed.ts'] },
    row: { ...row, relativePath: 'src/allowed.ts', bindingDerivedProof: { ...derivedProof, sourceRef: 'src/allowed.ts' } },
  });
  assert.equal(exact.allowed, true);
  for (const permittedSourceRefs of [['*'], [], undefined]) {
    const r = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, permittedSourceRefs }, row: { ...row, relativePath: 'src/any.ts' } });
    assert.ok(r.reasons.includes('GRANT_SOURCE_REF_NOT_PERMITTED'));
  }
});

test('loadActiveActorWorkspaceGrantV1 maps PG18 grant row and returns null when absent', async () => {
  const empty = await loadActiveActorWorkspaceGrantV1(
    { query: async () => ({ rows: [] }) },
    { actorId: 'actor-1', workspaceRevision: WS, taskId: 'task-1', operationScope: EG2_WRITE_OPERATION_SCOPE_V1 },
  );
  assert.equal(empty, null);

  const loaded = await loadActiveActorWorkspaceGrantV1(
    {
      query: async () => ({
        rows: [{
          actor_id: 'actor-1',
          actor_type: 'operator',
          workspace_id: '625743d2-092b-4fa8-abe0-9dc094920c80',
          workspace_revision: WS,
          repository_id: 'deeds-web-app',
          permitted_source_refs: ['src/allowed.ts'],
          task_id: 'task-1',
          operation_scope: EG2_WRITE_OPERATION_SCOPE_V1,
          task_identity_verified: true,
          actor_identity_verified: true,
          issuer_authority_verified: true,
          grant_revision: 'sha256:' + 'b'.repeat(64),
          status: 'GRANTED',
          issued_at: new Date('2026-11-28T00:00:00Z'),
          expires_at: new Date('2026-12-01T00:00:00Z'),
          revoked_at: null,
        }],
      }),
    },
    { actorId: 'actor-1', workspaceRevision: WS, taskId: 'task-1', operationScope: EG2_WRITE_OPERATION_SCOPE_V1 },
  );
  assert.equal(loaded?.status, 'GRANTED');
  assert.deepEqual(loaded?.permittedSourceRefs, ['src/allowed.ts']);
  assert.equal(loaded?.taskId, 'task-1');
  assert.equal(loaded?.scope, EG2_WRITE_OPERATION_SCOPE_V1);
  assert.equal(loaded?.taskIdentityVerified, true);
  assert.equal(loaded?.actorIdentityVerified, true);
  assert.equal(loaded?.issuerAuthorityVerified, true);
  const unscoped = await loadActiveActorWorkspaceGrantV1(
    { query: async () => { throw new Error('UNSCOPED_GRANT_MUST_NOT_QUERY'); } },
    { actorId: 'actor-1', workspaceRevision: WS },
  );
  assert.equal(unscoped, null);
});
