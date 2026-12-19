import pg from 'pg';
import { bindExternalDocFtsScoreV1 } from './lib/external-doc-fts-score-binding-v1.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { searchDocCorpus } from '../../sveltekit-frontend/src/lib/server/atlas/docs/doc-intelligence-read-model.js';
import { readVerifiedCanonicalDocChunksV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-citation-readback-v1.js';
import { buildExternalDocLexicalOrdinalMapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/docs/external-doc-context-manifest-v1.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const frozen = JSON.parse(readFileSync('.tmp/review/external-doc-ordinal-universe-v1.json','utf8'));
const { checksum, ...body } = frozen;
if (frozen.schema !== 'atlas.external-doc-ordinal-universe.v1' || checksum !== 'sha256:' + sha(JSON.stringify(body)))
  throw new Error('FROZEN_DOCUMENT_CHECKSUM_INVALID');
const ordinalMap = frozen.entries.map(({ordinal,chunkId,pageId,chunkEvidenceRevision,pageEvidenceRevision,chunkDigest,startByte,endByte}: any) =>
  ({ordinal,chunkId,pageId,chunkEvidenceRevision,pageEvidenceRevision,chunkDigest,startByte,endByte}));
if ('sha256:' + sha(JSON.stringify(ordinalMap)) !== frozen.ordinalMapSha256
  || ordinalMap.some((entry: any, index: number) => entry.ordinal !== index))
  throw new Error('FROZEN_ORDINAL_MAP_INVALID');
const byId = new Map<string, any>(frozen.entries.map((e: any) => [e.chunkId,e]));
if (byId.size !== frozen.entries.length) throw new Error('DUPLICATE_FROZEN_CHUNK');
const queries = ['pgvector HNSW','PostgreSQL bitmap index','Svelte runes','SvelteKit form actions',
  'Drizzle migrations','Bits UI dialog','CUDA memory','no_such_atlas_term_9281'];
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv(process.env)),connectionTimeoutMillis:5000,query_timeout:15000,
  options:'-c default_transaction_read_only=on -c statement_timeout=15000'});
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const results = [];
  for (const query of queries) {
    const search = await searchDocCorpus({pool:db as never,root:process.cwd(),q:query,limit:5,canonicalOfficialOnly:true});
    const readback = await readVerifiedCanonicalDocChunksV1({pool:db as never,hits:search.hits});
    const map = buildExternalDocLexicalOrdinalMapV1({readback,query});
    const scores = (await db.query(`SELECT c.chunk_id, ts_rank(c.search_vector, plainto_tsquery('english',$1)) AS score
      FROM public.atlas_external_doc_chunks c JOIN public.atlas_external_doc_pages p ON p.id=c.page_id
      WHERE c.chunk_id=ANY($2::text[]) AND p.source_authority='OFFICIAL'
      AND c.search_vector @@ plainto_tsquery('english',$1)`,[query,readback.citations.map(c=>c.chunkId)])).rows;
    const scoreById = new Map<string, number>(scores.map(r=>[r.chunk_id,Number(r.score)]));
    const rows = map?.candidates.map(c=>{
      const f = byId.get(c.chunkId), score = scoreById.get(c.chunkId);
      const binding = bindExternalDocFtsScoreV1(c,f,score);
      return {candidateOrdinal:c.candidateOrdinal,chunkId:c.chunkId,
        frozenOrdinal:binding.sourceRevisionMatch?f.ordinal:null,...binding};
    }) ?? [];
    results.push({querySha256:sha(query),mode:search.mode,citationStatus:readback.status,
      ordinalMapChecksum:map?.ordinalMapChecksum??null,rows});
  }
  await db.query('ROLLBACK');
  const report={schema:'atlas.external-doc-fts-score-coverage.v1',identity,frozenChecksum:checksum,
    scoreDefinition:"PostgreSQL ts_rank(search_vector, plainto_tsquery('english', query)); raw FTS score",
    results,trainingEligible:false,productionAdmission:false,writesPerformed:false};
  const output=process.argv.find(arg => arg.startsWith('--output='))?.slice(9)
    ?? `.tmp/review/external-doc-fts-score-coverage-${Date.now()}.json`;
  if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output)) throw new Error('SCRATCH_REPORT_PATH_REQUIRED');
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({output,queries:results.length,rows:results.reduce((n,r)=>n+r.rows.length,0),
    qualifiedScores:results.flatMap(r=>r.rows).filter(r=>r.lexicalScore!==null).length,writesPerformed:false}));
} finally { await db.query('ROLLBACK').catch(()=>{}); await db.end(); }
