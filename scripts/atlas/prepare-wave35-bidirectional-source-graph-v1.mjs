import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const requireDocs = createRequire(resolve('claude-mem/package.json'));
const {default: remarkParse} = await import(pathToFileURL(requireDocs.resolve('remark-parse')).href);
const {unified} = await import(pathToFileURL(requireDocs.resolve('unified')).href);
const parser = unified().use(remarkParse);
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const raw = read('.tmp/review/wave35-structural-corpus-v1.json'), corpus = JSON.parse(raw);
const seedRaw = read('.tmp/review/wave35-corpus-link-fanout-v1.json'), prior = JSON.parse(seedRaw);
if (corpus.rows.length !== 2048 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256 || prior.corpusSha256 !== sha(raw))
  throw Error('CORPUS_BINDING');
const root = realpathSync('.');
const tracked = execFileSync('git',['ls-files','-z'],{maxBuffer:16000000}).toString().split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p=>[p,true])), byPath = new Map(), nodes = new Map(), bytesByPath = new Map();
for (const r of corpus.rows) {
  const path = realpathSync(resolve(root,r.sourceRef)), rel = relative(root,path).replaceAll('\\','/');
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = bytesByPath.get(rel) ?? read(path); bytesByPath.set(rel,bytes);
  if ('sha256:'+sha(bytes)!==r.sourceRevision || sha(bytes.subarray(r.byteStart,r.byteEnd))!==r.contentSha256) throw Error('SOURCE_DRIFT');
  const node = {id:r.canonicalId,sourceRef:rel,sourceRevision:r.sourceRevision,workspaceRevision:r.workspaceRevision,
    byteStart:r.byteStart,byteEnd:r.byteEnd,contentSha256:r.contentSha256};
  if (nodes.has(node.id)) throw Error('DUPLICATE_ID');
  nodes.set(node.id,node);
  const members = byPath.get(rel) ?? []; members.push(node); byPath.set(rel,members);
}
const edges = [], counts = {unresolved:0, ambiguous:0, outsideSpan:0};
for (const [path, members] of byPath) {
  const bytes = bytesByPath.get(path), source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const ext = extname(path).toLowerCase(), links = [];
  if (ext === '.md') {
    function visit(n) { if (n.type==='link') links.push({url:n.url,start:n.position.start.offset,end:n.position.end.offset,predicate:'MARKDOWN_LINKS_TO'});
      for (const child of n.children??[]) visit(child); }
    visit(parser.parse(source));
  } else if (['.js','.mjs','.cjs','.ts','.mts','.cts','.tsx'].includes(ext)) {
    const ast = ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true);
    for (const n of ast.statements) if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const result = resolveSpecifier({fromRel:path,specifier:n.moduleSpecifier.text,manifest});
      if (result.status==='MODULE_RESOLVED') links.push({target:result.target,start:n.getStart(ast),end:n.end,predicate:'STATIC_MODULE_IMPORT'});
    }
  } else continue;
  for (const link of links) {
    const start=Buffer.byteLength(source.slice(0,link.start)), end=Buffer.byteLength(source.slice(0,link.end));
    const from=members.filter(n=>n.byteStart<=start && end<=n.byteEnd);
    if (from.length!==1) { counts.outsideSpan++; continue; }
    let target=link.target;
    if (!target && link.url && !/^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/i.test(link.url)) {
      try { target=relative(root,resolve(root,dirname(path),decodeURIComponent(link.url.split(/[?#]/)[0]))).replaceAll('\\','/'); } catch { /* unresolved */ }
    }
    const targets=byPath.get(target)??[];
    if (!targets.length) { counts.unresolved++; continue; }
    if (targets.length!==1) { counts.ambiguous++; continue; }
    if (from[0].id===targets[0].id) continue;
    edges.push({from:from[0].id,to:targets[0].id,predicate:link.predicate,sourceRef:path,
      sourceRevision:from[0].sourceRevision,start,end,spanSha256:sha(bytes.subarray(start,end))});
  }
}
const seeds=prior.seeds, policy={seeds:100,fanout:8,depth:2,cap:512};
if (!seeds.length || seeds.length>100 || seeds.some(id=>!nodes.has(id))) throw Error('SEEDS');
const bitmapMode = process.argv.includes('--diagnostic-bitmap');
let bitmapProof = null, eligible = () => true;
if (bitmapMode) {
  const { materializeCandidateOrdinalMap } = await import('../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js');
  const { buildCandidateOrdinalBitsetSelectionV1, compileCandidateOrdinalBitsetGateV1, encodeCandidateValkeyBitmapV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/features/candidate-ordinal-bitset-selection-v1.js');
  const workspaces = new Set([...nodes.values()].map(n=>n.workspaceRevision));
  if (workspaces.size !== 1) throw Error('MIXED_WORKSPACE');
  const workspaceRevision = [...workspaces][0];
  const ordinalMap = materializeCandidateOrdinalMap({ workspaceRevision,
    candidateSnapshotRevision:'sha256:'+sha(raw), producerRevision:'wave35-source-graph-diagnostic-v2',
    candidates:[...nodes.values()].map(n=>({ canonicalId:n.id, sourceRef:n.sourceRef, packetKey:null,
      treeNodeId:null, symbolVersionId:null, workspaceRevision, sourceRevision:n.sourceRevision,
      graphRevision:null, semanticRevision:null, degradedIdentity:true,
      evidenceRefs:['sha256:'+n.contentSha256], representationBindings:[] })) });
  // Membership is scoped to verified source bytes. This is not a user authorization grant.
  const selection = buildCandidateOrdinalBitsetSelectionV1({ordinalMap,
    selectedOrdinals:ordinalMap.candidates.map(c=>c.candidateOrdinal)});
  const gate = compileCandidateOrdinalBitsetGateV1({ordinalMap, selection});
  const ordinals = new Map(ordinalMap.candidates.map(c=>[c.canonicalId,c.candidateOrdinal]));
  eligible = id => { const ordinal=ordinals.get(id); return ordinal!==undefined && gate.filterTileOrdinals([ordinal],1).length===1; };
  bitmapProof = { universe:'SOURCE_VERIFIED_DIAGNOSTIC', workspaceRevision,
    candidateSnapshotRevision:ordinalMap.candidateSnapshotRevision, ordinalMapChecksum:ordinalMap.ordinalMapChecksum,
    selection:selection.manifest, valkeyBitmapSha256:sha(encodeCandidateValkeyBitmapV1({ordinalMap,selection})),
    authorizationVerified:false };
  if (seeds.some(id=>!eligible(id))) throw Error('INELIGIBLE_SEED');
}
const adjacency = new Map();
for (const edge of edges) for (const [id,to,direction] of [[edge.from,edge.to,'FORWARD'],[edge.to,edge.from,'REVERSE']]) {
  if (!eligible(id) || !eligible(to)) continue;
  const list=adjacency.get(id)??[]; list.push({to,direction,edge}); adjacency.set(id,list);
}
const selected=new Set(seeds), queue=seeds.map(id=>({id,path:[]})), paths=[], selectedEdges=new Map();
for (let i=0;i<queue.length;i++) {
  const current=queue[i]; if (current.path.length>=policy.depth) continue;
  const seen=new Set(); let used=0;
  for (const step of (adjacency.get(current.id)??[]).sort((a,b)=>a.to.localeCompare(b.to)||a.direction.localeCompare(b.direction))) {
    if (seen.has(step.to) || current.path.some(p=>p.from===step.to) || used>=policy.fanout ||
        (!selected.has(step.to) && selected.size>=policy.cap)) continue;
    seen.add(step.to); used++;
    const witness={from:current.id,to:step.to,direction:step.direction,edge:step.edge};
    paths.push([...current.path,witness]);
    selectedEdges.set(JSON.stringify(step.edge),step.edge);
    if (!selected.has(step.to)) { selected.add(step.to); queue.push({id:step.to,path:[...current.path,witness]}); }
  }
}
const report={schema:'atlas.wave35.bidirectional-source-graph.v1',corpusSha256:sha(raw),seedReceiptSha256:sha(seedRaw),
  taskKey:prior.taskKey,querySha256:prior.querySha256,policy,seeds,nodes:[...selected].map(id=>nodes.get(id)),
  edges:[...selectedEdges.values()],paths,globalObservedEdges:edges.length,counts,
  graphAdmission:false,canonicalAuthority:false,productionAdmission:false};
if (bitmapMode) Object.assign(report,{schema:'atlas.wave35.bidirectional-source-graph.v2',bitmapProof});
writeFileSync(bitmapMode ? '.tmp/review/wave35-bitmap-source-graph-v2.json' : '.tmp/review/wave35-bidirectional-source-graph-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({globalEdges:edges.length,nodes:selected.size,edges:report.edges.length,paths:paths.length,counts}));
