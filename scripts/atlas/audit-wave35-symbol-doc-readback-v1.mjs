import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const path = process.argv[2];
if (!path) throw Error('USAGE: node audit-wave35-symbol-doc-readback-v1.mjs <cohort.json>');
const bytes = readFileSync(path);
const cohort = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
if (cohort.schema !== 'atlas.rank-lineage-cohort.v1' || cohort.rows.length > 256) throw Error('COHORT_INVALID');
const refs = cohort.rows.map(r => r.source_ref);
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const result = await db.query(`SELECT v.symbol_version_id, v.stable_symbol_id, v.source_ref,
      v.source_revision, v.workspace_revision, v.byte_start, v.byte_end, v.declaration_hash
    FROM public.atlas_symbol_versions v
    JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id AND r.status='active'
    WHERE v.source_ref=ANY($1::text[]) AND v.workspace_revision=$2
    ORDER BY v.symbol_version_id LIMIT 257`, [refs, cohort.workspace]);
  await db.query('ROLLBACK');
  if (result.rows.length > 256) throw Error('SYMBOL_READBACK_BOUND_EXCEEDED');
  const sha = data => createHash('sha256').update(data).digest('hex');
  console.log(JSON.stringify({ schema: 'atlas.wave35-symbol-doc-readback.v1', readOnly: true,
    cohortSha256: sha(bytes), workspace: cohort.workspace, sourceCount: refs.length,
    activeSymbolVersionRows: result.rows.length,
    symbolIdentitySetSha256: sha(JSON.stringify(result.rows)), rows: result.rows,
    status: result.rows.length ? 'DOCUMENT_LINKS_AND_BYTES_REQUIRE_VERIFICATION' : 'NO_ACTIVE_SYMBOL_VERSION_IN_COHORT',
    canonicalAuthority: false, writesPerformed: false }, null, 2));
} finally { await db.end(); }
