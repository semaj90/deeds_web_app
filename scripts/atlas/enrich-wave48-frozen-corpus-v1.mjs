import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const base = '.tmp/review/wave48-frozen-structural-v3';
const raw = readFileSync(base+'.ndjson');
const manifest = JSON.parse(readFileSync(base+'.json'));
if (sha(raw) !== manifest.payloadSha256) throw Error('CORPUS_DRIFT');
const rows = raw.toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
const registryRaw = readFileSync('.tmp/review/wave48-task-symbol-registry-v3.json');
const registry = JSON.parse(registryRaw);
const exact = new Map();
for (const r of registry.results) {
  if (r.state !== 'EXACT_HISTORICAL_BINDING') continue;
  const key = JSON.stringify([r.sourceRef,r.sourceRevision,r.start,r.end,r.hash]);
  const ids = exact.get(key) ?? new Map();
  for (const m of r.matches) ids.set(m.symbol_version_id,m);
  exact.set(key,ids);
}
const db = new pg.Client({connectionString:resolveDatabaseUrl(loadRepoEnv()),connectionTimeoutMillis:5000,statement_timeout:10000});
const facts = new Map();
const trees = new Map();
try {
  await db.connect();
  await db.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const refs = [...new Set(rows.filter(r=>r.coordinateSpace==='SOURCE_UTF8_BYTES').map(r=>r.sourceRef))];
  for (let i=0;i<refs.length;i+=200) {
    const {rows: found} = await db.query(`SELECT source_ref,content_hash,domain_class,classifier_version,domain_confidence
      FROM public.feature_domain_facts WHERE source_ref=ANY($1::text[])`,[refs.slice(i,i+200)]);
    for (const f of found) {
      const key = JSON.stringify([f.source_ref,String(f.content_hash).replace(/^sha256:/,'')]);
      const list=facts.get(key)??[]; list.push(f); facts.set(key,list);
    }
    const {rows: nodes} = await db.query(`SELECT tree_node_id,relative_path,source_revision,source_content_hash,
      start_byte,end_byte,qualified_symbol,parser_language FROM public.atlas_ast_nodes
      WHERE relative_path=ANY($1::text[]) AND source_revision IS NOT NULL`,[refs.slice(i,i+200)]);
    for (const n of nodes) {
      const key=JSON.stringify([n.relative_path,String(n.source_revision).replace(/^sha256:/,''),n.start_byte,n.end_byte]);
      const list=trees.get(key)??[]; list.push(n); trees.set(key,list);
    }
  }
  await db.query('ROLLBACK');
} finally { await db.end().catch(()=>{}); }
const enriched = rows.map(r=>{
  const key=JSON.stringify([r.sourceRef,r.sourceRevision,r.startByte,r.endByte,r.contentSha256]);
  const matches=[...(exact.get(key)?.values()??[])];
  // File-level facts are contextual observations, never reviewed chunk labels.
  const domain = facts.get(JSON.stringify([r.sourceRef,r.contentSha256]))??[];
  const fileDomain = r.coordinateSpace==='SOURCE_UTF8_BYTES'
    ? facts.get(JSON.stringify([r.sourceRef,r.sourceRevision.replace(/^sha256/,'').replace(/^:/,'')]))??[] : [];
  const nodes=(trees.get(JSON.stringify([r.sourceRef,r.sourceRevision.replace(/^sha256:/,''),r.startByte,r.endByte]))??[])
    .filter(n=>String(n.source_content_hash).replace(/^sha256:/,'')===r.sourceRevision.replace(/^sha256:/,'') && n.qualified_symbol===r.symbolName);
  return {...r,historicalSymbolBindings:matches.map(m=>({stableSymbolId:m.stable_symbol_id,
    symbolVersionId:m.symbol_version_id,workspaceRevision:m.workspace_revision})),
    historicalTreeBindings:nodes.map(n=>({treeNodeId:n.tree_node_id,parserLanguage:n.parser_language})),
    historicalFileDomainFacts:fileDomain.map(f=>({domainClass:f.domain_class,classifierVersion:f.classifier_version,
      confidence:f.domain_confidence,contentHash:f.content_hash,scope:'FILE_ONLY'})),
    historicalDomainFacts:domain.map(f=>({domainClass:f.domain_class,classifierVersion:f.classifier_version,
      confidence:f.domain_confidence,contentHash:f.content_hash})),workspaceAdmitted:false};
});
const body=enriched.map(r=>JSON.stringify(r)).join('\n')+'\n';
const report={schema:'atlas.frozen-structural-enrichment-proposal.v1',inputSha256:sha(raw),registrySha256:sha(registryRaw),
  payloadSha256:sha(body),ordinalEpoch:manifest.ordinalEpoch,rows:enriched.length,
  historicalSymbolRows:enriched.filter(r=>r.historicalSymbolBindings.length).length,
  exactContentDomainRows:enriched.filter(r=>r.historicalDomainFacts.length).length,
  historicalTreeRows:enriched.filter(r=>r.historicalTreeBindings.length).length,
  historicalFileDomainRows:enriched.filter(r=>r.historicalFileDomainFacts.length).length,
  reviewedLabels:0,workspaceAdmission:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave48-frozen-enriched-v4.ndjson',body,{flag:'wx'});
writeFileSync('.tmp/review/wave48-frozen-enriched-v4.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(report));
