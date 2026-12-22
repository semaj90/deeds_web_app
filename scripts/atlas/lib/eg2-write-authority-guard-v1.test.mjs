import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEg2BlockedApplyReceiptV1, EG2_BINDING_DERIVED_PROVENANCE_V1, EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1, EG2_WRITE_OPERATION_SCOPE_V1, evaluateEg2WriteAuthorityV1, loadActiveActorWorkspaceGrantV1, verifyEg2BindingDerivedChunkProvenanceV1, INCIDENT_WORKSPACE_REVISION } from './eg2-write-authority-guard-v1.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { qualifyChunkSourceSpanV1 } from './chunk-source-span-v1.mjs';
import { eg2BindingSourceRefSqlV1, resolveEg2BoundSourceRefV1 } from './eg2-write-authority-guard-v1.mjs';
import { EG2_CRLF_SPAN_PROVENANCE_POLICY_V1, EG2_STORED_SPAN_PROVENANCE_POLICY_V1, readContainedSourceBytesV1 } from './eg2-write-authority-guard-v1.mjs';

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
  historicalWorkspaceLabel: WS,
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

test('a stale chunk source_revision label alone does not refuse the write', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, sourceRevision: 'sha256:' + 'b'.repeat(64) } });
  assert.deepEqual(r.reasons, []);
  assert.equal(r.allowed, true);
});

test('refuses when the admitted binding revision differs from disk or is missing', () => {
  for (const bindingSourceRevision of ['sha256:' + 'b'.repeat(64), null, undefined]) {
    const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, bindingSourceRevision } });
    assert.equal(r.allowed, false);
    assert.ok(r.reasons.includes('DISK_SOURCE_REVISION_MISMATCH'));
    assert.ok(r.reasons.includes('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED'));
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
  const missingLabelRow = { ...row, workspaceRevision: null, sourceRevision: null,
    bindingDerivedProof: { ...derivedProof, historicalWorkspaceLabel: null } };
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: missingLabelRow });
  assert.equal(r.allowed, true);
  const withoutProof = evaluateEg2WriteAuthorityV1({ ...base, row: { ...missingLabelRow, bindingDerivedProof: null } });
  assert.equal(withoutProof.allowed, false);
  assert.ok(withoutProof.reasons.includes('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED'));
});

test('refuses incident-revision rows even when authority is otherwise trusted', () => {
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: INCIDENT_WORKSPACE_REVISION } });
  assert.equal(r.allowed, false);
  assert.ok(r.reasons.includes('INCIDENT_REVISION_EXCLUDED'));
});

test('allows a different chunk workspace label when binding and disk bytes prove the source', () => {
  const otherRevision = 'sha256:' + 'e'.repeat(64);
  const r = evaluateEg2WriteAuthorityV1({ ...base, row: { ...row, workspaceRevision: otherRevision,
    bindingDerivedProof: { ...derivedProof, historicalWorkspaceLabel: otherRevision } } });
  assert.deepEqual(r.reasons, []);
  assert.equal(r.allowed, true);
});

