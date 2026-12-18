import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const [input, output, evidencePath] = process.argv.slice(2);
if (!input || !output || !evidencePath) throw new Error('INPUT_OUTPUT_EVIDENCE_REQUIRED');
const out = resolve(output), rel = relative(resolve('.tmp/review'), out);
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const hash = b => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(input), report = JSON.parse(bytes), evidenceBytes = readFileSync(evidencePath);
if (report.schema !== 'atlas.file-semantic-symbol-probe.v1') throw new Error('INPUT_INVALID');
const evidence = new Map(evidenceBytes.toString().trim().split(/\r?\n/).map(s => {
  const r = JSON.parse(s); return [r.sourceRef, r];
}));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=20000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('DATABASE_SCOPE_INVALID');
  const results = [];
  for (const row of report.observations) {
    const e = evidence.get(row.sourceRef);
    if (!e?.verified || e.sourceRevision !== row.sourceRevision) throw new Error('SOURCE_EVIDENCE_MISMATCH');
    const counts = (await db.query(`SELECT
      (SELECT count(*)::int FROM public.atlas_symbol_versions WHERE source_ref=$1) source_versions,
      (SELECT count(*)::int FROM public.atlas_symbol_versions WHERE source_ref=$1 AND source_revision=$2) revision_versions,
      (SELECT count(*)::int FROM public.atlas_symbol_versions WHERE source_ref=$1 AND source_revision=$2
        AND workspace_revision=$3) workspace_versions,
      (SELECT count(*)::int FROM public.atlas_symbol_versions WHERE source_ref=$1 AND source_revision=$2
        AND workspace_revision=$3 AND byte_start=$4 AND byte_end=$5) exact_spans,
      (SELECT array_agg(DISTINCT workspace_revision) FROM public.atlas_symbol_versions
        WHERE source_ref=$1 AND source_revision=$2) observed_workspaces,
      (SELECT count(*)::int FROM public.atlas_symbol_versions WHERE source_ref=$1 AND source_revision=$2
        AND byte_start=$4 AND byte_end=$5) historical_exact_spans,
      (SELECT count(*)::int FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
        AND canonical_source_ref=$1 AND source_revision=$2 AND workspace_revision=$3) target_source_bindings,
      (SELECT count(*)::int FROM public.atlas_packet_chunk_lineage WHERE chunk_row_id=$6::uuid
        AND source_ref=$1 AND source_revision=$2 AND revision_status='PROVEN') proven_chunk_lineage,
      (SELECT count(*)::int FROM public.atlas_packets p JOIN public.atlas_packet_chunk_lineage l
        ON l.packet_key=p.packet_key AND l.source_ref=p.source_ref AND l.source_revision=p.source_revision
        WHERE p.source_ref=$1 AND p.source_revision=$2 AND p.workspace_revision_key=$3
        AND l.chunk_row_id=$6::uuid AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')) current_packet_membership`,
      [row.sourceRef,row.sourceRevision,e.workspaceRevision,row.startByte,row.endByte,e.chunkRowId])).rows[0];
    const matches = (await db.query(`SELECT v.symbol_version_id,v.stable_symbol_id,v.qualified_name,
      v.byte_start,v.byte_end,p.packet_key,c.chunk_id
      FROM public.atlas_symbol_versions v
      JOIN public.atlas_packets p ON p.packet_key=v.packet_key AND p.source_ref=v.source_ref
        AND p.source_revision=v.source_revision AND p.workspace_revision_key=v.workspace_revision
      JOIN public.atlas_packet_chunk_lineage l ON l.packet_key=p.packet_key
        AND l.source_ref=p.source_ref AND l.source_revision=p.source_revision
        AND l.revision_status='PROVEN' AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
      JOIN public.codebase_chunk_index c ON c.id=l.chunk_row_id AND c.chunk_id=l.canonical_chunk_id
        AND c.source_ref=p.source_ref AND c.source_revision=p.source_revision
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
        AND b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
        AND b.workspace_revision=p.workspace_revision_key
      WHERE v.source_ref=$1 AND v.source_revision=$2 AND v.workspace_revision=$3
        AND v.byte_start=$4 AND v.byte_end=$5 AND c.id=$6::uuid
        AND v.qualified_name=$7
      LIMIT 2`, [row.sourceRef, row.sourceRevision, e.workspaceRevision, row.startByte, row.endByte, e.chunkRowId, row.symbolName])).rows;
    results.push({ sourceRef: row.sourceRef, startByte: row.startByte, endByte: row.endByte, counts,
      status: matches.length === 1 ? 'EXACT_REGISTRY_JOIN' : matches.length ? 'AMBIGUOUS' : 'MISSING',
      symbolVersionId: matches.length === 1 ? matches[0].symbol_version_id : null,
      chunkId: matches.length === 1 ? matches[0].chunk_id : null });
  }
  await db.query('ROLLBACK');
  const result = { schema: 'atlas.file-symbol-chunk-readback.v1', authority: 'PROPOSAL_ONLY',
    inputSha256: hash(bytes), evidenceSha256: hash(evidenceBytes), identity, results,
    writesPerformed: false, aceAdmission: false };
  writeFileSync(out, JSON.stringify(result, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ checked: results.length, exact: results.filter(r => r.status === 'EXACT_REGISTRY_JOIN').length }));
} catch (error) {
  try { await db.query('ROLLBACK'); } catch {}
  throw error;
} finally { await db.end(); }
