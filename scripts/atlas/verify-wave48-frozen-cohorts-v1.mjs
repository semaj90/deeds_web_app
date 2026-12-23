import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const json = p => JSON.parse(read(p));
const lines = b => b.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
const base='.tmp/review/wave48-frozen-enriched-v4';
const manifest=json(base+'.json'), raw=read(base+'.ndjson'), rows=lines(raw);
if (sha(raw)!==manifest.payloadSha256 || rows.length!==2048) throw Error('CORPUS_BINDING');
const epoch='sha256:'+sha(JSON.stringify(rows.map(r=>r.candidateId)));
if (epoch!==manifest.ordinalEpoch) throw Error('ORDINAL_MAP');
const root=realpathSync('.'), groups=new Map(), ids=new Set(), pages=new Map(
  lines(read('.tmp/review/wave48-postgresql-local-index-v1/pages.ndjson')).map(p=>[p.page,Buffer.from(p.text)]));
const pdf=sha(read('docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf'));
let symbols=0, trees=0, domains=0;
for (const [i,r] of rows.entries()) {
  if (r.ordinal!==i || ids.has(r.candidateId) || r.trainingEligible) throw Error('ORDINAL_OR_ADMISSION');
  ids.add(r.candidateId);
  const id=sha(JSON.stringify([r.sourceRef,r.sourceRevision,r.coordinateSpace,r.startByte,r.endByte,r.contentSha256]));
  if (id!==r.candidateId) throw Error('CANDIDATE_ID');
  let bytes;
  if (r.coordinateSpace==='PDF_PAGE_TEXT_UTF8_BYTES') {
    if (r.sourceRevision!=='sha256:'+pdf) throw Error('PDF_REVISION');
    bytes=pages.get(r.page);
  } else if (r.coordinateSpace==='SOURCE_UTF8_BYTES') {
    const file=realpathSync(path.resolve(root,r.sourceRef));
    if (!file.startsWith(root+path.sep)) throw Error('SOURCE_SCOPE');
    bytes=read(file);
    if (r.sourceRevision!=='sha256:'+sha(bytes)) throw Error('SOURCE_REVISION');
  } else throw Error('COORDINATE_SPACE');
  if (!bytes || !Number.isSafeInteger(r.startByte) || !Number.isSafeInteger(r.endByte) || r.startByte<0 ||
      r.endByte>bytes.length || r.endByte<=r.startByte) throw Error('SPAN_RANGE');
  const span=bytes.subarray(r.startByte,r.endByte);
  if (sha(span)!==r.contentSha256 || !span.equals(Buffer.from(r.text))) throw Error('SPAN_BYTES');
  const family=r.coordinateSpace==='PDF_PAGE_TEXT_UTF8_BYTES' ? r.sourceRef :
    r.sourceRef.split('/').slice(0,r.sourceRef.startsWith('sveltekit-frontend/')?4:2).join('/');
  for (const key of ['group:'+r.splitGroup,'family:'+family,'content:'+r.contentSha256]) {
    if (groups.has(key) && groups.get(key)!==r.split) throw Error('SPLIT_LEAKAGE:'+key);
    groups.set(key,r.split);
  }
  symbols+=Number(!!r.historicalSymbolBindings.length); trees+=Number(!!r.historicalTreeBindings.length);
  domains+=Number(!!r.historicalDomainFacts.length);
}
const cohort=json('.tmp/review/wave48-evaluation-cohorts-v4.json');
if (cohort.corpusSha256!==manifest.payloadSha256 || cohort.ordinalEpoch!==epoch) throw Error('COHORT_BINDING');
for (const name of ['domain','queries','repairs']) {
  const bytes=read(`.tmp/review/wave48-evaluation-cohorts-v4-${name}.ndjson`);
  if (sha(bytes)!==cohort.hashes[name] || lines(bytes).length!==cohort.counts[name]) throw Error('COHORT_HASH');
}
const queries=lines(read('.tmp/review/wave48-evaluation-cohorts-v4-queries.ndjson'));
for (const q of queries) {
  if (!ids.has(q.anchorCandidateId) || q.expectedCandidateIds.some(id=>!ids.has(id)) || q.trainingEligible || q.reviewedBy) throw Error('QUERY_BINDING');
  if (['STALE_SOURCE','MISSING_IMPLEMENTATION','NO_ANSWER'].includes(q.queryKind) && q.expectedCandidateIds.length) throw Error('NEGATIVE_LABEL');
}
const report={schema:'atlas.frozen-cohort-independent-readback.v1',payloadSha256:sha(raw),ordinalEpoch:epoch,
  verifiedSpans:rows.length,verifiedHistoricalSymbolRows:symbols,verifiedHistoricalTreeRows:trees,
  exactDomainRows:domains,cohortCounts:cohort.counts,reviewedDomain:0,reviewedRelevance:0,
  workspaceAdmission:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-frozen-cohort-readback-v2.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
