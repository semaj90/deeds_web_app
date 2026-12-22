// Fail-closed write authority decision for canonical EG2 embedding writes (v1).
//
// Exports (all used by build-eg2-index-batch-v1.mts and the audit scripts; do not remove):
//   - evaluateEg2WriteAuthorityV1: the write decision. Pure: no database, no network, no environment reads.
//       workspaceAuthority: result of resolveTrustedWorkspaceAuthorityV1() (existing owner).
//       grant: the active actor/task grant record, or null when none was found.
//       row: the chunk row as read from PG18 plus its source-binding presence.
//   - verifyEg2BindingDerivedChunkProvenanceV1: pure byte-level provenance proof (evidence only).
//   - createEg2BlockedApplyReceiptV1: pure refusal receipt.
//   - loadActiveActorWorkspaceGrantV1: the ONLY function here that touches the database (read-only SELECT).
//   - readContainedSourceBytesV1: the ONLY function here that touches the filesystem (read-only).
//   - resolveEg2BoundSourceRefV1 / eg2BindingSourceRefSqlV1: the one src/ -> sveltekit-frontend/src/ mapping,
//     for `card:` rows with no binding at their stored path. Pure; the SQL form is the binding join key.
// Any missing, ambiguous or mismatched input refuses the write. Nothing here grants authority.
// Read-only inventory counts live in eg2-inventory-alignment-v1.mjs; they never approve writes.

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './chunk-source-span-v1.mjs';

export const EG2_WRITE_AUTHORITY_GUARD_REVISION = 'atlas.eg2-write-authority-guard.v1';
export const EG2_WRITE_OPERATION_SCOPE_V1 = 'EG2_CANONICAL_EMBEDDING_WRITE';
export const INCIDENT_WORKSPACE_REVISION = 'sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273821de0d51d29a55c';
export const EG2_BINDING_DERIVED_PROVENANCE_V1 = 'atlas.eg2-binding-derived-chunk-provenance.v1';
export const EG2_STORED_SPAN_PROVENANCE_POLICY_V1 = 'EXACT_ADMITTED_BINDING_SOURCE_AND_VERIFIED_STORED_CHUNK_SPAN_V1';
export const EG2_CRLF_SPAN_PROVENANCE_POLICY_V1 = 'EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CRLF_TO_LF_CHUNK_BYTES_V1';
export const EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1 = 'EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CHUNK_BYTES_WITH_HISTORICAL_LABEL_V1';

/**
 * Reads a repository-relative source file, refusing lexical escapes and any symlink or junction
 * whose real path leaves the repository root.
 */
export function readContainedSourceBytesV1(root, relativePath) {
  const under = (base, file) => {
    const rel = path.relative(base, file);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
  if (typeof relativePath !== 'string' || !relativePath || !under(path.resolve(root), path.resolve(root, relativePath))) {
    throw new Error('EG2_SOURCE_PATH_OUTSIDE_WORKSPACE');
  }
  const realRoot = realpathSync(root);
  const realFile = realpathSync(path.resolve(root, relativePath));
  if (!under(realRoot, realFile)) throw new Error('EG2_SOURCE_REALPATH_OUTSIDE_WORKSPACE');
  return readFileSync(realFile);
}

/**
 * `card:` chunks were indexed with paths relative to sveltekit-frontend/. Returns the only other
 * source ref such a row may bind to, or null when the row is not eligible for mapping.
 */
export function eg2MappedSourceRefCandidateV1(chunkId, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.startsWith('src/')) return null;
  if (!String(chunkId ?? '').startsWith('card:')) return null;
  return `sveltekit-frontend/${relativePath}`;
}

/**
 * The source ref a chunk row is read, titled, proven and granted under, given the binding the
 * join below returned. Anything but the exact mapped binding resolves to the stored path.
 */
export function resolveEg2BoundSourceRefV1({ chunkId, relativePath, bindingSourceRef }) {
  const mapped = eg2MappedSourceRefCandidateV1(chunkId, relativePath);
  return mapped !== null && bindingSourceRef === mapped ? mapped : String(relativePath ?? '');
}

