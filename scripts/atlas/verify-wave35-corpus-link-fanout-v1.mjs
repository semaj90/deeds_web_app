import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const requireDocs = createRequire(resolve('claude-mem/package.json'));
const { default: remarkParse } = await import(pathToFileURL(requireDocs.resolve('remark-parse')).href);
const { unified } = await import(pathToFileURL(requireDocs.resolve('unified')).href);
const parser = unified().use(remarkParse);
const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const raw = read('.tmp/review/wave35-corpus-link-fanout-v1.json'), graph = JSON.parse(raw);
const corpusBytes = read('.tmp/review/wave35-structural-corpus-v1.json'), corpus = JSON.parse(corpusBytes);
if (sha(corpusBytes) !== graph.corpusSha256 || sha(read('.tmp/review/wave35-current-program-v2.json')) !== graph.boardSha256)
  throw Error('INPUT_DRIFT');
const root = realpathSync('.');
const manifest = new Map(execFileSync('git', ['ls-files','--cached','-z'], { maxBuffer: 32*1024*1024 }).toString().split('\0').filter(Boolean).map(p => [p,true]));
const members = new Map(corpus.rows.map(r => [r.canonicalId, r]));
const nodes = new Map(graph.nodes.map(n => [n.id,n]));
if (nodes.size !== graph.nodes.length || nodes.size > 512 || graph.seeds.length > 100 || graph.seeds.some(s => !nodes.has(s))) throw Error('NODE_SCOPE');
for (const n of nodes.values()) {
  const m = members.get(n.id), path = realpathSync(resolve(root,n.sourceRef)), rel = relative(root,path);
  if (!m || rel.startsWith('..') || isAbsolute(rel) || ['sourceRef','sourceRevision','workspaceRevision','byteStart','byteEnd','contentSha256'].some(k => m[k] !== n[k])) throw Error('MEMBERSHIP');
  const bytes = read(path);
  if ('sha256:' + sha(bytes) !== n.sourceRevision || sha(bytes.subarray(n.byteStart,n.byteEnd)) !== n.contentSha256) throw Error('SOURCE_DRIFT');
}
const outDegree = new Map();
for (const e of graph.edges) {
  const from = nodes.get(e.from), to = nodes.get(e.to);
  if (!from || !to || from === to || e.sourceRef !== from.sourceRef || e.sourceRevision !== from.sourceRevision ||
      e.start < from.byteStart || e.end > from.byteEnd) throw Error('EDGE_SCOPE');
  const bytes = read(resolve(root,from.sourceRef)), text = bytes.toString('utf8');
  if (sha(bytes.subarray(e.start,e.end)) !== e.spanSha256) throw Error('EDGE_BYTES');
  let target = null;
  if (e.predicate === 'STATIC_MODULE_IMPORT') {
    const ast = ts.createSourceFile(from.sourceRef,text,ts.ScriptTarget.Latest,true);
    const n = ast.statements.find(n => ts.isImportDeclaration(n) && Buffer.byteLength(text.slice(0,n.getStart(ast))) === e.start && Buffer.byteLength(text.slice(0,n.end)) === e.end);
    if (n && ts.isStringLiteral(n.moduleSpecifier)) target = resolveSpecifier({ fromRel: from.sourceRef, specifier: n.moduleSpecifier.text, manifest }).target;
  } else if (e.predicate === 'MARKDOWN_LINKS_TO') {
    function visit(n) {
      if (n.type === 'link' && Buffer.byteLength(text.slice(0,n.position.start.offset)) === e.start && Buffer.byteLength(text.slice(0,n.position.end.offset)) === e.end)
        target = relative(root,resolve(root,dirname(from.sourceRef),decodeURIComponent(n.url.split(/[?#]/)[0]))).replaceAll('\\','/');
      for (const child of n.children ?? []) visit(child);
    }
    visit(parser.parse(text));
  }
  if (target !== to.sourceRef.replaceAll('\\','/')) throw Error('TARGET_UNVERIFIED');
  outDegree.set(e.from,(outDegree.get(e.from) ?? 0)+1);
}
if ([...outDegree.values()].some(n => n > 8)) throw Error('FANOUT');
for (const p of graph.paths) if (!p.length || p.length > 2 || !graph.seeds.includes(p[0].from) ||
  p.some((e,i) => !graph.edges.some(x => JSON.stringify(x) === JSON.stringify(e)) || (i > 0 && p[i-1].to !== e.from))) throw Error('PATH');
const report = { schema: 'atlas.wave35.corpus-link-fanout-readback.v1', inputSha256: sha(raw), nodes: nodes.size,
  verifiedEdges: graph.edges.length, verifiedPaths: graph.paths.length, graphAdmission: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-corpus-link-fanout-readback-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