test('binding-derived byte proof checks exact source, unique chunk bytes, stored hash, and input digest', () => {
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

  const staleLabel = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, sourceRevision: `sha256:${'9'.repeat(64)}` } });
  assert.equal(staleLabel.verified, true, JSON.stringify(staleLabel));
  assert.equal(staleLabel.sourceRevision, sourceDigest);
  const changedBytes = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, sourceBytes: Buffer.from('export const x = 2;\n', 'utf8') });
  assert.ok(changedBytes.reasons.includes('SOURCE_FILE_DIGEST_MISMATCH'));

  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, sourceRef: 'src/other.ts' } }).reasons.includes('SOURCE_REF_BINDING_MISMATCH'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, contentHash: 'f'.repeat(64) } }).reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, lineStart: 2 } }).reasons.includes('CHUNK_LINE_RANGE_MISMATCH'));
  assert.ok(verifyEg2BindingDerivedChunkProvenanceV1({ ...args, actualInputSha256: 'c'.repeat(64) }).reasons.includes('EMBEDDING_INPUT_DIGEST_MISMATCH'));
  const incidentProof = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, workspaceRevision: INCIDENT_WORKSPACE_REVISION } });
  assert.equal(incidentProof.verified, true, JSON.stringify(incidentProof));
  assert.equal(incidentProof.policy, EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1);
  assert.equal(incidentProof.historicalWorkspaceLabel, INCIDENT_WORKSPACE_REVISION);

  const incidentRow = {
    relativePath: 'src/x.ts', workspaceRevision: INCIDENT_WORKSPACE_REVISION, sourceRevision: null,
    bindingSourceRevision: sourceDigest, diskSourceRevision: sourceDigest, bindingWorkspaceRevision: WS,
    bindingPresent: true, contentHash: contentDigest, inputSha256: inputDigest, bindingDerivedProof: incidentProof,
  };
  const incidentGrant = { ...grant, permittedSourceRefs: ['src/x.ts'] };
  const refusedDespiteExactLineage = evaluateEg2WriteAuthorityV1({ ...base, grant: incidentGrant, row: incidentRow });
  assert.equal(refusedDespiteExactLineage.allowed, false, JSON.stringify(refusedDespiteExactLineage));
  assert.ok(refusedDespiteExactLineage.reasons.includes('INCIDENT_REVISION_EXCLUDED'));

  const labelMismatch = evaluateEg2WriteAuthorityV1({ ...base, grant: incidentGrant, row: {
    ...incidentRow, bindingDerivedProof: { ...incidentProof, historicalWorkspaceLabel: WS },
  } });
  assert.ok(labelMismatch.reasons.includes('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED'));

  const noVerifiedProof = evaluateEg2WriteAuthorityV1({ ...base, grant: incidentGrant, row: { ...incidentRow, bindingDerivedProof: derivedProof } });
  assert.ok(noVerifiedProof.reasons.includes('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED'));

  const ambiguousSource = Buffer.from(`${content}\n${content}\n`, 'utf8');
  const ambiguousRevision = `sha256:${createHash('sha256').update(ambiguousSource).digest('hex')}`;
  const ambiguous = verifyEg2BindingDerivedChunkProvenanceV1({
    ...args,
    sourceBytes: ambiguousSource,
    row: { ...proofRow, bindingSourceRevision: ambiguousRevision, bindingContentDigest: ambiguousRevision, bindingByteLength: ambiguousSource.length, fileContentHash: ambiguousRevision },
  });
  assert.ok(ambiguous.reasons.includes('CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE'));
});

