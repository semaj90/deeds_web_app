import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const output = process.argv[2];
if (!output) throw new Error('OUTPUT_REQUIRED');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='60s'");
  const profile = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (profile.database !== 'legal_ai_db' || profile.read_only !== 'on') throw new Error('DB_PROFILE_MISMATCH');
  const columns = (await db.query(`SELECT table_name,column_name,data_type FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('atlas_ast_nodes','atlas_symbol_versions')
    AND column_name IN ('tree_node_id','upstream_node_id','source_revision','source_ref','source_ref_key',
      'workspace_revision','start_byte','end_byte','byte_start','byte_end','parser_revision','grammar_revision','qualified_symbol')
    ORDER BY table_name,ordinal_position`)).rows;
  const counts = (await db.query(`
    WITH pairs AS (
      SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key,
        p.metadata->'canonical_packet_admission'->>'packetRevision' AS packet_revision,
        sv.symbol_version_id, sv.upstream_node_id, sv.byte_start, sv.byte_end
      FROM public.atlas_packets p JOIN public.atlas_symbol_versions sv
        ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
        AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key
    )
    SELECT count(*) AS packet_symbol_pairs,
      count(*) FILTER (WHERE packet_revision ~ '^sha256:[a-f0-9]{64}$') AS stamped_pairs,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a WHERE a.source_revision=pairs.source_revision)) AS source_revision_candidates,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a WHERE a.source_revision=pairs.source_revision
        AND a.start_byte=pairs.byte_start AND a.end_byte=pairs.byte_end)) AS exact_span_candidates,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a WHERE a.tree_node_id=pairs.upstream_node_id)) AS node_id_matches,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a WHERE a.tree_node_id=pairs.upstream_node_id AND a.source_revision=pairs.source_revision)) AS revision_matches,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_ast_nodes a WHERE a.tree_node_id=pairs.upstream_node_id AND a.source_revision=pairs.source_revision
        AND a.start_byte<=pairs.byte_start AND a.end_byte>=pairs.byte_end)) AS contained_matches,
      count(*) FILTER (WHERE packet_revision ~ '^sha256:[a-f0-9]{64}$' AND EXISTS (
        SELECT 1 FROM public.atlas_ast_nodes a WHERE a.tree_node_id=pairs.upstream_node_id AND a.source_revision=pairs.source_revision
          AND a.start_byte<=pairs.byte_start AND a.end_byte>=pairs.byte_end)) AS stamped_contained_pairs
    FROM pairs
  `)).rows[0];
  const pairs = (await db.query(`SELECT p.source_ref,p.source_revision FROM public.atlas_packets p
    JOIN public.atlas_symbol_versions sv ON sv.packet_key=p.packet_key AND sv.source_ref=p.source_ref
      AND sv.source_revision=p.source_revision AND sv.workspace_revision=p.workspace_revision_key`)).rows;
  const paths = [...new Set(pairs.map(p => p.source_ref))];
  const nodes = (await db.query(`SELECT relative_path,source_revision FROM public.atlas_ast_nodes
    WHERE relative_path=ANY($1::text[])`, [paths])).rows;
  const formats = { path_candidates: 0, normalized_path_revision_candidates: 0 };
  const byPath = new Map();
  for (const n of nodes) byPath.set(n.relative_path, [...(byPath.get(n.relative_path) ?? []), n.source_revision]);
  for (const p of pairs) {
    const revisions = byPath.get(p.source_ref) ?? [];
    if (revisions.length) formats.path_candidates++;
    if (revisions.some(r => r?.replace(/^sha256:/, '') === p.source_revision?.replace(/^sha256:/, '')))
      formats.normalized_path_revision_candidates++;
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.packet-ast-join-coverage.v1', profile, counts, columns, formats,
    writesPerformed: false, productionAdmission: false, scope: 'EXACT_PACKET_SYMBOL_PAIRS' };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
