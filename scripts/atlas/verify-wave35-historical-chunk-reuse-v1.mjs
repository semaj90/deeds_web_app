import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const report = JSON.parse(read('.tmp/review/wave35-historical-chunk-reuse-v2.json'));
const input = read('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json');
const candidates = JSON.parse(input).proposals;
if (report.inputSha256 !== 'sha256:'+sha(input) ||
  report.authorityReportSha256 !== 'sha256:'+sha(read('.tmp/review/wave35-symbol-source-authority-v1.json')) ||
  candidates.length !== report.results.length || candidates.length !== 8) throw Error('INPUT_BINDING');
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000});
await db.connect();
let verifiedChunks=0, fullyCovered=0;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  for (const [i,c] of candidates.entries()) {
    const r=report.results[i], source=readContainedSourceBytesV1(REPO_ROOT,c.sourceRef);
    if (r.sourceRef!==c.sourceRef || 'sha256:'+sha(source)!==c.sourceRevision ||
      sha(source.subarray(c.byteStart,c.byteEnd))!==c.hash) throw Error('SOURCE_BINDING');
    const coverage=new Uint8Array(c.byteEnd-c.byteStart);
    const seen=new Set();
    for (const chunk of r.chunks) {
      if (seen.has(chunk.chunkRowId)) throw Error('DUPLICATE_CHUNK');
      seen.add(chunk.chunkRowId);
      const rows=(await db.query(`SELECT chunk_id,source_ref,source_revision,workspace_revision,
        content,content_hash,file_content_hash FROM public.codebase_chunk_index WHERE id=$1`,
        [chunk.chunkRowId])).rows;
      const b=rows[0], match=/^fullrepo:(.*):(\d+)$/.exec(b?.chunk_id ?? '');
      if (rows.length!==1 || b.chunk_id!==chunk.canonicalChunkId || b.source_ref!==c.sourceRef ||
        b.source_revision!==c.sourceRevision || b.workspace_revision!==chunk.workspaceRevision ||
        !b.workspace_revision || b.workspace_revision===report.targetWorkspace ||
        !match || match[1]!==c.sourceRef || sha(c.sourceRef+':'+match[2]+':'+b.content)!==b.content_hash ||
        String(b.file_content_hash??'').replace(/^sha256:/,'')!==sha(source)) throw Error('CHUNK_IDENTITY');
      const span=chunk.span, raw=source.subarray(span.startByte,span.endByte);
      const content=Buffer.from(b.content);
      if ('sha256:'+sha(raw)!==span.rawSpanSha256 || 'sha256:'+sha(content)!==span.chunkContentSha256 ||
        !(raw.equals(content) || Buffer.from(raw.toString('utf8').replaceAll('\r\n','\n')).equals(content)))
        throw Error('SPAN_READBACK');
      for(let j=Math.max(c.byteStart,span.startByte);j<Math.min(c.byteEnd,span.endByte);j++) coverage[j-c.byteStart]=1;
      verifiedChunks++;
    }
    const covered=coverage.reduce((a,b)=>a+b,0);
    if (covered!==r.coverage.coveredBytes || coverage.length-covered!==r.coverage.missingBytes) throw Error('COVERAGE_MISMATCH');
    if (covered===coverage.length) fullyCovered++;
  }
  if (report.casEligible!==false || report.writesPerformed!==false || report.productionAdmission!==false) throw Error('AUTHORITY');
  await db.query('ROLLBACK');
} finally { try {await db.query('ROLLBACK');} finally {await db.end();} }
console.log(JSON.stringify({verifiedChunks,fullyCovered,candidates:candidates.length,casEligible:false}));
