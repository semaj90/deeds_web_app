import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { qualifyNormalizedLineEndingSpanV1 } from './lib/chunk-source-span-v1.mjs';

const [cohortPath, output] = process.argv.slice(2);
if (!cohortPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('INVALID_ARGUMENTS');
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(cohortPath), cohort = JSON.parse(raw);
const selected = cohort.files.slice(0, 8);
const refs = selected.map(f => f.sourceRef);
if (!selected.length || new Set(selected.map(f => f.sourceRef)).size !== selected.length) throw new Error('INVALID_COHORT');
for (const f of selected) if ('sha256:' + sha(readFileSync(f.sourceRef)) !== f.sourceRevision)
  throw new Error('SOURCE_REVISION_MISMATCH');
const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on', connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='20s'");
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const rows = (await db.query(`SELECT relative_path, source_ref, source_revision, workspace_revision,
      file_content_hash, content FROM public.codebase_chunk_index
    WHERE relative_path=ANY($1::text[])`, [refs])).rows;
  const revisions = new Map(selected.map(f => [f.sourceRef, f.sourceRevision]));
  const current = rows.filter(r => r.source_revision === revisions.get(r.relative_path));
  const covered = new Set(current.map(r => r.relative_path));
  const lineage = selected.map(file => {
    const source = readFileSync(file.sourceRef);
    const candidates = rows.filter(r => r.relative_path === file.sourceRef);
    const classifications = {};
    for (const row of candidates) {
      const span = qualifyNormalizedLineEndingSpanV1({ sourceBytes: source, chunkContent: row.content, sourceRef: file.sourceRef });
      const hash = String(row.file_content_hash ?? '').replace(/^sha256:/, '');
      const reason = row.source_ref !== file.sourceRef ? 'SOURCE_REF_MISMATCH'
        : row.source_revision !== file.sourceRevision ? 'SOURCE_REVISION_MISMATCH'
        : hash !== file.sourceRevision.slice(7) ? 'FILE_HASH_MISMATCH'
        : span.status !== 'BYTE_MATCH_NOT_ADMITTED' ? 'SOURCE_SPAN_UNPROVEN'
        : row.workspace_revision !== cohort.workspaceRevision ? 'SOURCE_BYTES_MATCH_OTHER_WORKSPACE'
        : 'SOURCE_AND_WORKSPACE_MATCH';
      classifications[reason] = (classifications[reason] ?? 0) + 1;
    }
    return { sourceRef: file.sourceRef, rows: candidates.length, classifications };
  });
  const results = [];
  for (const file of selected) {
    const query = basename(file.sourceRef, '.svelte');
    const start = performance.now();
    const hits = (await db.query(`SELECT id::text id, relative_path, source_revision, paradedb.score(id)::double precision score
      FROM public.codebase_chunk_index WHERE content @@@ $1 AND relative_path=ANY($2::text[])
        AND (relative_path, source_revision) IN (SELECT * FROM unnest($2::text[], $3::text[]))
      ORDER BY score DESC, id LIMIT 100`, [query, refs, selected.map(f => f.sourceRevision)])).rows;
    const ranked = [...new Set(hits.filter(r => r.source_revision === revisions.get(r.relative_path))
      .map(r => r.relative_path))];
    const rank = ranked.indexOf(file.sourceRef);
    results.push({ query, sourceRef: file.sourceRef, sourceRank: rank < 0 ? null : rank + 1,
      returned: hits.length, qualifiedHits: hits.filter(r => r.source_revision === revisions.get(r.relative_path)).length,
      elapsedMs: performance.now() - start });
  }
  await db.query('ROLLBACK');
  const bytes = JSON.stringify({ schema: 'atlas.pgsearch-svelte-source-lookup.v1', identity,
    cohortSha256: sha(raw), workspaceRevision: cohort.workspaceRevision, selectedFiles: selected.length,
    matchingRows: rows.length, sourceRevisionMatchingRows: current.length, sourceRevisionMatchingFiles: covered.size, lineage, results,
    writesPerformed: false, productionAdmission: false,
    limitations: ['Filename-derived source lookup is biased and lacks reviewed relevance labels.',
      'Only exact source revision rows are scored for source lookup. Workspace and embedding admission remain separate.'] }, null, 2);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(bytes), matchingRows: rows.length,
    revisionQualifiedRows: current.length, qualifiedFiles: covered.size, queries: results.length }));
} finally {
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
}
