import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = s => createHash('sha256').update(s).digest('hex');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const rows = (await db.query(`SELECT c.chunk_id,c.text,c.chunk_checksum,c.evidence_revision,
    c.symbols,c.api_signatures,c.content_embedding IS NOT NULL AS embedding_present,
    p.url,p.product,p.product_version,p.evidence_revision AS page_revision,p.content_hash AS page_hash
    FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON p.id=c.page_id
    ORDER BY c.chunk_id LIMIT 10001`)).rows;
  if (rows.length > 10000 || new Set(rows.map(r => r.chunk_id)).size !== rows.length) throw Error('DOC_SCOPE_INVALID');
  const qualified = rows.filter(r => sha(r.text) === r.chunk_checksum.replace(/^sha256:/, ''));
  const body = { schema: 'atlas.wave35.external-doc-export.v1', rows: qualified, rejected: rows.length - qualified.length,
    canonicalAuthority: false, productionAdmission: false };
  writeFileSync('.tmp/review/wave35-external-doc-source-v1.json', JSON.stringify({ ...body, checksum: sha(JSON.stringify(body)) }) + '\n');
  console.log(JSON.stringify({ rows: rows.length, verified: qualified.length, rejected: body.rejected }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
