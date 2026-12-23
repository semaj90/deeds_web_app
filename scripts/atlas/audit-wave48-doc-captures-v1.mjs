import pg from 'pg';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const dir = realpathSync('.okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d');
const raw = readFileSync(path.join(dir,'manifest.json')), manifest = JSON.parse(raw);
const receipt = JSON.parse(readFileSync(path.join(dir,'receipt.json')));
if (receipt.manifestSha256 !== 'sha256:' + sha(raw)) throw Error('MANIFEST_DIGEST');
const pages = new Map();
for (const page of manifest.pages) {
  const file = realpathSync(path.resolve(dir,page.artifactRefs.normalizedText));
  if (!file.startsWith(dir + path.sep)) throw Error('CAPTURE_SCOPE');
  const bytes = readFileSync(file);
  if ('sha256:' + sha(bytes) !== page.normalizedTextSha256 || bytes.length !== page.normalizedByteLength)
    throw Error('CAPTURE_DIGEST');
  if (pages.has(page.canonicalUrl)) throw Error('DUPLICATE_URL');
  pages.set(page.canonicalUrl,{page,bytes});
}
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),connectionTimeoutMillis:5000,statement_timeout:15000});
const results = [];
let related = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  related = (await db.query(`SELECT p.product,p.product_version,p.url,p.content_hash,
    count(c.id)::int chunks, count(c.content_embedding)::int embedded
    FROM public.atlas_external_doc_pages p LEFT JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id
    WHERE p.url ILIKE '%dspy%' OR p.product ILIKE '%dspy%'
    GROUP BY p.id,p.product,p.product_version,p.url,p.content_hash ORDER BY p.url LIMIT 500`)).rows;
  const records = (await db.query(`SELECT p.url,p.product_version,p.content_hash,p.evidence_revision,
    c.chunk_id,c.start_byte,c.end_byte,c.chunk_checksum,c.text,c.content_embedding IS NOT NULL embedded,
    cardinality(c.symbols) symbol_count
    FROM public.atlas_external_doc_pages p JOIN public.atlas_external_doc_chunks c ON c.page_id=p.id
    WHERE p.url=ANY($1::text[]) ORDER BY p.url,c.ordinal LIMIT 10001`,[[...pages.keys()]])).rows;
  if (records.length > 10000) throw Error('CHUNK_BUDGET');
  for (const row of records) {
    const local = pages.get(row.url), bytes = Buffer.from(row.text);
    const valid = sha(bytes) === row.chunk_checksum && Number.isInteger(row.start_byte) &&
      Number.isInteger(row.end_byte) && row.start_byte >= 0 && row.end_byte <= local.bytes.length &&
      local.bytes.subarray(row.start_byte,row.end_byte).equals(bytes);
    results.push({url:row.url,chunkId:row.chunk_id,version:row.product_version,
      pageContentMatches:row.content_hash === sha(local.bytes),
      spanAndChecksumVerified:valid,embedded:row.embedded,symbolCount:row.symbol_count ?? 0});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const counts = {localPages:pages.size,dbPagesWithChunks:new Set(results.map(r=>r.url)).size,
  dbChunks:results.length,verifiedSpans:results.filter(r=>r.spanAndChecksumVerified).length,
  matchingPageHashes:results.filter(r=>r.pageContentMatches).length,embedded:results.filter(r=>r.embedded).length,
  symbolBearing:results.filter(r=>r.symbolCount>0).length};
const report = {schema:'atlas.wave48.doc-capture-readback.v1',manifestSha256:sha(raw),counts,results,related,
  representationQualification:'NOT_VERIFIED_BY_NON_NULL_EMBEDDING',canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-doc-capture-readback-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({...counts,relatedPages:related.length}));