test('accepts legacy metadata-free chunks only when a recognized exact SHA-256 recipe matches', () => {
  const sourceBytes = Buffer.from('const legacy = true;\n', 'utf8');
  const content = 'const legacy = true;';
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const inputDigest = 'c'.repeat(64);
  const producerRevision = 'atlas-source-binding-v1';
  const bindingChecksum = createHash('sha256').update(
    `deeds-web-app:${WS}:src/legacy.ts:${sourceDigest}:${sourceDigest.slice(7)}:${sourceBytes.length}:${producerRevision}`,
    'utf8',
  ).digest('hex');
  const proofRow = {
    relativePath: 'src/legacy.ts', sourceRef: 'src/legacy.ts', bindingSourceRef: 'src/legacy.ts', bindingPresent: true,
    bindingRepoId: 'deeds-web-app', bindingProducerRevision: producerRevision, bindingChecksum,
    bindingWorkspaceRevision: WS, bindingSourceRevision: sourceDigest, bindingContentDigest: sourceDigest,
    bindingByteLength: sourceBytes.length, sourceRevision: null, workspaceRevision: null,
    fileContentHash: sourceDigest, content, contentHash: createHash('sha256').update(content, 'utf8').digest('hex'),
    contentHashScope: null, contentHashAlgorithm: null, contentHashLength: null, contentHashVersion: null,
    chunkId: 'fullrepo:src/legacy.ts:42', lineStart: 1, lineEnd: 1,
  };
  const args = {
    row: proofRow, sourceBytes, trustedWorkspaceRevision: WS, manifestSha256: `sha256:${'d'.repeat(64)}`,
    expectedInputSha256: inputDigest, actualInputSha256: inputDigest,
  };
  const rawHashProof = verifyEg2BindingDerivedChunkProvenanceV1(args);
  assert.equal(rawHashProof.verified, true, JSON.stringify(rawHashProof));
  assert.equal(rawHashProof.hashMatchedBy, 'UTF8_CHUNK_BYTES_SHA256_V1');

  const indexedHash = createHash('sha256').update(`src/legacy.ts:42:${content}`, 'utf8').digest('hex');
  const indexedHashProof = verifyEg2BindingDerivedChunkProvenanceV1({
    ...args,
    row: { ...proofRow, contentHash: indexedHash },
  });
  assert.equal(indexedHashProof.verified, true, JSON.stringify(indexedHashProof));
  assert.equal(indexedHashProof.hashMatchedBy, 'FULLREPO_PATH_ORDINAL_CONTENT_SHA256_V1');

  const partialMetadata = verifyEg2BindingDerivedChunkProvenanceV1({
    ...args,
    row: { ...proofRow, contentHashScope: 'chunk' },
  });
  assert.ok(partialMetadata.reasons.includes('CHUNK_HASH_CONTRACT_UNPINNED'));
  const unknownHash = verifyEg2BindingDerivedChunkProvenanceV1({
    ...args,
    row: { ...proofRow, contentHash: 'f'.repeat(64) },
  });
  assert.ok(unknownHash.reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'));
  assert.ok(unknownHash.reasons.includes('CHUNK_HASH_CONTRACT_UNPINNED'));
});

function cardFixture() {
  const content = 'export const card = 1;';
  const sourceBytes = Buffer.from(`${content}\n`, 'utf8');
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const ref = 'sveltekit-frontend/src/c.ts';
  const producerRevision = 'atlas-source-binding-v1';
  const digest = createHash('sha256').update(content, 'utf8').digest('hex');
  const proofRow = {
    relativePath: ref, sourceRef: ref, bindingSourceRef: ref, bindingPresent: true,
    bindingRepoId: 'deeds-web-app', bindingProducerRevision: producerRevision,
    bindingChecksum: createHash('sha256').update(`deeds-web-app:${WS}:${ref}:${sourceDigest}:${sourceDigest.slice(7)}:${sourceBytes.length}:${producerRevision}`, 'utf8').digest('hex'),
    bindingWorkspaceRevision: WS, bindingSourceRevision: sourceDigest, bindingContentDigest: sourceDigest,
    bindingByteLength: sourceBytes.length, sourceRevision: null, workspaceRevision: null,
    fileContentHash: sourceDigest, content, contentHash: digest.slice(0, 16),
    contentHashScope: null, contentHashAlgorithm: null, contentHashLength: null, contentHashVersion: null,
    chunkId: 'card:src/c.ts:0', lineStart: 1, lineEnd: 1,
  };
  const args = { row: proofRow, sourceBytes, trustedWorkspaceRevision: WS, manifestSha256: `sha256:${'b'.repeat(64)}`, expectedInputSha256: 'a'.repeat(64), actualInputSha256: 'a'.repeat(64) };
  return { args, proofRow, digest, verify: (patch) => verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, ...patch } }) };
}

test('a card: chunk is accepted on the 16-character prefix of its content sha256', () => {
  const { verify } = cardFixture();
  const proof = verify({});
  assert.equal(proof.verified, true, JSON.stringify(proof));
  assert.equal(proof.hashMatchedBy, 'CARD_UTF8_CHUNK_BYTES_SHA256_PREFIX16_V1');
});

