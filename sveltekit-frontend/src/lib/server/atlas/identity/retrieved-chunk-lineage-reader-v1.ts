import { pool } from '$lib/server/db/client.js';
import { qualifyEvidenceV2 } from './lineage-qualification-v2.js';
import { validateAdmittedSourceRevisionRowV1 } from './admitted-source-revision-resolver-v1.js';

export interface RetrievedChunkLineageRequestV1 {
  chunkRowId: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
}

/** Read only exact physical chunk identities through the existing lineage owner.
 * A retrieval packet key may be a chunk projection ID, so it is never used
 * as proof of canonical packet membership. */
export async function readRetrievedChunkLineageV1(
  requests: readonly RetrievedChunkLineageRequestV1[],
  repoId: string,
) {
  if (!repoId.trim() || requests.length > 256 ||
      requests.some(r => !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(r.chunkRowId) ||
        !r.sourceRef || !/^sha256:[a-f0-9]{64}$/.test(r.sourceRevision) ||
        !/^sha256:[a-f0-9]{64}$/.test(r.workspaceRevision)) ||
      new Set(requests.map(r => r.chunkRowId)).size !== requests.length) {
    throw new Error('RETRIEVED_CHUNK_LINEAGE_SCOPE_INVALID');
  }
  if (!requests.length) return [];
  const client = await pool.connect();
  let begun = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    begun = true;
    await client.query("SET LOCAL statement_timeout = '10s'");
    const result = await client.query<{
      chunk_row_id: string; canonical_chunk_id: string; source_ref: string;
      source_revision: string; workspace_revision: string; file_content_hash: string | null;
      packet_key: string; packet_source_ref: string; packet_source_revision: string;
      packet_workspace_revision: string; membership_status: string; revision_status: string;
      lineage_binding_checksum: string | null; lineage_producer_revision: string | null;
      packet_binding_checksum: string | null; source_binding_checksum: string;
      repo_id: string; canonical_source_ref: string; content_digest: string; binding_checksum: string;
      authorized_workspace_revision: string;
    }>(`
      SELECT c.id::text AS chunk_row_id, c.chunk_id AS canonical_chunk_id,
             c.source_ref, c.source_revision, c.workspace_revision, c.file_content_hash,
             p.packet_key, p.source_ref AS packet_source_ref, p.source_revision AS packet_source_revision,
             p.workspace_revision_key AS packet_workspace_revision, l.membership_status, l.revision_status,
             p.lineage_binding_checksum AS packet_binding_checksum, c.lineage_binding_checksum AS lineage_binding_checksum,
             b.binding_checksum AS source_binding_checksum,
             l.lineage_producer_revision,
             b.repo_id, b.canonical_source_ref, b.content_digest, b.binding_checksum,
             b.workspace_revision AS authorized_workspace_revision
      FROM public.codebase_chunk_index c
      JOIN unnest($1::uuid[], $3::text[]) AS requested(chunk_row_id, workspace_revision)
        ON requested.chunk_row_id = c.id
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id = c.id
        AND l.canonical_chunk_id = c.chunk_id AND l.source_ref = c.source_ref
        AND l.source_revision = c.source_revision AND l.revision_status = 'PROVEN'
      JOIN public.atlas_packets p ON p.packet_key = l.packet_key AND p.source_ref = c.source_ref
        AND p.source_revision = c.source_revision AND p.workspace_revision_key = c.workspace_revision
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id = $2
        AND b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision
        AND b.workspace_revision = requested.workspace_revision
      WHERE c.id = ANY($1::uuid[])
      LIMIT 1025
    `, [requests.map(r => r.chunkRowId), repoId, requests.map(r => r.workspaceRevision)]);
    if (result.rows.length > 1024) throw new Error('RETRIEVED_CHUNK_LINEAGE_LIMIT_EXCEEDED');
    return requests.map(request => {
      const matches = result.rows.filter(row => row.chunk_row_id === request.chunkRowId);
      if (matches.length !== 1) return { ...request, status: matches.length ? 'AMBIGUOUS' as const : 'MISSING' as const };
      const row = matches[0]!;
      if (row.source_ref !== request.sourceRef || row.source_revision !== request.sourceRevision ||
          row.authorized_workspace_revision !== request.workspaceRevision ||
          !['EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER'].includes(row.membership_status) ||
          !row.lineage_binding_checksum || row.packet_binding_checksum !== row.lineage_binding_checksum ||
          !row.lineage_producer_revision) {
        return { ...request, status: 'REJECTED' as const };
      }
      let binding;
      try {
        const admitted = validateAdmittedSourceRevisionRowV1({ ...row, workspace_revision: row.authorized_workspace_revision, binding_checksum: row.source_binding_checksum }, request);
        binding = { ...admitted, packetKey: row.packet_key };
      } catch {
        return { ...request, status: 'REJECTED' as const };
      }
      const qualification = qualifyEvidenceV2({
        expectedWorkspaceRevision: request.workspaceRevision, expectedMembershipStatus: row.membership_status,
        expectedChunkRowId: row.chunk_row_id, expectedCanonicalChunkId: row.canonical_chunk_id,
        sourceBinding: binding,
        packet: { packetKey: row.packet_key, sourceRef: row.packet_source_ref,
          sourceRevision: row.packet_source_revision, workspaceRevisionMirror: row.packet_workspace_revision },
        memberships: [{ packetKey: row.packet_key, sourceRef: row.source_ref, sourceRevision: row.source_revision,
          membershipStatus: row.membership_status, revisionStatus: row.revision_status,
          chunkRowId: row.chunk_row_id, canonicalChunkId: row.canonical_chunk_id,
          lineageProducerRevision: row.lineage_producer_revision, lineageBindingChecksum: row.lineage_binding_checksum }],
        indexedChunks: [{ id: row.chunk_row_id, canonicalChunkId: row.canonical_chunk_id, sourceRef: row.source_ref,
          fileContentHash: row.file_content_hash, sourceRevisionMirror: row.source_revision,
          workspaceRevisionMirror: row.workspace_revision, contentEmbeddingPresent: false,
          summaryTextPresent: false, summaryEmbeddingPresent: false, summaryEmbeddingAdmissionBound: false }],
      });
      if (qualification.chunkState !== 'CHUNK_REVISION_QUALIFIED') {
        return { ...request, status: 'REJECTED' as const, reason: qualification.chunkState };
      }
      return { ...request, status: 'CHUNK_REVISION_QUALIFIED' as const, packetKey: row.packet_key,
        canonicalChunkId: row.canonical_chunk_id, evidenceRefs: qualification.evidenceRefs };
    });
  } finally {
    try { if (begun) await client.query('ROLLBACK'); } finally { client.release(); }
  }
}