/** Binding join key for chunk alias `c`. An exact binding on the stored path always wins. */
export function eg2BindingSourceRefSqlV1(revisionParam) {
  if (!/^\$[1-9]\d*$/.test(String(revisionParam))) throw new Error('EG2_BINDING_SQL_PARAMETER_INVALID');
  return `CASE WHEN c.chunk_id LIKE 'card:%' AND c.relative_path LIKE 'src/%'
    AND NOT EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings exact_b
      WHERE exact_b.repo_id = 'deeds-web-app' AND exact_b.workspace_revision = ${revisionParam}
        AND exact_b.canonical_source_ref = c.relative_path)
    THEN 'sveltekit-frontend/' || c.relative_path ELSE c.relative_path END`;
}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const digestHex = (value) => String(value ?? '').replace(/^sha256:/i, '').toLowerCase();

/**
 * Build byte-level lineage from an immutable admitted source binding. This is evidence only;
 * it neither changes historical revision labels nor grants write permission. A stored
 * metadata.source_span descriptor (row.storedSourceSpan) is verified against the source bytes and
 * refuses the row if it does not hold; there is no fallback to text search. Only rows without a
 * descriptor are located by content: exact bytes first, then the unique CRLF->LF mapping.
 * Text that is ambiguous in either coordinate space is refused.
 */