test('a wrong prefix, another prefix length or a non-lowercase prefix is refused', () => {
  const { verify, digest } = cardFixture();
  const wrong = (digest[0] === '0' ? '1' : '0') + digest.slice(1, 16);
  for (const contentHash of [wrong, digest.slice(0, 15), digest.slice(0, 17), digest.slice(0, 16).toUpperCase() + 'X', '', null]) {
    assert.deepEqual(verify({ contentHash }).reasons, ['CHUNK_HASH_CONTRACT_UNPINNED', 'CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'], String(contentHash));
  }
});

test('the prefix recipe is refused for a non-card: row and for any row with hash metadata', () => {
  const { verify } = cardFixture();
  for (const chunkId of ['fullrepo:sveltekit-frontend/src/c.ts:0', 'other:src/c.ts:0', 'xcard:src/c.ts', null]) {
    assert.ok(verify({ chunkId }).reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'), String(chunkId));
  }
  for (const patch of [{ contentHashScope: 'chunk' }, { contentHashLength: 16 },
    { contentHashScope: 'chunk', contentHashAlgorithm: 'sha256', contentHashLength: 64, contentHashVersion: 1 }]) {
    assert.ok(verify(patch).reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'), JSON.stringify(patch));
  }
});

test('a missing stored hash never matches a recipe, whatever the chunk id', () => {
  const { verify } = cardFixture();
  for (const chunkId of ['card:src/c.ts:0', 'other:src/c.ts:0', null]) {
    for (const contentHash of [null, undefined]) {
      assert.ok(verify({ chunkId, contentHash }).reasons?.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'), `${chunkId} ${contentHash}`);
    }
  }
});

test('the prefix recipe does not relax the file digest check', () => {
  const { args } = cardFixture();
  const r = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, sourceBytes: Buffer.from('export const card = 1;!', 'utf8') });
  assert.ok(r.reasons.includes('SOURCE_FILE_DIGEST_MISMATCH'));
});

test('a card: src/ row resolves to sveltekit-frontend/ only when that is the binding the join returned', () => {
  const card = { chunkId: 'card:src/c.ts:0', relativePath: 'src/c.ts' };
  const mapped = 'sveltekit-frontend/src/c.ts';
  assert.equal(resolveEg2BoundSourceRefV1({ ...card, bindingSourceRef: mapped }), mapped);
  for (const bindingSourceRef of [null, undefined, 'src/c.ts', 'sveltekit-frontend/src/other.ts', 'other/src/c.ts']) {
    assert.equal(resolveEg2BoundSourceRefV1({ ...card, bindingSourceRef }), 'src/c.ts');
  }
  assert.equal(resolveEg2BoundSourceRefV1({ chunkId: 'fullrepo:src/c.ts:0', relativePath: 'src/c.ts', bindingSourceRef: mapped }), 'src/c.ts');
  assert.equal(resolveEg2BoundSourceRefV1({ chunkId: 'card:lib/c.ts:0', relativePath: 'lib/c.ts', bindingSourceRef: 'sveltekit-frontend/lib/c.ts' }), 'lib/c.ts');
});

test('a root src/ file with its own binding is not remapped by the join', () => {
  const sql = eg2BindingSourceRefSqlV1('$4');
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM public\.atlas_workspace_source_bindings exact_b/);
  assert.match(sql, /exact_b\.workspace_revision = \$4/);
  assert.match(sql, /exact_b\.canonical_source_ref = c\.relative_path/);
  assert.match(sql, /c\.chunk_id LIKE 'card:%'/);
  assert.throws(() => eg2BindingSourceRefSqlV1("'x'"), /EG2_BINDING_SQL_PARAMETER_INVALID/);
});

