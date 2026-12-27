import pg from 'pg';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const outputArg = process.argv.indexOf('--out');
const outputRelative = outputArg >= 0 ? process.argv[outputArg + 1] : '.tmp/review/wave48-doc-capture-readback-v2.json';
if (!outputRelative || outputRelative.startsWith('-')) throw Error('OUTPUT_PATH_REQUIRED');
const reviewRoot = path.resolve('.tmp/review');
const out = path.resolve(outputRelative);
if (!out.startsWith(reviewRoot + path.sep)) throw Error('OUTPUT_PATH_OUTSIDE_REVIEW');
const snapshotArg = process.argv.indexOf('--snapshot');
const snapshotRelative = snapshotArg >= 0
  ? process.argv[snapshotArg + 1]
  : '.okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d';
if (!snapshotRelative || snapshotRelative.startsWith('-')) throw Error('SNAPSHOT_PATH_REQUIRED');
const docsRoot = realpathSync('.okf/docs');
const dir = realpathSync(snapshotRelative);
if (!dir.startsWith(docsRoot + path.sep)) throw Error('SNAPSHOT_OUTSIDE_OKF_DOCS');
const raw = readFileSync(path.join(dir,'manifest.json')), manifest = JSON.parse(raw);
const receiptPath = path.join(dir,'receipt.json');
const receipt = existsSync(receiptPath) ? JSON.parse(readFileSync(receiptPath)) : null;
if (receipt && receipt.manifestSha256 !== 'sha256:' + sha(raw)) throw Error('MANIFEST_DIGEST');
const pages = new Map();
for (const page of manifest.pages) {
  const normalizedPath = page.artifactRefs?.normalizedText ?? `pages/${page.file}.md`;
  const rawPath = page.artifactRefs?.rawHtml ?? `pages/${page.file}.html`;
  const file = realpathSync(path.resolve(dir, normalizedPath));
  if (!file.startsWith(dir + path.sep)) throw Error('CAPTURE_SCOPE');
  const bytes = readFileSync(file);
  const expectedTextHash = page.normalizedTextSha256 ?? page.markdownSha256;
  if (!expectedTextHash || 'sha256:' + sha(bytes) !== expectedTextHash ||
      (page.normalizedByteLength !== undefined && bytes.length !== page.normalizedByteLength))
    throw Error('CAPTURE_DIGEST');
  const rawFile = realpathSync(path.resolve(dir, rawPath));
  if (!rawFile.startsWith(dir + path.sep)) throw Error('CAPTURE_SCOPE');
  const htmlBytes = readFileSync(rawFile);
  const expectedHtmlHash = page.rawHtmlSha256 ?? page.htmlSha256;
  if (expectedHtmlHash && 'sha256:' + sha(htmlBytes) !== expectedHtmlHash) throw Error('RAW_CAPTURE_DIGEST');
  const pageUrl = page.canonicalUrl ?? page.url;
  if (typeof pageUrl !== 'string' || !pageUrl) throw Error('CAPTURE_URL_MISSING');
  if (pages.has(pageUrl)) throw Error('DUPLICATE_URL');
  pages.set(pageUrl,{page,bytes});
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
    WHERE p.url=ANY($1::text[])
    GROUP BY p.id,p.product,p.product_version,p.url,p.content_hash ORDER BY p.url LIMIT 500`,[[...pages.keys()]])).rows;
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
const report = {schema:'atlas.wave48.doc-capture-readback.v1',snapshotPath:snapshotRelative,manifestSha256:sha(raw),receiptDigestVerified:receipt !== null,counts,results,related,
  representationQualification:'NOT_VERIFIED_BY_NON_NULL_EMBEDDING',canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({...counts,relatedPages:related.length}));
