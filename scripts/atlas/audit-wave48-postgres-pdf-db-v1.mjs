import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const base = '.tmp/review/wave48-postgresql-local-index-v1';
const output = process.argv[2] ?? `${base}/db-readback-v1.json`;
if (!/^\.tmp\/review\/wave48-postgresql-local-index-v1\/db-readback-v\d+\.json$/.test(output)) {
  throw new Error('SCRATCH_OUTPUT_REQUIRED');
}
const proposalOutput = process.argv[3];
if (proposalOutput && !/^\.tmp\/review\/wave48-postgresql-local-index-v1\/offset-proposal-v\d+\.json$/.test(proposalOutput)) {
  throw new Error('SCRATCH_PROPOSAL_OUTPUT_REQUIRED');
}
const receipt = JSON.parse(readFileSync(base+'/receipt.json'));
const localChunks = readFileSync(base+'/chunks.ndjson').toString('utf8').trimEnd().split('\n').map(JSON.parse);
const localPages = new Map(readFileSync(base+'/pages.ndjson').toString('utf8').trimEnd().split('\n')
  .map(JSON.parse).map(page => [page.page, page]));
const sha = value => createHash('sha256').update(value).digest('hex');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, statement_timeout:60000});
await db.connect();
let pages, rows, version;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  version = (await db.query('SHOW server_version')).rows[0].server_version;
  pages = (await db.query(`SELECT id,url,product_version,content_hash,evidence_revision
    FROM public.atlas_external_doc_pages WHERE content_hash=$1 OR url ILIKE '%postgresql_18_A4.pdf%'
    LIMIT 1000`,[receipt.sourceSha256])).rows;
  rows = pages.length ? (await db.query(`SELECT page_id, chunk_id, ordinal, start_char, end_char,
    start_byte, end_byte, text, chunk_checksum, evidence_revision, content_embedding IS NULL embedding_null,
    search_vector IS NOT NULL full_text_indexed, cardinality(symbols)>0 has_symbols
    FROM public.atlas_external_doc_chunks WHERE page_id=ANY($1::uuid[]) ORDER BY ordinal`,[pages.map(p=>p.id)])).rows : [];
  await db.query('ROLLBACK');
} finally { await db.end(); }
const chunks = {total: rows.length, embedded: rows.filter(row => !row.embedding_null).length,
  fullTextIndexed: rows.filter(row => row.full_text_indexed).length,
  symbols: rows.filter(row => row.has_symbols).length,
  exactChunkBindings: 0, byteSpanBindings: 0, textDigestBindings: 0,
  evidenceRevisionBindings: 0, characterOffsetsMatch: 0};
const offsetRepairs = [];
const byId = new Map(rows.map(row => [row.chunk_id, row]));
for (const chunk of localChunks) {
  const row = byId.get(`pg18-pdf-wave48-v1:${chunk.candidateId}`);
  if (!row || row.ordinal !== chunk.ordinal) continue;
  chunks.exactChunkBindings++;
  const page = localPages.get(chunk.page);
  const pageBytes = Buffer.from(page.text, 'utf8');
  if (row.start_byte === chunk.startByte && row.end_byte === chunk.endByte &&
      pageBytes.subarray(chunk.startByte, chunk.endByte).equals(Buffer.from(chunk.text, 'utf8'))) {
    chunks.byteSpanBindings++;
  }
  if (row.text === chunk.text && row.chunk_checksum === `sha256:${chunk.contentSha256}` &&
      sha(Buffer.from(row.text, 'utf8')) === chunk.contentSha256) chunks.textDigestBindings++;
  if (row.evidence_revision === `pg18-pdf-wave48-v1:chunk:${chunk.candidateId}`) chunks.evidenceRevisionBindings++;
  const expectedStartChar = Array.from(pageBytes.subarray(0, chunk.startByte).toString('utf8')).length;
  const expectedEndChar = Array.from(pageBytes.subarray(0, chunk.endByte).toString('utf8')).length;
  const rowHasExactSourceBinding = row.page_id === pages.find(pageRow => pageRow.id === row.page_id)?.id &&
    row.start_byte === chunk.startByte && row.end_byte === chunk.endByte &&
    pageBytes.subarray(chunk.startByte, chunk.endByte).equals(Buffer.from(chunk.text, 'utf8')) &&
    row.text === chunk.text && row.chunk_checksum === `sha256:${chunk.contentSha256}` &&
    sha(Buffer.from(row.text, 'utf8')) === chunk.contentSha256 &&
    row.evidence_revision === `pg18-pdf-wave48-v1:chunk:${chunk.candidateId}`;
  if (row.start_char === expectedStartChar && row.end_char === expectedEndChar) {
    chunks.characterOffsetsMatch++;
  } else if (rowHasExactSourceBinding) {
    offsetRepairs.push({
      pageId: row.page_id,
      chunkId: row.chunk_id,
      ordinal: row.ordinal,
      expectedOldStartChar: row.start_char,
      expectedOldEndChar: row.end_char,
      proposedStartChar: expectedStartChar,
      proposedEndChar: expectedEndChar,
      startByte: row.start_byte,
      endByte: row.end_byte,
      chunkChecksum: row.chunk_checksum,
      evidenceRevision: row.evidence_revision
    });
  }
}
const report = {schema:'atlas.wave48.postgres-pdf-db-readback.v1',sourceSha256:receipt.sourceSha256,
  databaseVersion:version,matchingPages:pages.length,chunks,scope:'EXACT_PDF_HASH_OR_FILENAME_AND_LOCAL_CHUNK_ID',
  databaseMode:'READ_ONLY',canonicalAuthority:false,productionAdmission:false,databaseWrites:false};
writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
if (proposalOutput) {
  const proposal = {
    schema:'atlas.wave48.external-doc-character-offset-cas-proposal.v1',
    sourceSha256:receipt.sourceSha256,
    databaseVersion:version,
    status:'PROPOSAL_ONLY',
    proposalCount:offsetRepairs.length,
    compareAndSwapRequired:true,
    requiresOperatorApproval:true,
    databaseWrites:false,
    rows:offsetRepairs
  };
  writeFileSync(proposalOutput,JSON.stringify(proposal,null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify({output,version,matchingPages:pages.length,chunks}));