test('a grant for the unmapped path does not authorize the mapped file', () => {
  const { args, proofRow } = cardFixture();
  const proof = verifyEg2BindingDerivedChunkProvenanceV1(args);
  const mappedRow = {
    relativePath: proofRow.relativePath, workspaceRevision: null, bindingPresent: true, bindingWorkspaceRevision: WS,
    bindingSourceRevision: proof.sourceRevision, diskSourceRevision: proof.sourceRevision,
    contentHash: proofRow.contentHash, inputSha256: proof.inputSha256, bindingDerivedProof: proof,
  };
  const unmapped = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, permittedSourceRefs: ['src/c.ts'] }, row: mappedRow });
  assert.deepEqual(unmapped.reasons, ['GRANT_SOURCE_REF_NOT_PERMITTED']);
  const mapped = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, permittedSourceRefs: ['sveltekit-frontend/src/c.ts'] }, row: mappedRow });
  assert.deepEqual(mapped.reasons, []);
  const proofForStoredPath = evaluateEg2WriteAuthorityV1({ ...base, grant: { ...grant, permittedSourceRefs: ['src/c.ts'] }, row: { ...mappedRow, relativePath: 'src/c.ts' } });
  assert.deepEqual(proofForStoredPath.reasons, ['BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED']);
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

function storedSpanFixture() {
  const content = 'const twice = 1;';
  const sourceBytes = Buffer.from(`${content}\n${content}\n`, 'utf8');
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const contentDigest = createHash('sha256').update(content, 'utf8').digest('hex');
  const producerRevision = 'atlas-source-binding-v1';
  const bindingChecksum = createHash('sha256').update(`deeds-web-app:${WS}:src/t.ts:${sourceDigest}:${sourceDigest.slice(7)}:${sourceBytes.length}:${producerRevision}`, 'utf8').digest('hex');
  const startByte = Buffer.byteLength(content) + 1;
  const descriptor = qualifyChunkSourceSpanV1({
    sourceBytes, chunkContent: content, sourceRef: 'src/t.ts', startByte, endByte: startByte + Buffer.byteLength(content),
  });
  const proofRow = {
    relativePath: 'src/t.ts', sourceRef: 'src/t.ts', bindingSourceRef: 'src/t.ts', bindingPresent: true,
    bindingRepoId: 'deeds-web-app', bindingProducerRevision: producerRevision, bindingChecksum,
    bindingWorkspaceRevision: WS, bindingSourceRevision: sourceDigest, bindingContentDigest: sourceDigest,
    bindingByteLength: sourceBytes.length, sourceRevision: null, workspaceRevision: null,
    fileContentHash: sourceDigest, content, contentHash: contentDigest, contentHashScope: 'chunk',
    contentHashAlgorithm: 'sha256', contentHashLength: 64, contentHashVersion: 1, lineStart: 2, lineEnd: 2,
    storedSourceSpan: descriptor,
  };
  const args = { row: proofRow, sourceBytes, trustedWorkspaceRevision: WS, manifestSha256: `sha256:${'b'.repeat(64)}`, expectedInputSha256: 'a'.repeat(64), actualInputSha256: 'a'.repeat(64) };
  return { descriptor, proofRow, args, startByte };
}

test('a verified stored producer span qualifies a chunk whose text repeats in the file', () => {
  const { args, proofRow, startByte } = storedSpanFixture();
  const proof = verifyEg2BindingDerivedChunkProvenanceV1(args);
  assert.equal(proof.verified, true, JSON.stringify(proof));
  assert.equal(proof.startByte, startByte);
  assert.equal(proof.policy, EG2_STORED_SPAN_PROVENANCE_POLICY_V1);
  for (const storedSourceSpan of [null, undefined]) {
    const missing = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, storedSourceSpan } });
    assert.deepEqual(missing.reasons, ['CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE']);
  }
  const decision = evaluateEg2WriteAuthorityV1({
    ...base,
    grant: { ...grant, permittedSourceRefs: ['src/t.ts'] },
    row: {
      relativePath: 'src/t.ts', workspaceRevision: null, bindingPresent: true, bindingWorkspaceRevision: WS,
      bindingSourceRevision: proof.sourceRevision, diskSourceRevision: proof.sourceRevision,
      contentHash: proofRow.contentHash, inputSha256: proof.inputSha256, bindingDerivedProof: proof,
    },
  });
  assert.deepEqual(decision.reasons, []);
});