export function verifyEg2BindingDerivedChunkProvenanceV1({
  row, sourceBytes, trustedWorkspaceRevision, manifestSha256, expectedInputSha256, actualInputSha256,
}) {
  const reasons = [];
  if (!row || typeof row !== 'object') return { verified: false, reasons: ['ROW_MISSING'] };
  const sourceRef = String(row.relativePath ?? '');
  if (row.bindingPresent !== true) reasons.push('SOURCE_BINDING_MISSING');
  if (!sourceRef || row.sourceRef !== sourceRef || row.bindingSourceRef !== sourceRef) reasons.push('SOURCE_REF_BINDING_MISMATCH');
  if (!trustedWorkspaceRevision || row.bindingWorkspaceRevision !== trustedWorkspaceRevision) reasons.push('BINDING_WORKSPACE_REVISION_MISMATCH');
  if (trustedWorkspaceRevision === INCIDENT_WORKSPACE_REVISION || row.bindingWorkspaceRevision === INCIDENT_WORKSPACE_REVISION) reasons.push('INCIDENT_BINDING_REVISION_EXCLUDED');
  if (!Buffer.isBuffer(sourceBytes) && !(sourceBytes instanceof Uint8Array)) reasons.push('SOURCE_BYTES_MISSING');
  if (!/^sha256:[a-f0-9]{64}$/i.test(String(row.bindingSourceRevision ?? ''))) reasons.push('BINDING_SOURCE_REVISION_INVALID');
  if (digestHex(row.bindingContentDigest) !== digestHex(row.bindingSourceRevision)) reasons.push('BINDING_CONTENT_DIGEST_MISMATCH');
  if (row.bindingRepoId !== 'deeds-web-app' || !String(row.bindingProducerRevision ?? '').trim()) reasons.push('BINDING_PRODUCER_IDENTITY_MISSING');
  const expectedBindingChecksum = row.bindingRepoId && row.bindingProducerRevision
    ? sha256(`${row.bindingRepoId}:${row.bindingWorkspaceRevision}:${sourceRef}:${row.bindingSourceRevision}:${digestHex(row.bindingContentDigest)}:${row.bindingByteLength}:${row.bindingProducerRevision}`)
    : null;
  if (!/^[a-f0-9]{64}$/i.test(String(row.bindingChecksum ?? '')) || row.bindingChecksum !== expectedBindingChecksum) {
    reasons.push('BINDING_CHECKSUM_MISMATCH');
  }
  if (!Number.isSafeInteger(row.bindingByteLength) || row.bindingByteLength !== sourceBytes?.byteLength) reasons.push('BINDING_BYTE_LENGTH_MISMATCH');
  if (!/^sha256:[a-f0-9]{64}$/i.test(String(manifestSha256 ?? ''))) reasons.push('MANIFEST_DIGEST_INVALID');
  if (!/^[a-f0-9]{64}$/i.test(String(expectedInputSha256 ?? '')) || expectedInputSha256 !== actualInputSha256) reasons.push('EMBEDDING_INPUT_DIGEST_MISMATCH');

  const fileDigest = sourceBytes ? `sha256:${sha256(Buffer.from(sourceBytes))}` : null;
  if (fileDigest !== row.bindingSourceRevision || digestHex(fileDigest) !== digestHex(row.fileContentHash)) reasons.push('SOURCE_FILE_DIGEST_MISMATCH');

  const content = typeof row.content === 'string' ? row.content : '';
  const storedSpan = row.storedSourceSpan ?? null;
  let span = { status: 'BLOCKED', reason: 'CHUNK_CONTENT_MISSING' };
  if (sourceBytes && content && storedSpan !== null) {
    const readback = verifyNormalizedLineEndingSpanReadbackV1({
      descriptor: storedSpan,
      sourceBytes,
      chunkBytes: Buffer.from(content, 'utf8'),
      expectedSourceRef: sourceRef,
      expectedSourceRevision: row.bindingSourceRevision,
    });
    let invalid = readback.verified ? null : readback.reason;
    if (!invalid) {
      // Matching bytes do not say which occurrence. A UNIQUE_* claim is re-derived; a producer
      // range over repeated text needs the stored line range (checked below) to corroborate it.
      const located = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: content, sourceRef });
      const sameSpan = located.status === 'BYTE_MATCH_NOT_ADMITTED'
        && located.startByte === readback.startByte && located.endByte === readback.endByte;
      if (readback.method !== 'EXACT_PRODUCER_BYTE_RANGE') {
        if (!sameSpan || located.method !== readback.method) invalid = 'SPAN_UNIQUENESS_CLAIM_UNPROVEN';
      } else if (!sameSpan && !(Number.isSafeInteger(row.lineStart) && Number.isSafeInteger(row.lineEnd))) {
        invalid = 'SPAN_OCCURRENCE_UNCORROBORATED';
      }
    }
    span = invalid
      ? { status: 'BLOCKED', reason: `STORED_SOURCE_SPAN_INVALID:${invalid}` }
      : { ...readback, status: 'BYTE_MATCH_NOT_ADMITTED' };
  } else if (sourceBytes && content) {
    span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent: content, sourceRef });
  }
  if (span.status !== 'BYTE_MATCH_NOT_ADMITTED') reasons.push(span.reason ?? 'CHUNK_BYTE_SPAN_UNPROVEN');

  const rawChunkDigest = content ? sha256(Buffer.from(content, 'utf8')) : null;
  const historicalWorkspaceLabel = row.workspaceRevision ?? null;
  const bindingDerivedPolicy = historicalWorkspaceLabel === INCIDENT_WORKSPACE_REVISION
    ? EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1
    : storedSpan !== null ? EG2_STORED_SPAN_PROVENANCE_POLICY_V1
    : span.method === 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH' ? EG2_CRLF_SPAN_PROVENANCE_POLICY_V1
    : 'EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CHUNK_BYTES_V1';
  const chunkId = String(row.chunkId ?? '');
  const escapedPath = sourceRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // `@sha256:<hex>` is written by the indexer for a later revision of an already indexed file
  // (qualifyChunksBySourceRevisionV1). It must name the exact bytes being verified here.
  const ordinalMatch = chunkId.match(new RegExp(`^fullrepo:${escapedPath}(?:@(sha256:[0-9a-f]{64}))?:(\\d+)$`));
  const idRevisionMismatch = ordinalMatch?.[1] !== undefined && ordinalMatch[1] !== fileDigest;
  if (idRevisionMismatch) reasons.push('CHUNK_ID_REVISION_MISMATCH');
  const knownIndexedDigest = ordinalMatch && !idRevisionMismatch ? sha256(`${sourceRef}:${ordinalMatch[2]}:${content}`) : null;
  const chunkHashContractPinned = row.contentHashScope === 'chunk' && row.contentHashAlgorithm === 'sha256'
    && Number(row.contentHashLength) === 64 && Number(row.contentHashVersion) === 1;
  const chunkHashMetadataAbsent = [row.contentHashScope, row.contentHashAlgorithm, row.contentHashLength, row.contentHashVersion]
    .every((value) => value === null || value === undefined || value === '');
  // `card:` rows store the first 16 hex characters of the same digest. The short form is accepted
  // only for those rows and only with no hash metadata; file digest and span checks still apply.
  const cardPrefixMatches = chunkHashMetadataAbsent && chunkId.startsWith('card:') && rawChunkDigest !== null
    && row.contentHash === rawChunkDigest.slice(0, 16);
  // Both digests can be null (empty content, non-fullrepo id); a null stored hash must never match.
  const hashMatchedBy = rawChunkDigest !== null && row.contentHash === rawChunkDigest ? 'UTF8_CHUNK_BYTES_SHA256_V1'
    : knownIndexedDigest !== null && row.contentHash === knownIndexedDigest ? 'FULLREPO_PATH_ORDINAL_CONTENT_SHA256_V1'
    : cardPrefixMatches ? 'CARD_UTF8_CHUNK_BYTES_SHA256_PREFIX16_V1' : null;
  // Some historical chunk rows predate the metadata columns. Accept those only when the stored
  // digest independently matches one of the known SHA-256 recipes above. Partial or
  // contradictory metadata and every unknown recipe remain refused.
  if (!chunkHashContractPinned && !(chunkHashMetadataAbsent && hashMatchedBy)) {
    reasons.push('CHUNK_HASH_CONTRACT_UNPINNED');
  }
  if (!hashMatchedBy) reasons.push('CHUNK_HASH_MISMATCH_OR_UNKNOWN_RECIPE');

  if (Number.isSafeInteger(row.lineStart) && Number.isSafeInteger(row.lineEnd) && span.status === 'BYTE_MATCH_NOT_ADMITTED') {
    const bytes = Buffer.from(sourceBytes);
    const derivedStart = bytes.subarray(0, span.startByte).toString('utf8').split('\n').length;
    const derivedEnd = bytes.subarray(0, span.endByte).toString('utf8').split('\n').length;
    if (row.lineStart !== derivedStart || row.lineEnd !== derivedEnd) reasons.push('CHUNK_LINE_RANGE_MISMATCH');
  }

  if (reasons.length) return { verified: false, reasons };
  return {
    verified: true,
    schema: EG2_BINDING_DERIVED_PROVENANCE_V1,
    policy: bindingDerivedPolicy,
    sourceRef,
    sourceRevision: fileDigest,
    bindingChecksum: row.bindingChecksum,
    workspaceRevision: trustedWorkspaceRevision,
    sourceByteLength: sourceBytes.byteLength,
    startByte: span.startByte,
    endByte: span.endByte,
    sourceSpanSha256: span.sourceSpanDigest,
    ...(span.method === 'UNIQUE_CRLF_TO_LF_NORMALIZED_MATCH' ? {
      spanNormalization: 'CRLF_TO_LF_V1',
      // Recomputed from the raw file bytes, not copied from the descriptor.
      normalizedSpanSha256: sha256(Buffer.from(
        Buffer.from(sourceBytes).subarray(span.startByte, span.endByte).toString('utf8').replaceAll('\r\n', '\n'), 'utf8')),
    } : {}),
    chunkSha256: rawChunkDigest,
    storedChunkHash: row.contentHash,
    hashMatchedBy,
    manifestSha256,
    inputSha256: actualInputSha256,
    historicalWorkspaceLabel,
    canonicalAuthority: false,
    evidenceAdmitted: false,
  };
}

