import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute, posix } from 'node:path';
import ts from 'typescript';
import { parseImportStatement, resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const hash = b => createHash('sha256').update(b).digest('hex');
const graphBytes = readFileSync('.tmp/review/wave48-query-import-graph-v3.json');
const graph = JSON.parse(graphBytes);
const evaluationBytes = readFileSync('.tmp/review/wave48-query-graph-comparison-v4.json');
const evaluation = JSON.parse(evaluationBytes);
if (evaluation.inputSha256 !== hash(graphBytes) ||
    graph.inputSha256 !== hash(readFileSync('.tmp/review/wave48-top10-pinned-v5.json'))) throw Error('RECEIPT_BINDING');
const config = JSON.parse(readFileSync('sveltekit-frontend/.svelte-kit/tsconfig.json','utf8').replace(/^\uFEFF/,''));
const paths = config.compilerOptions?.paths ?? {};
if (hash(JSON.stringify(paths)) !== graph.aliasConfigSha256) throw Error('ALIAS_DRIFT');
const aliases = Object.entries(paths).flatMap(([key,targets]) => {
  if (!Array.isArray(targets) || targets.length !== 1 || typeof targets[0] !== 'string') return [];
  const target = posix.normalize(posix.join('sveltekit-frontend/.svelte-kit',targets[0].replace(/\/\*$/,'/')));
  return [{prefix:key.endsWith('/*') ? key.slice(0,-1) : key,target}];
});
const tracked = execFileSync('git',['ls-files','--cached','-z'],{maxBuffer:32*1024*1024}).toString().split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p=>[p,true]));
const root = realpathSync('.');
function read(ref) {
  const file=realpathSync(resolve(root,ref)), rel=relative(root,file);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  return readFileSync(file);
}
const nodes = new Map(graph.nodes.map(n=>[n.path,n.revision]));
if (nodes.size !== graph.nodes.length) throw Error('DUPLICATE_NODE');
for (const [ref,rev] of nodes) if ('sha256:'+hash(read(ref)) !== rev) throw Error('NODE_DRIFT');
for (const e of graph.edges) {
  const bytes=read(e.from), source=bytes.toString();
  if (nodes.get(e.from) !== e.sourceRevision || nodes.get(e.to) !== e.targetRevision ||
      hash(bytes.subarray(e.byteStart,e.byteEnd)) !== e.spanSha256) throw Error('EDGE_BINDING');
  const ast=ts.createSourceFile(e.from,source,ts.ScriptTarget.Latest,true);
  const statement=ast.statements.find(n=>ts.isImportDeclaration(n) &&
    Buffer.byteLength(source.slice(0,n.getStart(ast))) === e.byteStart &&
    Buffer.byteLength(source.slice(0,n.end)) === e.byteEnd);
  const parsed=statement && parseImportStatement(statement.getText(ast));
  const target=parsed && resolveSpecifier({fromRel:e.from,specifier:parsed.specifier,manifest,aliases});
  if (target?.status !== 'MODULE_RESOLVED' || target.target !== e.to) throw Error('IMPORT_TARGET');
}
for (const ranking of Object.values(evaluation.rankings)) {
  if (new Set(ranking.map(([p])=>p)).size !== graph.seeds.length ||
      ranking.some(([p,score])=>!graph.seeds.some(s=>s.path===p) || !Number.isFinite(score)))
    throw Error('RANKING_UNIVERSE');
}
const receipt={schema:'atlas.wave48.query-graph-readback.v1',graphSha256:hash(graphBytes),
  evaluationSha256:hash(evaluationBytes),verifiedNodes:nodes.size,verifiedEdges:graph.edges.length,
  comparedLanes:Object.keys(evaluation.rankings),graphAdmission:false,productionAdmission:false};
writeFileSync('.tmp/review/wave48-query-graph-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