test('an invalid stored span refuses the chunk even when its text is unique in the file', () => {
  const content = 'export const only = 1;';
  const sourceBytes = Buffer.from(`${content}\n`, 'utf8');
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const good = qualifyChunkSourceSpanV1({ sourceBytes, chunkContent: content, sourceRef: 'src/u.ts', startByte: 0, endByte: content.length });
  const cases = [
    { ...good, startByte: 1 },
    { ...good, sourceSpanDigest: `sha256:${'0'.repeat(64)}` },
    { ...good, sourceRevision: `sha256:${'0'.repeat(64)}` },
    { ...good, sourceRef: 'src/other.ts' },
    { ...good, method: 'MADE_UP' },
    {},
    'not-an-object',
  ];
  const row = { relativePath: 'src/u.ts', content, bindingSourceRevision: sourceDigest };
  for (const storedSourceSpan of cases) {
    const r = verifyEg2BindingDerivedChunkProvenanceV1({ row: { ...row, storedSourceSpan }, sourceBytes, trustedWorkspaceRevision: WS });
    assert.equal(r.verified, false);
    assert.ok(r.reasons.some((reason) => reason.startsWith('STORED_SOURCE_SPAN_INVALID:')), JSON.stringify({ storedSourceSpan, r }));
  }
});

test('the stored-span policy does not lift the incident-revision exclusion', () => {
  const { args, proofRow } = storedSpanFixture();
  const proof = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, workspaceRevision: INCIDENT_WORKSPACE_REVISION } });
  assert.equal(proof.policy, EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1);
});

test('contained source reads refuse lexical escapes and junctions that leave the root', () => {
  const base_ = mkdtempSync(path.join(tmpdir(), 'eg2-contained-'));
  const root = path.join(base_, 'repo');
  const outside = path.join(base_, 'outside');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(outside);
  writeFileSync(path.join(root, 'src', 'ok.ts'), 'inside');
  writeFileSync(path.join(outside, 'secret.ts'), 'outside');
  symlinkSync(outside, path.join(root, 'link'), 'junction');
  try {
    assert.equal(readContainedSourceBytesV1(root, 'src/ok.ts').toString(), 'inside');
    assert.throws(() => readContainedSourceBytesV1(root, '../outside/secret.ts'), /EG2_SOURCE_PATH_OUTSIDE_WORKSPACE/);
    assert.throws(() => readContainedSourceBytesV1(root, path.join(outside, 'secret.ts')), /EG2_SOURCE_PATH_OUTSIDE_WORKSPACE/);
    assert.throws(() => readContainedSourceBytesV1(root, 'link/secret.ts'), /EG2_SOURCE_REALPATH_OUTSIDE_WORKSPACE/);
  } finally {
    rmSync(path.join(root, 'link'), { force: true });
    rmSync(base_, { recursive: true, force: true });
  }
});

function crlfFixture(source, content, lineStart, lineEnd) {
  const sourceBytes = Buffer.from(source, 'utf8');
  const sourceDigest = `sha256:${createHash('sha256').update(sourceBytes).digest('hex')}`;
  const producerRevision = 'atlas-source-binding-v1';
  const proofRow = {
    relativePath: 'src/w.ts', sourceRef: 'src/w.ts', bindingSourceRef: 'src/w.ts', bindingPresent: true,
    bindingRepoId: 'deeds-web-app', bindingProducerRevision: producerRevision,
    bindingChecksum: createHash('sha256').update(`deeds-web-app:${WS}:src/w.ts:${sourceDigest}:${sourceDigest.slice(7)}:${sourceBytes.length}:${producerRevision}`, 'utf8').digest('hex'),
    bindingWorkspaceRevision: WS, bindingSourceRevision: sourceDigest, bindingContentDigest: sourceDigest,
    bindingByteLength: sourceBytes.length, sourceRevision: null, workspaceRevision: null,
    fileContentHash: sourceDigest, content, contentHash: createHash('sha256').update(content, 'utf8').digest('hex'),
    contentHashScope: 'chunk', contentHashAlgorithm: 'sha256', contentHashLength: 64, contentHashVersion: 1,
    lineStart, lineEnd,
  };
  return { row: proofRow, sourceBytes, trustedWorkspaceRevision: WS, manifestSha256: `sha256:${'b'.repeat(64)}`, expectedInputSha256: 'a'.repeat(64), actualInputSha256: 'a'.repeat(64) };
}

