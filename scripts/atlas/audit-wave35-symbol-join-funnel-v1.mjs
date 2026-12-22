import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const python = process.argv.includes('--python');
const raw = readFileSync(python ? '.tmp/review/wave35-python-symbol-proposals-v1.json' : '.tmp/review/wave35-typescript-symbol-observations-v1.json');
const input = JSON.parse(raw);
const rows = input.results.flatMap(r => r.declarations.map(d => ({
  sourceRef: r.sourceRef, sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision,
  byteStart: d.byteStart, byteEnd: d.byteEnd, hash: d.sha256
})));
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  connectionTimeoutMillis: 5000, statement_timeout: 20000 });
const counts = { examined: rows.length, path: 0, source: 0, workspace: 0, span: 0, hash: 0, active: 0,
  sourceSpanIgnoringWorkspace: 0, sourceHashIgnoringWorkspace: 0 };
const workspaceStates = { null: 0, matching: 0, other: 0 };
const otherRevisions = new Set();
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (let i = 0; i < rows.length; i += 128) {
    const result = (await db.query(`SELECT x.ordinality::int n,
      bool_or(v.source_revision=x.j->>'sourceRevision') AS source_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision IS NULL) AS null_workspace,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision IS NOT NULL
        AND v.workspace_revision<>x.j->>'workspaceRevision') AS other_workspace,
      array_agg(DISTINCT v.workspace_revision) FILTER (WHERE v.source_revision=x.j->>'sourceRevision'
        AND v.workspace_revision IS NOT NULL) AS revisions,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.byte_start=(x.j->>'byteStart')::bigint
        AND v.byte_end=(x.j->>'byteEnd')::bigint) AS source_span_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.byte_start=(x.j->>'byteStart')::bigint
        AND v.byte_end=(x.j->>'byteEnd')::bigint AND v.declaration_hash IN
        (x.j->>'hash','sha256:'||(x.j->>'hash'))) AS source_hash_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision') AS workspace_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision'
        AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint) AS span_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision'
        AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint
        AND v.declaration_hash IN (x.j->>'hash','sha256:'||(x.j->>'hash'))) AS hash_ok,
      bool_or(v.source_revision=x.j->>'sourceRevision' AND v.workspace_revision=x.j->>'workspaceRevision'
        AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint
        AND v.declaration_hash IN (x.j->>'hash','sha256:'||(x.j->>'hash')) AND r.status='active') AS active_ok
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
      LEFT JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
      GROUP BY x.ordinality`, [JSON.stringify(rows.slice(i, i + 128))])).rows;
    counts.path += result.length;
    for (const r of result) for (const [key, column] of Object.entries({
      source: 'source_ok', workspace: 'workspace_ok', span: 'span_ok', hash: 'hash_ok', active: 'active_ok'
    })) if (r[column]) counts[key]++;
    for (const r of result) {
      if (r.source_span_ok) counts.sourceSpanIgnoringWorkspace++;
      if (r.source_hash_ok) counts.sourceHashIgnoringWorkspace++;
      for (const revision of r.revisions ?? []) otherRevisions.add(revision);
      if (r.workspace_ok) workspaceStates.matching++;
      else if (r.null_workspace) workspaceStates.null++;
      else if (r.other_workspace) workspaceStates.other++;
    }
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = { schema: 'atlas.wave35.symbol-join-funnel.v1', inputSha256: sha(raw), counts, workspaceStates,
  observedWorkspaceRevisions: [...otherRevisions].sort(),
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
writeFileSync(python ? '.tmp/review/wave35-python-symbol-join-funnel-v1.json' : '.tmp/review/wave35-symbol-join-funnel-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(counts));
