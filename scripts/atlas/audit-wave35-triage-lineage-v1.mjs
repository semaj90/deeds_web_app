import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-triage-source-graph-v1.json');
const source = JSON.parse(raw);
if (source.sources.length > 8 || source.matchedCurrentChunks.length > 512) throw Error('SCOPE_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const identity = (await db.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const refs = source.sources.map(s => s.path);
  const bindings = (await db.query(`SELECT repo_id,canonical_source_ref,workspace_revision,source_revision,
    content_digest,binding_checksum,producer_revision,byte_length FROM public.atlas_workspace_source_bindings
    WHERE repo_id='deeds-web-app' AND canonical_source_ref=ANY($1::text[]) ORDER BY canonical_source_ref,workspace_revision LIMIT 513`, [refs])).rows;
  if (bindings.length > 512) throw Error('BINDING_SCOPE_LIMIT');
  const ids = source.matchedCurrentChunks.map(c => c.id);
  const members = (await db.query(`SELECT l.chunk_row_id::text,l.packet_key,l.canonical_chunk_id,l.source_ref,l.source_revision,
    l.membership_status,l.revision_status,l.lineage_producer_revision,p.workspace_revision_key,p.lineage_binding_checksum
    FROM public.atlas_packet_chunk_lineage l JOIN public.atlas_packets p ON p.packet_key=l.packet_key
    WHERE l.chunk_row_id=ANY($1::uuid[]) ORDER BY l.chunk_row_id,l.packet_key LIMIT 1025`, [ids])).rows;
  if (members.length > 1024) throw Error('MEMBERSHIP_SCOPE_LIMIT');
  const matches = bindings.filter(b => source.sources.some(s => s.path === b.canonical_source_ref && s.revision === b.source_revision &&
    String(b.content_digest).replace(/^sha256:/,'') === s.revision.slice(7)) && b.binding_checksum && b.producer_revision);
  const rows = source.matchedCurrentChunks.map(c => ({ ...c,
    matchingSourceBindings: matches.filter(b => b.canonical_source_ref === c.source_ref && b.source_revision === c.source_revision).length,
    matchingWorkspaceBindings: matches.filter(b => b.canonical_source_ref === c.source_ref && b.source_revision === c.source_revision && b.workspace_revision === c.workspace_revision).length,
    recordedMemberships: members.filter(m => m.chunk_row_id === c.id && m.canonical_chunk_id === c.chunk_id && m.source_ref === c.source_ref && m.source_revision === c.source_revision).length }));
  const report = { schema: 'atlas.wave35.triage-lineage.v1', inputSha256: sha(raw), bindings, rows,
    counts: { chunks: rows.length, sourceBindings: matches.length, workspaceBoundChunks: rows.filter(r => r.matchingWorkspaceBindings === 1).length,
      membershipCandidates: rows.filter(r => r.recordedMemberships === 1).length, nullWorkspace: rows.filter(r => !r.workspace_revision).length },
    canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
  const bytes = JSON.stringify(report, null, 2) + '\n';
  writeFileSync('.tmp/review/wave35-triage-lineage-v1.json', bytes);
  console.log(JSON.stringify({ ...report.counts, sha256: sha(bytes) }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
