import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const workspace = process.argv[2], repo = process.argv[3];
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('WORKSPACE_AND_REPO_REQUIRED');
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
const proposals = [], rejected = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result = await db.query(`WITH packets AS MATERIALIZED (
    SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,p.workspace_id,
      p.content_hash,p.lineage_binding_checksum FROM public.atlas_packets p
    WHERE p.workspace_revision_key=$1 AND EXISTS (SELECT 1 FROM public.codebase_chunk_index c
      JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=c.source_ref
        AND b.source_revision=c.source_revision AND b.workspace_revision=c.workspace_revision AND b.repo_id=$2
      WHERE c.source_ref=p.source_ref AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
        AND c.lineage_binding_checksum=p.lineage_binding_checksum AND b.binding_checksum IS NOT NULL)
      AND NOT EXISTS
      (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    ORDER BY p.packet_key LIMIT 64
  ) SELECT p.*, c.id AS chunk_row_id,c.chunk_id,c.content,c.content_hash AS chunk_hash,
    c.lineage_binding_checksum AS chunk_binding,c.representation_revision,
    b.binding_checksum,b.content_digest,b.producer_revision
    FROM packets p LEFT JOIN public.codebase_chunk_index c ON c.source_ref=p.source_ref
      AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
      AND c.lineage_binding_checksum=p.lineage_binding_checksum
    LEFT JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=p.source_ref
      AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key AND b.repo_id=$2
    ORDER BY p.packet_key,c.chunk_id LIMIT 513`, [workspace,repo]);
  if (result.rows.length > 512) throw Error('PACKET_MEMBERSHIP_BOUND_EXCEEDED');
  const groups = Map.groupBy(result.rows, r => r.packet_key);
  for (const [packetKey, members] of groups) {
    if (proposals.length === 8) break;
    const first = members[0];
    try {
      if (!first.workspace_id || !first.binding_checksum || !first.producer_revision ||
          first.content_digest?.replace(/^sha256:/,'') !== first.source_revision?.replace(/^sha256:/,'') || !first.lineage_binding_checksum ||
          members.some(r => !r.chunk_row_id || r.chunk_binding !== first.lineage_binding_checksum)) throw Error('IDENTITY_BINDING_MISSING');
      const root = realpathSync(REPO_ROOT), path = realpathSync(resolve(root, first.source_ref));
      const rel = relative(root,path);
      if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_REPO');
      const sourceBytes = readFileSync(path);
      if (sha(sourceBytes) !== first.source_revision) throw Error('SOURCE_DRIFTED');
      for (const r of members) {
        const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes, chunkContent:r.content, sourceRef:r.source_ref });
        if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || !verifyNormalizedLineEndingSpanReadbackV1({
          descriptor:span,sourceBytes,chunkBytes:Buffer.from(r.content),expectedSourceRef:r.source_ref,
          expectedSourceRevision:r.source_revision }).verified) throw Error('SOURCE_SPAN_UNVERIFIED:' + r.chunk_row_id + ':' + (span.reason ?? span.status));
      }
      // This is a review proposal, not authority to assign canonical PROVEN status.
      proposals.push({ packetKey, expectedOldMembershipCount:0, expectedPacketHash:first.content_hash,
        sourceRef:first.source_ref, sourceRevision:first.source_revision, workspaceRevision:workspace,
        workspaceBindingChecksum:first.binding_checksum, lineageBindingChecksum:first.lineage_binding_checksum,
        members:members.map(r => ({ chunkRowId:r.chunk_row_id, canonicalChunkId:r.chunk_id,
          expectedContentHash:r.chunk_hash, representationRevision:r.representation_revision })),
        requiresCanonicalProducerValidation:true });
    } catch (e) { rejected.push({ packetKey, reason:e.code ?? e.message }); }
  }
  await db.query('ROLLBACK');
  const selected = proposals.slice(0,8);
  console.log(JSON.stringify({ schema:'atlas.wave35-lineage-cas-proposal.v1', mode:'PROPOSAL_ONLY', workspace, repo,
    proposals:selected, rejected, proposalChecksum:sha(JSON.stringify(selected)),
    expectedNew:'Canonical packet materializer must validate complete membership and derive producer fields before apply',
    writesPerformed:false, canonicalAuthority:false, productionAdmission:false, trainingEligible:false },null,2));
} finally { await db.end(); }
