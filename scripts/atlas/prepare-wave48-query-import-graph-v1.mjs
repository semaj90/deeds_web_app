import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, posix } from 'node:path';
import ts from 'typescript';
import { parseImportStatement, resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const hash = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const raw = readFileSync('.tmp/review/wave48-top10-pinned-v5.json');
const query = JSON.parse(raw);
if (query.schema !== 'atlas.query-top10-cheirank.v1' || hash(query.query) !== query.queryChecksum ||
    query.results.length > 10) throw Error('QUERY_BINDING');
const tracked = execFileSync('git',['ls-files','--cached','-z'],{maxBuffer:32*1024*1024})
  .toString().split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p => [p,true]));
const config = JSON.parse(readFileSync('sveltekit-frontend/.svelte-kit/tsconfig.json','utf8').replace(/^\uFEFF/,''));
const aliases = Object.entries(config.compilerOptions?.paths ?? {}).flatMap(([key,targets]) => {
  if (!Array.isArray(targets) || targets.length !== 1 || typeof targets[0] !== 'string') return [];
  const target = posix.normalize(posix.join('sveltekit-frontend/.svelte-kit',targets[0].replace(/\/\*$/,'/')));
  return [{prefix:key.endsWith('/*') ? key.slice(0,-1) : key,target}];
});
function read(ref) {
  const full = realpathSync(resolve(root,ref)), rel = relative(root,full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(full);
  if (bytes.length > 2_000_000 || !Buffer.from(bytes.toString()).equals(bytes)) throw Error('SOURCE_INVALID');
  return bytes;
}
const nodes = new Map(), edges = [], unresolved = [], seeds = [];
for (const r of query.results) {
  const ref = r.sourceRef, bytes = read(ref), revision = 'sha256:' + hash(bytes);
  if (r.alignment?.sourceRevision !== revision) { unresolved.push({from:ref,reason:'SEED_SOURCE_DRIFT'}); continue; }
  if (nodes.has(ref)) throw Error('DUPLICATE_SEED');
  nodes.set(ref,{path:ref,revision,depth:0});
  seeds.push({path:ref,initialRank:r.initialRank,lexicalRank:r.lexicalRank,eg2MaxCosine:r.eg2MaxCosine});
}
const queue = [...nodes.values()];
for (let i=0; i<queue.length; i++) {
  const node = queue[i];
  if (node.depth >= 2 || !/\.(ts|tsx|js|mjs|mts|jsx)$/.test(node.path)) continue;
  const bytes = read(node.path), source = bytes.toString();
  if ('sha256:' + hash(bytes) !== node.revision) throw Error('SOURCE_DRIFT');
  const ast = ts.createSourceFile(node.path,source,ts.ScriptTarget.Latest,true);
  if (ast.parseDiagnostics.length) { unresolved.push({from:node.path,reason:'PARSE_DIAGNOSTICS'}); continue; }
  let count = 0;
  for (const statement of ast.statements.filter(ts.isImportDeclaration)) {
    const parsed = parseImportStatement(statement.getText(ast));
    if (!parsed) continue;
    const target = resolveSpecifier({fromRel:node.path,specifier:parsed.specifier,manifest,aliases});
    if (target.status !== 'MODULE_RESOLVED') { unresolved.push({from:node.path,reason:target.status}); continue; }
    if (count >= 8 || (!nodes.has(target.target) && nodes.size >= 128)) {
      unresolved.push({from:node.path,reason:'GRAPH_BUDGET'}); continue;
    }
    const dest = read(target.target), revision = 'sha256:' + hash(dest);
    const start = Buffer.byteLength(source.slice(0,statement.getStart(ast)));
    const end = Buffer.byteLength(source.slice(0,statement.end));
    edges.push({from:node.path,to:target.target,predicate:'STATIC_MODULE_IMPORT',
      sourceRevision:node.revision,targetRevision:revision,byteStart:start,byteEnd:end,
      spanSha256:hash(bytes.subarray(start,end)),typeOnly:parsed.typeOnly});
    count++;
    if (!nodes.has(target.target)) {
      const next = {path:target.target,revision,depth:node.depth+1};
      nodes.set(target.target,next); queue.push(next);
    } else if (nodes.get(target.target).revision !== revision) throw Error('TARGET_DRIFT');
  }
}
const report = {schema:'atlas.wave48.query-import-graph.v1',inputSha256:hash(raw),aliasConfigSha256:hash(JSON.stringify(config.compilerOptions?.paths ?? {})),
  querySha256:query.queryChecksum,seeds,nodes:[...nodes.values()],edges,unresolved,
  limits:{maxHops:2,maxFanout:8,maxNodes:128},graphAdmission:false,productionAdmission:false};
writeFileSync('.tmp/review/wave48-query-import-graph-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({seeds:seeds.length,nodes:nodes.size,edges:edges.length,unresolved:unresolved.length}));
