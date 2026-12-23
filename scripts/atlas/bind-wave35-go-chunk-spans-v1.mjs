import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyNormalizedLineEndingSpanV1, verifyNormalizedLineEndingSpanReadbackV1 } from './lib/chunk-source-span-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-go-canonical-readback-v4.json'), input=JSON.parse(raw);
if(input.results.length!==3 || input.results.some(r=>!r.pgIdentityMatched)) throw Error('UNQUALIFIED_INPUT');
const db=new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),options:'-c default_transaction_read_only=on',
  statement_timeout:15000,connectionTimeoutMillis:5000});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const state=(await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro")).rows[0];
  if(state.db!=='legal_ai_db'||state.ro!=='on') throw Error('READ_ONLY_REQUIRED');
  const results=[];
  for(const r of input.results) {
    const rows=(await db.query(`SELECT c.content FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision AND l.revision_status='PROVEN'
      WHERE c.chunk_id=$1 AND l.packet_key=$2 AND c.source_ref=$3 AND c.source_revision=$4`,
      [r.chunkId,r.packetKey,r.sourceRef,r.sourceRevision])).rows;
    if(rows.length!==1) throw Error('CHUNK_AMBIGUOUS');
    const bytes=readContainedSourceBytesV1(REPO_ROOT,r.sourceRef), content=rows[0].content;
    const descriptor=qualifyNormalizedLineEndingSpanV1({sourceBytes:bytes,chunkContent:content,sourceRef:r.sourceRef});
    const check=verifyNormalizedLineEndingSpanReadbackV1({descriptor,sourceBytes:bytes,
      chunkBytes:Buffer.from(content),expectedSourceRef:r.sourceRef,expectedSourceRevision:r.sourceRevision});
    if(!check.verified) throw Error('CHUNK_SPAN_UNVERIFIED');
    results.push({chunkId:r.chunkId,packetKey:r.packetKey,sourceRef:r.sourceRef,sourceRevision:r.sourceRevision,
      descriptor,chunkTextSha256:sha(Buffer.from(content))});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.wave35.go-chunk-spans.v1',inputSha256:sha(raw),results,canonicalAuthority:false,
    productionAdmission:false,trainingEligible:false,writesPerformed:false};
  writeFileSync('.tmp/review/wave35-go-chunk-spans-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({verified:results.length}));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