/**
 * @param {{ createdAt?: string, manifestSha256?: string | null, representationId?: string | null, blockers?: string[] }} [input]
 *   JSDoc types keep the nullable defaults from narrowing callers to `null` in TypeScript.
 */
export function createEg2BlockedApplyReceiptV1({
  createdAt = new Date().toISOString(),
  manifestSha256 = null,
  representationId = null,
  blockers = [
    'NO_CURRENT_ADMITTED_COHORT_BOUND_TO_MANIFEST',
    'SOURCE_REVISION_WRITES_DEFERRED_UNTIL_PHASE_20',
    'NO_ACTIVE_TASK_SCOPED_EG2_WRITE_GRANT',
    'SOURCE_AND_WORKSPACE_BINDINGS_REQUIRE_TRANSACTIONAL_REVALIDATION',
  ],
}) {
  return {
    schema: 'atlas.eg2-blocked-apply-receipt.v1',
    createdAt,
    manifestSha256: typeof manifestSha256 === 'string' && /^[a-f0-9]{64}$/.test(manifestSha256) ? manifestSha256 : null,
    representationId: typeof representationId === 'string' ? representationId : null,
    status: 'BLOCKED_UNQUALIFIED_SOURCE_REVISION',
    decision: 'REFUSE_BEFORE_DATABASE_OR_WORKER_ACCESS',
    writesPerformed: false,
    embeddingsPerformed: false,
    databaseConnected: false,
    workerStarted: false,
    authority: false,
    canonicalAuthority: false,
    sideEffects: {
      databaseWrites: 0,
      embeddingRequests: 0,
      workerStarts: 0,
      checkpointAdvances: 0,
      projectionWrites: 0,
    },
    blockers,
  };
}

