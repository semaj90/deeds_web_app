import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';

const workspace = process.argv[2], repo = process.argv[3];
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('WORKSPACE_AND_REPO_REQUIRED');
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 20000 });
const proposals = [], rejected = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  // Bound complete packet memberships before fetching content. Small packets
  // avoid the historical first-packet fanout exhausting the canary budget.
  const rows = (await db.query(`WITH eligible AS MATERIALIZED (
    SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key,
      p.workspace_id, p.content_hash, p.lineage_binding_checksum
    FROM public.atlas_packets p
    WHERE p.workspace_revision_key=$1 AND NOT EXISTS (
      SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
      WHERE b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
        AND b.workspace_revision=p.workspace_revision_key AND b.repo_id=$2 AND b.binding_checksum IS NOT NULL)
  ), bounded AS MATERIALIZED (
    SELECT p.packet_key FROM eligible p JOIN public.codebase_chunk_index c
      ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision
        AND c.workspace_revision=p.workspace_revision_key AND c.lineage_binding_checksum=p.lineage_binding_checksum
    GROUP BY p.packet_key HAVING count(*) BETWEEN 1 AND 64
    ORDER BY count(*),p.packet_key LIMIT 128
  )
  SELECT p.*, c.id AS chunk_row_id,c.chunk_id,c.content,c.content_hash AS chunk_hash,
    c.representation_revision,b.binding_checksum,b.content_digest,b.producer_revision
  FROM bounded k JOIN eligible p USING(packet_key)
  JOIN public.codebase_chunk_index c ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision
    AND c.workspace_revision=p.workspace_revision_key AND c.lineage_binding_checksum=p.lineage_binding_checksum
  JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=p.source_ref
    AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key AND b.repo_id=$2
  ORDER BY p.packet_key,c.chunk_id LIMIT 1025`, [workspace, repo])).rows;
  if (rows.length > 1024) throw Error('MEMBERSHIP_BOUND');
  const root = realpathSync(REPO_ROOT);
  for (const [packetKey, members] of Map.groupBy(rows, r => r.packet_key)) {
    if (proposals.length === 8) break;
    const p = members[0];
    try {
      if (!p.workspace_id || !p.binding_checksum || !p.producer_revision || !p.lineage_binding_checksum ||
          p.content_digest?.replace(/^sha256:/, '') !== p.source_revision?.replace(/^sha256:/, '') ||
          new Set(members.map(m => m.chunk_row_id)).size !== members.length) throw Error('BINDING_INVALID');
      if (!p.source_ref || p.source_ref.includes('\\') || p.source_ref.split('/').includes('..') ||
          p.source_ref.startsWith('/') || /^[A-Za-z]:/.test(p.source_ref)) throw Error('PATH_INVALID');
      const matches = [];
      for (const prefix of ['', 'sveltekit-frontend']) {
        try {
          const path = realpathSync(resolve(root, prefix, p.source_ref)), rel = relative(root, path);
          if (rel.startsWith('..') || isAbsolute(rel)) continue;
          const bytes = readFileSync(path);
          if (sha(bytes) === p.source_revision && !matches.some(m => m.path === path)) matches.push({ path, bytes });
        } catch { /* Candidate path may not exist. */ }
      }
      if (matches.length !== 1) throw Error('SOURCE_REVISION_NOT_UNIQUELY_RESOLVED');
      const { bytes, path } = matches[0];
      const verified = members.map(m => {
        const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: bytes, chunkContent: m.content, sourceRef: p.source_ref });
        if (!verifyNormalizedLineEndingSpanReadbackV1({ descriptor: span, sourceBytes: bytes,
          chunkBytes: Buffer.from(m.content), expectedSourceRef: p.source_ref,
          expectedSourceRevision: p.source_revision }).verified) throw Error('CHUNK_SOURCE_MISMATCH');
        return { chunkRowId: m.chunk_row_id, canonicalChunkId: m.chunk_id, expectedContentHash: m.chunk_hash,
          representationRevision: m.representation_revision, span };
      });
      proposals.push({ packetKey, expectedOldMembershipCount: 0, expectedPacketHash: p.content_hash,
        sourceRef: p.source_ref, sourcePath: relative(root, path).replaceAll('\\', '/'),
        sourceRevision: p.source_revision, workspaceRevision: workspace, workspaceBindingChecksum: p.binding_checksum,
        lineageBindingChecksum: p.lineage_binding_checksum, members: verified, requiresCanonicalProducerValidation: true });
    } catch (e) { rejected.push({ packetKey, reason: e.message }); }
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.exact-lineage-canaries.v2', mode: 'PROPOSAL_ONLY', workspace, repo,
    proposals, rejected, proposalChecksum: sha(JSON.stringify(proposals)), scannedPackets: proposals.length + rejected.length,
    expectedNew: 'Canonical materializer validation and separate approval required', writesPerformed: false,
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
  const output = process.argv[4] ?? '.tmp/review/wave35-exact-lineage-canaries-v2.json';
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ proposals: proposals.length, rejected: rejected.length, checksum: report.proposalChecksum }));
} finally { await db.end(); }