test('an LF chunk from a CRLF file is located at its raw byte offsets under a distinct policy', () => {
  const args = crlfFixture('// head\r\nconst a = 1;\r\nconst b = 2;\r\n', 'const a = 1;\nconst b = 2;', 2, 3);
  const proof = verifyEg2BindingDerivedChunkProvenanceV1(args);
  assert.equal(proof.verified, true, JSON.stringify(proof));
  assert.equal(proof.policy, EG2_CRLF_SPAN_PROVENANCE_POLICY_V1);
  const rawSpan = args.sourceBytes.subarray(proof.startByte, proof.endByte);
  assert.equal(rawSpan.toString(), 'const a = 1;\r\nconst b = 2;');
  assert.equal(proof.sourceSpanSha256, `sha256:${createHash('sha256').update(rawSpan).digest('hex')}`);
  const decision = evaluateEg2WriteAuthorityV1({
    ...base,
    grant: { ...grant, permittedSourceRefs: ['src/w.ts'] },
    row: {
      relativePath: 'src/w.ts', workspaceRevision: null, bindingPresent: true, bindingWorkspaceRevision: WS,
      bindingSourceRevision: proof.sourceRevision, diskSourceRevision: proof.sourceRevision,
      contentHash: args.row.contentHash, inputSha256: proof.inputSha256, bindingDerivedProof: proof,
    },
  });
  assert.deepEqual(decision.reasons, []);
});

test('an LF chunk that repeats after normalization stays refused', () => {
  const args = crlfFixture('const a = 1;\r\nreturn a;\r\n--\r\nconst a = 1;\r\nreturn a;\r\n', 'const a = 1;\nreturn a;', 1, 2);
  assert.deepEqual(verifyEg2BindingDerivedChunkProvenanceV1(args).reasons, ['CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE']);
});

test('LF-space offsets stored as an exact raw span are refused on a CRLF file', () => {
  const content = 'const b = 2;';
  const args = crlfFixture('// head\r\nconst b = 2;\r\n', content, 2, 2);
  const startByte = Buffer.byteLength('// head\n');
  const storedSourceSpan = {
    status: 'BYTE_MATCH_NOT_ADMITTED', method: 'EXACT_PRODUCER_BYTE_RANGE', sourceAuthority: 'NOT_VERIFIED', evidenceAdmitted: false,
    sourceRef: 'src/w.ts', sourceRevision: args.row.bindingSourceRevision, sourceByteLength: args.sourceBytes.length,
    startByte, endByte: startByte + content.length, sourceSpanDigest: `sha256:${args.row.contentHash}`,
  };
  const result = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...args.row, storedSourceSpan } });
  assert.deepEqual(result.reasons, ['STORED_SOURCE_SPAN_INVALID:SPAN_READBACK_CONTENT_MISMATCH']);
});

test('a UNIQUE_* descriptor over repeated text is refused', () => {
  const { args, proofRow, descriptor } = storedSpanFixture();
  const r = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, storedSourceSpan: { ...descriptor, method: 'UNIQUE_EXACT_CONTENT_MATCH' } } });
  assert.deepEqual(r.reasons, ['STORED_SOURCE_SPAN_INVALID:SPAN_UNIQUENESS_CLAIM_UNPROVEN']);
});

