import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const [input, expected, output] = process.argv.slice(2);
if (!input || !/^[a-f0-9]{64}$/.test(expected ?? '') || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('USAGE_INPUT_SHA_OUTPUT');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = readFileSync(input);
if (sha(bytes) !== expected) throw Error('INPUT_DIGEST_MISMATCH');
const inventory = JSON.parse(bytes).nonemptyWithoutCanonicalSemanticVector;
const old = inventory?.identityRows;
if (!Array.isArray(old) || old.length !== 10440 || new Set(old.map(r => r.sourceId)).size !== old.length) throw Error('HISTORICAL_COHORT_INVALID');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, query_timeout: 65000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '60000ms'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_SCOPE_INVALID');
  const rows = (await db.query(`SELECT c.id::text AS id, c.relative_path, c.source_ref, c.source_revision,
    c.workspace_revision, c.content_hash, c.file_content_hash,
    COALESCE(json_agg(json_build_object('representationId',e.representation_id,'modelRevision',e.model_revision,
      'inputSha256',e.input_sha256)) FILTER (WHERE e.source_id IS NOT NULL),'[]'::json) AS representations
    FROM public.codebase_chunk_index c LEFT JOIN public.codebase_chunk_eg2_embeddings e ON e.source_id=c.id
    WHERE c.id=ANY($1::uuid[]) GROUP BY c.id`, [old.map(r => r.sourceId)])).rows;
  await db.query('ROLLBACK');
  const byId = new Map(rows.map(r => [r.id, r]));
  const results = old.map(r => {
    const n = byId.get(r.sourceId);
    const matches = n && r.relativePath === n.relative_path && r.sourceRef === n.source_ref &&
      r.sourceRevision === n.source_revision && r.chunkContentHash === n.content_hash && r.wholeFileContentHash === n.file_content_hash;
    return { id: r.sourceId, identity: !n ? 'MISSING' : matches ? 'UNCHANGED' : 'CHANGED',
      workspaceBound: Boolean(n?.workspace_revision), representations: n?.representations ?? [] };
  });
  const summary = { historical: old.length, read: rows.length, unchanged: results.filter(r => r.identity === 'UNCHANGED').length,
    changed: results.filter(r => r.identity === 'CHANGED').length, missing: results.filter(r => r.identity === 'MISSING').length,
    workspaceBound: results.filter(r => r.workspaceBound).length, withEg2: results.filter(r => r.representations.length).length };
  const report = { schema: 'atlas.historical-eg2-cohort-readback.v1', inputSha256: expected, inventoryManifestSha256: inventory.manifestSha256,
    identity, summary, results, sourceBytesIndependentlyRead: false, canonicalAuthority: false, writesPerformed: false };
  writeFileSync(output, JSON.stringify(report), { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(readFileSync(output)), summary }));
} catch (error) { await db.query('ROLLBACK').catch(() => {}); throw error; }
finally { await db.end(); }