function refuse(reasons) {
  return { allowed: false, reasons, guardRevision: EG2_WRITE_AUTHORITY_GUARD_REVISION };
}

export function evaluateEg2WriteAuthorityV1({ workspaceAuthority, grant, row, requiredScope, now, actorId, taskId }) {
  const reasons = [];

  if (!workspaceAuthority || workspaceAuthority.status !== 'TRUSTED' || workspaceAuthority.source !== 'OPERATOR_PIN') {
    reasons.push(`WORKSPACE_AUTHORITY_UNTRUSTED:${workspaceAuthority?.reason ?? 'MISSING'}`);
  }

  if (!grant) {
    reasons.push('GRANT_MISSING');
  } else {
    if (grant.status !== 'GRANTED') reasons.push(`GRANT_NOT_ACTIVE:${grant.status}`);
    if (grant.actorId !== actorId) reasons.push('GRANT_ACTOR_MISMATCH');
    if (taskId !== undefined && grant.taskId !== taskId) reasons.push('GRANT_TASK_MISMATCH');
    if (requiredScope !== undefined && grant.scope !== requiredScope) reasons.push('GRANT_SCOPE_MISMATCH');
    if (grant.taskIdentityVerified !== true) reasons.push('GRANT_TASK_NOT_VERIFIED');
    if (grant.actorIdentityVerified !== true) reasons.push('GRANT_ACTOR_NOT_VERIFIED_APPLICATION_USER');
    if (grant.issuerAuthorityVerified !== true) reasons.push('GRANT_ISSUER_NOT_VERIFIED_APPLICATION_ADMIN');
    // Exact membership only, matching the canonical actor-workspace grant matcher: '*' is not a wildcard,
    // and a grant with no source list permits nothing.
    if (!row?.relativePath || !Array.isArray(grant.permittedSourceRefs) || !grant.permittedSourceRefs.includes(row.relativePath)) {
      reasons.push('GRANT_SOURCE_REF_NOT_PERMITTED');
    }
    if (grant.expiresAt === null || grant.expiresAt === undefined) {
      reasons.push('GRANT_EXPIRY_MISSING');
    } else if (new Date(grant.expiresAt).getTime() <= new Date(now).getTime()) {
      reasons.push('GRANT_EXPIRED');
    }
  }

  if (!row || typeof row !== 'object') {
    reasons.push('ROW_MISSING');
  } else {
    if (!row.bindingPresent) reasons.push('SOURCE_BINDING_MISSING');
    // Historical chunk labels are never rewritten or treated as authority. The separate proof
    // must show exact source binding, full source bytes, unique chunk bytes and recipe input digest.
    if (row.bindingPresent) {
      if (!row.bindingWorkspaceRevision || row.bindingWorkspaceRevision !== workspaceAuthority?.workspaceRevision) {
        reasons.push('BINDING_WORKSPACE_REVISION_MISMATCH');
      }
      if (!row.diskSourceRevision || row.diskSourceRevision !== row.bindingSourceRevision) {
        reasons.push('DISK_SOURCE_REVISION_MISMATCH');
      }
    }
    const proof = row.bindingDerivedProof;
    const incidentLabelQualification = row.workspaceRevision === INCIDENT_WORKSPACE_REVISION;
    const acceptedProofPolicies = incidentLabelQualification
      ? [EG2_INCIDENT_LABEL_QUALIFICATION_POLICY_V1]
      : ['EXACT_ADMITTED_BINDING_SOURCE_AND_UNIQUE_CHUNK_BYTES_V1', EG2_STORED_SPAN_PROVENANCE_POLICY_V1, EG2_CRLF_SPAN_PROVENANCE_POLICY_V1];
    // Byte lineage explains where historical bytes came from; it is not an
    // exception to the incident-revision policy. Keep incident-labelled rows
    // blocked until a separate, explicit qualification policy is approved and
    // wired into this guard.
    if (incidentLabelQualification) reasons.push('INCIDENT_REVISION_EXCLUDED');
    if (!proof || proof.verified !== true || proof.schema !== EG2_BINDING_DERIVED_PROVENANCE_V1
      || !acceptedProofPolicies.includes(proof.policy)
      || proof.sourceRef !== row.relativePath
      || proof.sourceRevision !== row.bindingSourceRevision
      || proof.workspaceRevision !== workspaceAuthority?.workspaceRevision
      || proof.historicalWorkspaceLabel !== (row.workspaceRevision ?? null)
      || !/^[a-f0-9]{64}$/i.test(String(proof.bindingChecksum ?? ''))
      || proof.storedChunkHash !== row.contentHash
      || proof.inputSha256 !== row.inputSha256
      || proof.canonicalAuthority !== false || proof.evidenceAdmitted !== false) {
      reasons.push('BINDING_DERIVED_CHUNK_PROOF_MISSING_OR_MISMATCHED');
    }
  }

  return reasons.length === 0
    ? { allowed: true, reasons: [], guardRevision: EG2_WRITE_AUTHORITY_GUARD_REVISION }
    : refuse(reasons);
}

