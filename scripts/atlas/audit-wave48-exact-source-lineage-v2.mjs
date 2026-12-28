import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const raw = readFileSync('.tmp/review/wave48-frozen-enriched-v4.ndjson');
const manifest = JSON.parse(readFileSync('.tmp/review/wave48-frozen-enriched-v4.json'));
const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw Error('OUTPUT_PATH_REQUIRED');
if (process.argv.filter(arg => arg === '--out').length > 1) throw Error('OUTPUT_PATH_DUPLICATE');
const outputPath = resolve(outIndex >= 0
  ? process.argv[outIndex + 1]
  : '.tmp/review/wave48-exact-source-lineage-census-v2.json');
const reviewRoot = realpathSync('.tmp/review');
const outputRelative = relative(reviewRoot, outputPath);
if (outputRelative.startsWith('..') || isAbsolute(outputRelative)) throw Error('OUTPUT_PATH_OUTSIDE_REVIEW_DIR');
if (sha(raw) !== manifest.payloadSha256) throw Error('CORPUS_DRIFT');
const refs = [...new Set(raw.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse)
  .filter(r => r.coordinateSpace === 'SOURCE_UTF8_BYTES').map(r => r.sourceRef))].sort();
const pairs = [];
for (const ref of refs) {
  try { pairs.push([ref, 'sha256:' + sha(readContainedSourceBytesV1(REPO_ROOT, ref))]); } catch { /* unresolved */ }
}
const db = new pg.Client({ connectionString:resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis:5000, statement_timeout:15000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() db,current_setting('transaction_read_only') ro,current_setting('server_version_num') version")).rows[0];
  if (identity.db !== 'legal_ai_db' || identity.ro !== 'on' || !identity.version.startsWith('18')) throw Error('READ_ONLY_REQUIRED');
  const rows = (await db.query(`SELECT p.packet_key,p.source_ref,p.source_revision,p.workspace_revision_key,
    p.lineage_binding_checksum,b.content_digest,b.byte_length,b.producer_revision,b.binding_checksum,
    (SELECT count(*)::int FROM public.codebase_chunk_index c WHERE c.source_ref=p.source_ref
      AND c.source_revision=p.source_revision AND c.workspace_revision=p.workspace_revision_key
      AND c.lineage_binding_checksum=p.lineage_binding_checksum) AS matching_chunks
    FROM public.atlas_packets p JOIN unnest($1::text[],$2::text[]) x(ref,rev)
      ON x.ref=p.source_ref AND x.rev=p.source_revision
    JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
      AND b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
      AND b.workspace_revision=p.workspace_revision_key
    WHERE NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    ORDER BY p.packet_key LIMIT 128`, [pairs.map(p=>p[0]),pairs.map(p=>p[1])])).rows;
  const revisionRows = (await db.query(`SELECT source_revision,source_ref,workspace_revision,
      count(*)::int AS chunk_count
    FROM public.codebase_chunk_index WHERE source_revision=ANY($1::text[])
    GROUP BY source_revision,source_ref,workspace_revision
    ORDER BY source_revision,source_ref,workspace_revision LIMIT 513`,
    [rows.map(r=>r.source_revision)])).rows;
  if (revisionRows.length > 512) throw Error('SAME_REVISION_CHUNK_LIMIT');
  const sourcePathRows = (await db.query(`SELECT source_ref,source_revision,workspace_revision,
      count(*)::int AS chunk_count
    FROM public.codebase_chunk_index WHERE source_ref=ANY($1::text[])
    GROUP BY source_ref,source_revision,workspace_revision
    ORDER BY source_ref,source_revision,workspace_revision LIMIT 513`,
    [rows.map(r=>r.source_ref)])).rows;
  if (sourcePathRows.length > 512) throw Error('SOURCE_PATH_CHUNK_LIMIT');
  const results = rows.map(r => {
    const bytes = readContainedSourceBytesV1(REPO_ROOT,r.source_ref), digest = sha(bytes);
    const binding = sha(['deeds-web-app',r.workspace_revision_key,r.source_ref,r.source_revision,
      r.content_digest,bytes.length,r.producer_revision].join(':'));
    const verified = r.source_revision === 'sha256:'+digest && r.content_digest === digest &&
      Number(r.byte_length) === bytes.length && !!r.producer_revision && r.binding_checksum === binding &&
      r.lineage_binding_checksum === binding;
    const sameRevisionChunkCandidates = revisionRows.filter(candidate => candidate.source_revision === r.source_revision);
    const exactPathChunks = sameRevisionChunkCandidates.filter(candidate => candidate.source_ref === r.source_ref);
    const otherPathAliasCandidates = sameRevisionChunkCandidates.filter(candidate => candidate.source_ref !== r.source_ref);
    const sameSourcePathChunkCandidates = sourcePathRows.filter(candidate => candidate.source_ref === r.source_ref);
    const staleRevisionCandidates = sameSourcePathChunkCandidates.filter(candidate => candidate.source_revision !== r.source_revision);
    return {packetKey:r.packet_key,sourceRef:r.source_ref,sourceRevision:r.source_revision,
      historicalWorkspace:r.workspace_revision_key,bindingVerified:verified,matchingChunks:r.matching_chunks,
      sameRevisionChunkCandidates,exactPathChunks,otherPathAliasCandidates,
      sameSourcePathChunkCandidates,staleRevisionCandidates,
      disposition:!verified?'SOURCE_BINDING_MISMATCH':r.matching_chunks?'REVIEW_COMPLETE_MEMBERSHIP':
        otherPathAliasCandidates.length?'EXACT_CONTENT_OTHER_SOURCE_REF_REVIEW_REQUIRED':
        staleRevisionCandidates.length?'STALE_SOURCE_PATH_CHUNKS_REVIEW_REQUIRED':'CANONICAL_REBUILD_REQUIRED',
      executionEligible:false};
  });
  await db.query('ROLLBACK');
  const report = {schema:'atlas.wave48.exact-source-lineage-census.v2',inputSha256:sha(raw),
    scope:'Frozen source references, at most 128 missing-lineage packets; exact local file and historical binding',
    references:refs.length,localReadable:pairs.length,results,proposals:[],trustedWorkspaceRevision:null,
    sameRevisionChunkRowsInspected:revisionRows,
    sameSourcePathChunkRowsInspected:sourcePathRows,
    writesPerformed:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
  writeFileSync(outputPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({outputPath:relative(REPO_ROOT,outputPath),rows:results.length,sourceBindingsVerified:results.filter(r=>r.bindingVerified).length,
    withMatchingChunks:results.filter(r=>r.matchingChunks>0).length}));
} finally { await db.end(); }