test('producer offsets pointing at the other copy of repeated text are refused', () => {
  const { args, proofRow, descriptor, startByte } = storedSpanFixture();
  const otherCopy = { ...descriptor, startByte: 0, endByte: startByte - 1 };
  const wrongLine = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, storedSourceSpan: otherCopy } });
  assert.deepEqual(wrongLine.reasons, ['CHUNK_LINE_RANGE_MISMATCH']);
  const noLines = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...proofRow, lineStart: null, lineEnd: null, storedSourceSpan: otherCopy } });
  assert.deepEqual(noLines.reasons, ['STORED_SOURCE_SPAN_INVALID:SPAN_OCCURRENCE_UNCORROBORATED']);
});

test('multibyte text resolves to UTF-8 byte offsets, and an offset inside a character is refused', () => {
  const content = 'const b = 2;';
  const args = crlfFixture('// \u00fcn\u00efcode \u2713\nconst b = 2;\n', content, 2, 2);
  const proof = verifyEg2BindingDerivedChunkProvenanceV1(args);
  assert.equal(proof.verified, true, JSON.stringify(proof));
  assert.equal(args.sourceBytes.subarray(proof.startByte, proof.endByte).toString(), content);
  const good = qualifyChunkSourceSpanV1({ sourceBytes: args.sourceBytes, chunkContent: content, sourceRef: 'src/w.ts' });
  const split = verifyEg2BindingDerivedChunkProvenanceV1({ ...args, row: { ...args.row, storedSourceSpan: { ...good, startByte: 4 } } });
  assert.deepEqual(split.reasons, ['STORED_SOURCE_SPAN_INVALID:SPAN_READBACK_CONTENT_MISMATCH']);
});

test('a revision-qualified fullrepo id is accepted only when it names the verified file bytes', () => {
  const sourceRef = 'src/rev.ts';
  const source = Buffer.from('export const rev = 1;\n');
  const digest = createHash('sha256').update(source).digest('hex');
  const revision = `sha256:${digest}`;
  const content = 'export const rev = 1;';
  const inputSha256 = 'a'.repeat(64);
  const verify = (chunkId) => verifyEg2BindingDerivedChunkProvenanceV1({
    row: {
      relativePath: sourceRef, sourceRef, bindingSourceRef: sourceRef, bindingPresent: true,
      bindingWorkspaceRevision: 'sha256:' + 'b'.repeat(64), bindingSourceRevision: revision,
      bindingContentDigest: revision, bindingByteLength: source.length, bindingRepoId: 'deeds-web-app',
      bindingProducerRevision: 'p1',
      bindingChecksum: createHash('sha256').update(
        `deeds-web-app:sha256:${'b'.repeat(64)}:${sourceRef}:${revision}:${digest}:${source.length}:p1`).digest('hex'),
      fileContentHash: revision, content, chunkId,
      contentHash: createHash('sha256').update(`${sourceRef}:3:${content}`).digest('hex'),
      contentHashScope: 'chunk', contentHashAlgorithm: 'sha256', contentHashLength: 64, contentHashVersion: 1,
      lineStart: 1, lineEnd: 1,
    },
    sourceBytes: source, trustedWorkspaceRevision: 'sha256:' + 'b'.repeat(64),
    manifestSha256: 'sha256:' + 'c'.repeat(64), expectedInputSha256: inputSha256, actualInputSha256: inputSha256,
  });
  assert.deepEqual(verify(`fullrepo:${sourceRef}@${revision}:3`).reasons ?? [], []);
  const wrong = verify(`fullrepo:${sourceRef}@sha256:${'d'.repeat(64)}:3`);
  assert.ok(wrong.reasons.includes('CHUNK_ID_REVISION_MISMATCH'));
  assert.ok(wrong.reasons.includes('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE'));
  assert.equal(verify(`fullrepo:${sourceRef}@${revision}:4`).verified, false);
  assert.equal(verify(`fullrepo:src/other.ts@${revision}:3`).verified, false);
});
