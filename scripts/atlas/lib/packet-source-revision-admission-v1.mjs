import { createSourceBindingResolverV1, verifySourceBytesAgainstBindingV1 } from './source-binding-resolver-v1.mjs';
import { qualifyChunkLineageRowsV1 } from './chunk-source-span-v1.mjs';
import { createHash } from 'node:crypto';

const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/i;
const SHA256_DIGEST = /^(?:sha256:)?([a-f0-9]{64})$/i;

/** Resolve one file-level source revision from exact execution membership rows. */
export function resolvePacketSourceRevisionV1(input) {
  const sourceRef = String(input?.sourceRef ?? '').trim();
  const executionId = String(input?.executionId ?? '').trim();
  const workspaceRevision = String(input?.workspaceRevision ?? '').trim();
  const rows = input?.rows;

  if (!sourceRef || !executionId || !workspaceRevision || !SHA256_REVISION.test(workspaceRevision)) {
    throw new Error('PACKET_SOURCE_SCOPE_REQUIRED');
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('PACKET_SOURCE_MEMBERSHIP_REQUIRED');

  const revisions = new Set();
  const repositoryIds = new Set();
  const bindingRepositoryIds = new Set();
  const bindingChecksums = new Set();
  for (const row of rows) {
    if (String(row?.source_ref ?? '').trim() !== sourceRef) throw new Error('PACKET_SOURCE_REF_MISMATCH');
    if (String(row?.execution_id ?? '').trim() !== executionId) throw new Error('PACKET_SOURCE_EXECUTION_MISMATCH');
    if (String(row?.workspace_revision ?? '').trim() !== workspaceRevision) throw new Error('PACKET_SOURCE_WORKSPACE_MISMATCH');

    const revision = String(row?.code_source_revision ?? row?.source_revision ?? '').trim();
    if (!SHA256_REVISION.test(revision)) throw new Error('PACKET_SOURCE_REVISION_INVALID');
    const digestMatch = String(row?.content_hash ?? '').trim().match(SHA256_DIGEST);
    if (!digestMatch || `sha256:${digestMatch[1]}`.toLowerCase() !== revision.toLowerCase()) {
      throw new Error('PACKET_SOURCE_CONTENT_DIGEST_MISMATCH');
    }
    const bindingRevision = String(row?.binding_source_revision ?? '').trim();
    if (!SHA256_REVISION.test(bindingRevision) || bindingRevision.toLowerCase() !== revision.toLowerCase()) {
      throw new Error('PACKET_SOURCE_BINDING_REVISION_MISMATCH');
    }

    const repositoryId = String(row?.repository_id ?? '').trim();
    if (!repositoryId) throw new Error('PACKET_SOURCE_REPOSITORY_REQUIRED');
    repositoryIds.add(repositoryId);
    const bindingRepositoryId = String(row?.binding_repository_id ?? '').trim();
    if (!bindingRepositoryId) throw new Error('PACKET_SOURCE_BINDING_REPOSITORY_REQUIRED');
    bindingRepositoryIds.add(bindingRepositoryId);
    const bindingChecksum = String(row?.binding_checksum ?? '').trim();
    if (!SHA256_DIGEST.test(bindingChecksum)) throw new Error('PACKET_SOURCE_BINDING_REQUIRED');
    bindingChecksums.add(bindingChecksum.replace(/^sha256:/i, '').toLowerCase());
    revisions.add(revision.toLowerCase());
  }

  if (repositoryIds.size !== 1) throw new Error('PACKET_SOURCE_REPOSITORY_AMBIGUOUS');
  if (bindingRepositoryIds.size !== 1) throw new Error('PACKET_SOURCE_BINDING_REPOSITORY_AMBIGUOUS');
  if (bindingChecksums.size !== 1) throw new Error('PACKET_SOURCE_BINDING_AMBIGUOUS');
  if (revisions.size !== 1) throw new Error('PACKET_SOURCE_REVISION_AMBIGUOUS');
  return [...revisions][0];
}

/** Resolve revision evidence from a bounded, checksum-bearing admitted source binding. */
export function resolveBoundedPacketSourceRevisionV1(input) {
  const sourceRef = String(input?.sourceRef ?? '').trim();
  const workspaceRevision = String(input?.workspaceRevision ?? '').trim();
  const rows = input?.rows;
  if (!sourceRef || !workspaceRevision || !SHA256_REVISION.test(workspaceRevision)) {
    throw new Error('PACKET_SOURCE_SCOPE_REQUIRED');
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('PACKET_SOURCE_MEMBERSHIP_REQUIRED');
  const revisions = new Set();
  const bindingChecksums = new Set();
  for (const row of rows) {
    if (String(row?.sourceRef ?? '').trim() !== sourceRef) throw new Error('PACKET_SOURCE_REF_MISMATCH');
    const revision = String(row?.sourceRevision ?? '').trim();
    if (!SHA256_REVISION.test(revision)) throw new Error('PACKET_SOURCE_REVISION_INVALID');
    if (String(row?.workspaceRevision ?? '').trim() !== workspaceRevision) throw new Error('PACKET_SOURCE_WORKSPACE_MISMATCH');
    const digestMatch = String(row?.contentDigest ?? '').trim().match(SHA256_DIGEST);
    if (!digestMatch || `sha256:${digestMatch[1]}`.toLowerCase() !== revision.toLowerCase()) {
      throw new Error('PACKET_SOURCE_CONTENT_DIGEST_MISMATCH');
    }
    const checksum = String(row?.bindingChecksum ?? '').trim();
    if (!SHA256_DIGEST.test(checksum)) throw new Error('PACKET_SOURCE_BINDING_CHECKSUM_INVALID');
    bindingChecksums.add(checksum.toLowerCase());
    revisions.add(revision.toLowerCase());
  }
  if (bindingChecksums.size !== 1) throw new Error('PACKET_SOURCE_BINDING_AMBIGUOUS');
  if (revisions.size !== 1) throw new Error('PACKET_SOURCE_REVISION_AMBIGUOUS');
  return [...revisions][0];
}

/** Recheck the receipt against the exact physical members and live binding. */
export async function verifyPacketRegistrationLineageV1(db, {
  sourceRef, sourceRevision, workspaceRevision, workspaceId, sourceBytes, candidates, lock = false,
}) {
  const expected = new Map(candidates.map(row => [row.chunk_row_id, row]));
  if (expected.size === 0 || expected.size !== candidates.length ||
      candidates.some(row => !row.chunk_row_id || !row.canonical_chunk_id ||
        row.source_ref !== sourceRef || row.source_revision !== sourceRevision ||
        row.workspace_revision !== workspaceRevision || row.workspace_id !== workspaceId)) {
    throw new Error('PACKET_MEMBERSHIP_SCOPE_MISMATCH');
  }
  const bindingRows = await db.query(`SELECT canonical_source_ref, source_revision, workspace_revision,
      content_digest, binding_checksum, producer_revision, byte_length, repo_id
    FROM public.atlas_workspace_source_bindings
    WHERE canonical_source_ref = $1 AND workspace_revision = $2
    LIMIT 2 ${lock ? 'FOR SHARE' : ''}`, [sourceRef, workspaceRevision]);
  const binding = createSourceBindingResolverV1(() => bindingRows.rows)({ sourceRef, workspaceRevision });
  if (!binding || binding.sourceRevision !== sourceRevision || !binding.producerRevision ||
      !SHA256_DIGEST.test(binding.bindingChecksum) || !verifySourceBytesAgainstBindingV1(binding, sourceBytes).verified ||
      candidates.some(row => (row.binding_checksum != null && row.binding_checksum !== binding.bindingChecksum) ||
        (row.content_digest != null && row.content_digest.replace(/^sha256:/, '') !== sourceRevision.slice(7)))) {
    throw new Error('PACKET_SOURCE_BINDING_READBACK_MISMATCH');
  }
  const chunks = await db.query(`SELECT id::text, chunk_id, repo_id, source_ref, source_revision, workspace_revision,
      content, content_hash, lineage_binding_checksum, lineage_producer_revision
    FROM public.codebase_chunk_index WHERE id = ANY($1::uuid[]) ${lock ? 'FOR SHARE' : ''}`, [[...expected.keys()]]);
  if (chunks.rows.length !== expected.size || chunks.rows.some(row =>
    row.chunk_id !== expected.get(row.id)?.canonical_chunk_id ||
    (expected.get(row.id)?.chunk_content_hash != null && row.content_hash !== expected.get(row.id).chunk_content_hash) ||
    (row.repo_id != null && row.repo_id !== bindingRows.rows[0].repo_id) ||
    row.source_ref !== sourceRef || row.source_revision !== sourceRevision || row.workspace_revision !== workspaceRevision ||
    row.lineage_binding_checksum !== binding.bindingChecksum || row.lineage_producer_revision !== binding.producerRevision)) {
    throw new Error('PACKET_CHUNK_PHYSICAL_BINDING_MISMATCH');
  }
  if (chunks.rows.some(row => {
    const checksum = expected.get(row.id).chunk_preimage_checksum;
    return checksum != null && (typeof row.content !== 'string' ||
      checksum !== `sha256:${createHash('sha256').update(row.content).digest('hex')}`);
  })) {
    throw new Error('PACKET_CHUNK_PREIMAGE_MISMATCH');
  }
  const result = qualifyChunkLineageRowsV1({
    sourceBytes, sourceRef, sourceRevision,
    chunks: chunks.rows.map(row => ({ canonicalChunkId: row.chunk_id, content: row.content, contentVariantCount: 1 })),
  });
  if (result.qualifiedChunks.length !== expected.size) throw new Error('PACKET_CHUNK_SOURCE_BYTES_MISMATCH');
  return { bindingChecksum: binding.bindingChecksum, producerRevision: binding.producerRevision, members: result.qualifiedChunks };
}
