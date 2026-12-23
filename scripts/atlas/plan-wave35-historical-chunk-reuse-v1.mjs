import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
import { measureDeclarationCoverageV1 } from './lib/wave35-historical-span-coverage-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const input = readFileSync('.tmp/review/wave35-symbol-reconciliation-canaries-v1.json');
const candidates = JSON.parse(input).proposals;
const authority = JSON.parse(readFileSync('.tmp/review/wave35-symbol-source-authority-v1.json','utf8'));
if (candidates.length !== 8 || authority.inputSha256 !== 'sha256:'+sha(input) ||
  !authority.results.every(r => r.sourceBindingQualified)) throw Error('SOURCE_SCOPE_UNVERIFIED');
const db = new pg.Client({ connectionString:resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis:5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const state = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if (state.db !== 'legal_ai_db' || state.ro !== 'on') throw Error('READ_ONLY_REQUIRED');
  const results = [];
  for (const [i,c] of candidates.entries()) {
    const a = authority.results[i], bytes = readContainedSourceBytesV1(REPO_ROOT,c.sourceRef);
    if (a.sourceRef !== c.sourceRef || 'sha256:'+sha(bytes) !== c.sourceRevision ||
      sha(bytes.subarray(c.byteStart,c.byteEnd)) !== c.hash) throw Error('SOURCE_DRIFT');
    const rows = (await db.query(`SELECT id::text,chunk_id,source_ref,source_revision,workspace_revision,
      content,content_hash,file_content_hash,representation_revision,lineage_binding_checksum
      FROM public.codebase_chunk_index WHERE source_ref=$1 AND source_revision=$2
      ORDER BY id LIMIT 257`, [c.sourceRef,c.sourceRevision])).rows;
    if (rows.length > 256) throw Error('CHUNK_BOUND_EXCEEDED');
    const chunks = rows.map(r => {
      const span = qualifyNormalizedLineEndingSpanV1({sourceBytes:bytes,chunkContent:r.content,sourceRef:c.sourceRef});
      const verified = verifyNormalizedLineEndingSpanReadbackV1({descriptor:span,sourceBytes:bytes,
        chunkBytes:Buffer.from(r.content),expectedSourceRef:c.sourceRef,expectedSourceRevision:c.sourceRevision}).verified;
      const ordinal = /^fullrepo:(.*):(\d+)$/.exec(r.chunk_id ?? '');
      const producerIdentity = Boolean(ordinal && ordinal[1] === c.sourceRef &&
        sha(c.sourceRef+':'+ordinal[2]+':'+r.content) === r.content_hash);
      const fileDigest = String(r.file_content_hash ?? '').replace(/^sha256:/,'') === sha(bytes);
      const overlaps = verified && span.startByte < c.byteEnd && c.byteStart < span.endByte;
      return { chunkRowId:r.id, canonicalChunkId:r.chunk_id, workspaceRevision:r.workspace_revision,
        representationRevision:r.representation_revision, sourceSpanVerified:verified, producerIdentity,
        fileDigest, overlaps, span:verified ? span : null,
        reuseCandidate:verified && producerIdentity && fileDigest && overlaps &&
          Boolean(r.workspace_revision) && r.workspace_revision !== authority.admittedWorkspace };
    });
    const reusable = chunks.filter(x=>x.reuseCandidate);
    const coverage = measureDeclarationCoverageV1(c.byteStart,c.byteEnd,reusable.map(x=>x.span));
    results.push({sourceRef:c.sourceRef,symbolVersionId:c.symbolVersionId,sourceRevision:c.sourceRevision,
      historicalRows:rows.length,chunks:reusable,coverage,
      rejectedCount:chunks.filter(x=>!x.reuseCandidate).length});
  }
  await db.query('ROLLBACK');
  const report = {schema:'atlas.wave35.historical-chunk-reuse.v1', inputSha256:'sha256:'+sha(input),
    authorityReportSha256:'sha256:'+sha(readFileSync('.tmp/review/wave35-symbol-source-authority-v1.json')),
    targetWorkspace:authority.admittedWorkspace,results,canonicalAuthority:false,productionAdmission:false,
    writesPerformed:false,casEligible:false,
    blocker:'HISTORICAL_CHUNK_REUSE_REQUIRES_CANONICAL_PRODUCER_AND_PACKET_MEMBERSHIP_ADMISSION'};
  writeFileSync('.tmp/review/wave35-historical-chunk-reuse-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({candidates:results.length,historicalRows:results.reduce((n,r)=>n+r.historicalRows,0),
    reusableOverlappingChunks:results.reduce((n,r)=>n+r.chunks.length,0),
    fullyCoveredDeclarations:results.filter(r=>r.coverage.missingBytes===0).length,casEligible:0}));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
