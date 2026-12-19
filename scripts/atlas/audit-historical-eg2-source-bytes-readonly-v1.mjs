import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';

const [input, expected, output] = process.argv.slice(2);
if (!input || !/^[a-f0-9]{64}$/.test(expected ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_SHA_OUTPUT');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync(input);
if (sha(raw) !== expected) throw Error('INPUT_DIGEST_MISMATCH');
const inventory = JSON.parse(raw).nonemptyWithoutCanonicalSemanticVector;
const ids = inventory?.identityRows?.map(r => r.sourceId);
if (!ids || ids.length !== 10440 || new Set(ids).size !== ids.length) throw Error('COHORT_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, query_timeout: 65000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '60000ms'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_SCOPE_INVALID');
  const rows = (await db.query(`SELECT id::text, relative_path, source_ref, source_revision, workspace_revision,
    content_hash, file_content_hash, content FROM public.codebase_chunk_index WHERE id=ANY($1::uuid[])`, [ids])).rows;
  await db.query('ROLLBACK');
  const root = realpathSync(REPO_ROOT), files = new Map(), results = [];
  for (const row of rows) {
    let file = files.get(row.relative_path);
    if (!file) {
      try {
        const target = realpathSync(resolve(root, row.relative_path));
        const rel = relative(root, target);
        if (rel.startsWith('..') || isAbsolute(rel)) throw Error('OUTSIDE_ROOT');
        const bytes = readFileSync(target);
        file = { bytes, digest: sha(bytes) };
      } catch { file = { unreadable: true }; }
      files.set(row.relative_path, file);
    }
    if (file.unreadable) { results.push({ id: row.id, status: 'SOURCE_UNREADABLE_OR_OUTSIDE_ROOT' }); continue; }
    const span = qualifyChunkSourceSpanV1({ sourceBytes: file.bytes, chunkContent: row.content, sourceRef: row.relative_path });
    results.push({ id: row.id, status: span.status, reason: span.reason ?? null,
      sourceRefMatches: row.source_ref === row.relative_path,
      wholeFileHashMatches: String(row.file_content_hash ?? '').replace(/^sha256:/i, '').toLowerCase() === file.digest,
      sourceRevisionMatches: row.source_revision === `sha256:${file.digest}`, workspaceBound: Boolean(row.workspace_revision) });
  }
  const statusCounts = {};
  for (const row of results) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
  const summary = { requested: ids.length, read: rows.length, uniqueFiles: files.size, statusCounts,
    exactFileAndSpan: results.filter(r => r.status === 'BYTE_MATCH_NOT_ADMITTED' && r.sourceRefMatches && r.wholeFileHashMatches && r.sourceRevisionMatches).length,
    workspaceBound: results.filter(r => r.workspaceBound).length };
  const report = { schema: 'atlas.historical-eg2-source-byte-screen.v1', inputSha256: expected,
    inventoryManifestSha256: inventory.manifestSha256, identity, summary, results,
    sourceScope: 'LIVE_FILES_READ_INDIVIDUALLY', canonicalAuthority: false, writesPerformed: false };
  const data = JSON.stringify(report);
  writeFileSync(output, data, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(data), summary }));
} catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
finally { await db.end(); }