/**
 * Loads the latest non-revoked grant row from public.atlas_actor_workspace_source_grants_v1
 * for the given actor and workspace revision. Never caches across transactions.
 */
export async function loadActiveActorWorkspaceGrantV1(queryPort, {
  actorId,
  workspaceRevision,
  repositoryId = 'deeds-web-app',
  taskId,
  operationScope = EG2_WRITE_OPERATION_SCOPE_V1,
}) {
  if (!actorId || !workspaceRevision || !taskId || operationScope !== EG2_WRITE_OPERATION_SCOPE_V1) return null;
  const result = await queryPort.query(
    `SELECT g.actor_id, g.actor_type, g.tenant_id, g.workspace_id::text AS workspace_id,
            g.workspace_revision, g.repository_id, g.permitted_source_refs, g.grant_revision,
            g.status, g.issued_at, g.expires_at, g.revoked_at,
            to_jsonb(g)->>'task_id' AS task_id,
            to_jsonb(g)->>'operation_scope' AS operation_scope,
            EXISTS (SELECT 1 FROM public.kanban_tasks t WHERE t.task_id = to_jsonb(g)->>'task_id') AS task_identity_verified,
            EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = g.actor_id AND u.is_active IS TRUE) AS actor_identity_verified,
            EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = g.issued_by AND u.is_active IS TRUE AND u.role::text IN ('admin', 'superadmin')) AS issuer_authority_verified
       FROM public.atlas_actor_workspace_source_grants_v1 g
      WHERE g.actor_id = $1
        AND g.workspace_revision = $2
        AND g.repository_id = $3
        AND to_jsonb(g)->>'task_id' = $4
        AND to_jsonb(g)->>'operation_scope' = $5
        AND g.revoked_at IS NULL
      ORDER BY g.issued_at DESC
      LIMIT 1`,
    [actorId, workspaceRevision, repositoryId, taskId, operationScope],
  );
  const row = result?.rows?.[0];
  if (!row) return null;
  return {
    actorId: String(row.actor_id),
    actorType: String(row.actor_type),
    workspaceId: String(row.workspace_id),
    workspaceRevision: String(row.workspace_revision),
    repositoryId: String(row.repository_id),
    taskId: row.task_id == null ? null : String(row.task_id),
    scope: row.operation_scope == null ? null : String(row.operation_scope),
    taskIdentityVerified: row.task_identity_verified === true,
    actorIdentityVerified: row.actor_identity_verified === true,
    issuerAuthorityVerified: row.issuer_authority_verified === true,
    permittedSourceRefs: Array.isArray(row.permitted_source_refs) ? row.permitted_source_refs.map(String) : [],
    grantRevision: String(row.grant_revision),
    status: row.revoked_at ? 'DENIED' : String(row.status),
    issuedAt: row.issued_at instanceof Date ? row.issued_at.toISOString() : String(row.issued_at),
    expiresAt: row.expires_at == null ? null : (row.expires_at instanceof Date ? row.expires_at.toISOString() : String(row.expires_at)),
  };
}
