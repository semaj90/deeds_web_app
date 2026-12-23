import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { qualifyChunksBySourceRevisionV1 } from './lib/indexed-chunk-reuse-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const planBytes = readFileSync('.tmp/review/wave48-structural-rebuild-proposal-v2.json');
const plan = JSON.parse(planBytes);
const review = JSON.parse(readFileSync('.tmp/review/wave48-rebuild-cas-review-v1.json'));
if (plan.schema !== 'atlas.wave48.structural-rebuild-proposal.v1' || review.planSha256 !== sha(planBytes) ||
    plan.results.length !== 8 || review.mode !== 'PROPOSAL_ONLY') throw Error('PLAN_BINDING');

const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,statement_timeout:15000});
const packets = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  for (const row of plan.results) {
    const bytes = readContainedSourceBytesV1(REPO_ROOT,row.sourceRef);
    const reviewRow = review.proposals.find(p=>p.packetKey===row.packetKey);
    if (`sha256:${sha(bytes)}` !== row.sourceRevision || reviewRow?.executionEligible !== false ||
        reviewRow.proposedRebuild.sourceSpanSetSha256 !== sha(JSON.stringify(row.units))) throw Error('SOURCE_OR_REVIEW_DRIFT');
    // The existing writer qualifies IDs by file revision and position. Position is frozen by the span-set digest.
    const qualified = qualifyChunksBySourceRevisionV1(row.units.map((u,ordinal)=>({
      relative_path:row.sourceRef,source_revision:row.sourceRevision,ordinal
    })));
    const chunks = qualified.map((q,i)=>{
      const u = row.units[i], content = bytes.subarray(u.startByte,u.endByte);
      if (sha(content)!==u.contentSha256 || !Buffer.from(content.toString('utf8')).equals(content)) throw Error('SPAN_DRIFT');
      return {ordinal:i,canonicalChunkId:q.chunk_id,proposedQdrantId:q.qdrant_id,chunkRowId:null,
        startByte:u.startByte,endByte:u.endByte,sourceSpanSha256:u.contentSha256,
        // index-full-repo-for-search.mjs uses this legacy content_hash recipe.
        proposedContentHash:sha(`${row.sourceRef}:${i}:${content.toString('utf8')}`)};
    });
    const collisions = (await db.query(`SELECT id::text,chunk_id,qdrant_id::text FROM public.codebase_chunk_index
      WHERE chunk_id=ANY($1::text[]) OR qdrant_id::text=ANY($2::text[])`,
      [chunks.map(c=>c.canonicalChunkId),chunks.map(c=>c.proposedQdrantId)])).rows;
    if (collisions.length) throw Error('PROPOSED_ID_COLLISION');
    packets.push({packetKey:row.packetKey,sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,
      historicalWorkspace:row.historicalWorkspace,sourceNamespace:null,chunks});
  }
  await db.query('ROLLBACK');
} finally { await db.end(); }
const report = {schema:'atlas.wave48.chunk-identity-proposal.v1',mode:'PROPOSAL_ONLY',planSha256:sha(planBytes),
  packets,packetSetSha256:sha(JSON.stringify(packets)),liveIdentityCollisions:0,canonicalWrites:false,
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-chunk-identity-proposal-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({packets:packets.length,proposedChunks:packets.reduce((n,p)=>n+p.chunks.length,0),liveIdentityCollisions:0}));
