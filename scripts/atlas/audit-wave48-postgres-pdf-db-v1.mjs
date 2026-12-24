import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const base = '.tmp/review/wave48-postgresql-local-index-v1';
const receipt = JSON.parse(readFileSync(base+'/receipt.json'));
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, statement_timeout:15000});
await db.connect();
let pages, chunks, version;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  version = (await db.query('SHOW server_version')).rows[0].server_version;
  pages = (await db.query(`SELECT id,url,product_version,content_hash,evidence_revision
    FROM public.atlas_external_doc_pages WHERE content_hash=$1 OR url ILIKE '%postgresql_18_A4.pdf%'
    LIMIT 1000`,[receipt.sourceSha256])).rows;
  chunks = pages.length ? (await db.query(`SELECT count(*)::int total,
    count(content_embedding)::int embedded, count(*) FILTER (WHERE cardinality(symbols)>0)::int symbols
    FROM public.atlas_external_doc_chunks WHERE page_id=ANY($1::uuid[])`,[pages.map(p=>p.id)])).rows[0] :
    {total:0,embedded:0,symbols:0};
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = {schema:'atlas.wave48.postgres-pdf-db-readback.v1',sourceSha256:receipt.sourceSha256,
  databaseVersion:version,matchingPages:pages.length,chunks,scope:'EXACT_PDF_HASH_OR_FILENAME',
  databaseMode:'READ_ONLY',canonicalAuthority:false,productionAdmission:false,databaseWrites:false};
writeFileSync(base+'/db-readback-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({version,matchingPages:pages.length,chunks}));
