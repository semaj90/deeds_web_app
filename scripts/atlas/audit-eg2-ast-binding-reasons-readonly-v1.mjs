#!/usr/bin/env node
/**
 * Read-only census: why each EG2 chunk vector does or does not bind to an AST declaration.
 * One REPEATABLE READ READ ONLY transaction, rolled back. Screening only: line overlap on the
 * same path and file revision is not an admitted chunk-to-symbol binding.
 * Writes one new report file (refuses to overwrite). No database writes.
 *
 * Usage: node scripts/atlas/audit-eg2-ast-binding-reasons-readonly-v1.mjs <output.json>
 */
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const REPRESENTATION = 'semantic_768_eg2_trt_rtx_v1';
const output = process.argv[2];
if (!output) throw new Error('USAGE: <output.json>');

const BUCKETS_SQL = `
with e as materialized (
  select g.source_id, c.id as chunk_id, lower(c.relative_path) as p, c.source_revision as r,
         c.line_start as s, c.line_end as t,
         coalesce(lower(substring(c.relative_path from '\\.([A-Za-z0-9]+)$')), '(none)') as ext
  from codebase_chunk_eg2_embeddings g
  left join codebase_chunk_index c on c.id = g.source_id
  where g.representation_id = $1
),
a as materialized (
  select lower(relative_path) as p, source_revision as r, node_kind as k, line_start as s, line_end as t
  from atlas_ast_nodes where superseded_by is null
),
ap as (select p, bool_or(k not in ('file','heading')) as has_decl from a group by p),
ar as (select p, r, bool_or(k not in ('file','heading')) as has_decl from a where r is not null group by p, r),
ov as (
  select distinct e.source_id from e join a on a.p = e.p and a.r = e.r
  where a.k not in ('file','heading') and a.s <= e.t and a.t >= e.s
)
select e.ext,
  case
    when e.chunk_id is null then '01_chunk_missing'
    when e.r is null then '02_chunk_no_source_revision'
    when ap.p is null then '03_path_not_in_ast'
    when ar.p is null then '04_ast_is_a_different_file_revision'
    when not ar.has_decl then '05_no_declaration_nodes'
    when e.s is null or e.t is null then '06_chunk_no_line_range'
    when ov.source_id is null then '07_no_line_overlap'
    else '08_overlaps_declaration'
  end as bucket,
  count(*)::int as rows
from e
left join ap on ap.p = e.p
left join ar on ar.p = e.p and ar.r = e.r
left join ov on ov.source_id = e.source_id
group by 1, 2`;

const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '300s'");
  const { rows } = await client.query(BUCKETS_SQL, [REPRESENTATION]);
  const repo = await client.query(
    'select repo_id::text as repo_id, count(*)::int as rows from atlas_ast_nodes group by 1 order by 2 desc limit 5'
  );
  await client.query('ROLLBACK');

  const byBucket = {};
  const byExtension = {};
  for (const { ext, bucket, rows: n } of rows) {
    byBucket[bucket] = (byBucket[bucket] ?? 0) + n;
    (byExtension[ext] ??= {})[bucket] = n;
  }
  const report = {
    schema: 'atlas.eg2-ast-binding-reasons.v1',
    generatedAt: new Date().toISOString(),
    representationId: REPRESENTATION,
    total: rows.reduce((sum, row) => sum + row.rows, 0),
    byBucket: Object.fromEntries(Object.entries(byBucket).sort()),
    byExtension,
    astRepoIds: repo.rows,
    screeningOnly: true,
    canonicalAuthority: false,
    writesPerformed: false,
  };
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  const code = Object.fromEntries(['ts', 'svelte', 'js', 'mjs', 'mts', 'py', 'go'].map((x) => [x, byExtension[x] ?? {}]));
  console.log(JSON.stringify({ total: report.total, byBucket: report.byBucket, astRepoIds: report.astRepoIds, code }, null, 1));
} finally {
  await client.end();
}
