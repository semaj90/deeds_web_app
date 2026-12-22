import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import assert from 'node:assert/strict';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'), read=p=>readFileSync(p);
const req=createRequire(resolve('claude-mem/package.json'));
const {default:remark}=await import(pathToFileURL(req.resolve('remark-parse')).href);
const {unified}=await import(pathToFileURL(req.resolve('unified')).href);
const parser=unified().use(remark);
const raw=read('.tmp/review/wave35-bidirectional-source-graph-v1.json'), g=JSON.parse(raw);
const corpusRaw=read('.tmp/review/wave35-structural-corpus-v1.json'), corpus=JSON.parse(corpusRaw);
assert.equal(g.corpusSha256,sha(corpusRaw));
assert.equal(g.seedReceiptSha256,sha(read('.tmp/review/wave35-corpus-link-fanout-v1.json')));
const members=new Map(corpus.rows.map(r=>[r.canonicalId,r])), nodes=new Map(g.nodes.map(n=>[n.id,n]));
assert.equal(nodes.size,g.nodes.length);
assert.ok(nodes.size<=512 && g.seeds.length<=100 && g.seeds.every(s=>nodes.has(s)));
const root=realpathSync('.'), manifest=new Map(execFileSync('git',['ls-files','-z'],{maxBuffer:16000000}).toString().split('\0').filter(Boolean).map(p=>[p,true]));
for (const n of nodes.values()) {
  const m=members.get(n.id), path=realpathSync(resolve(root,n.sourceRef)), rel=relative(root,path);
  if (!m || rel.startsWith('..') || isAbsolute(rel)) throw Error('SCOPE');
  for(const k of ['sourceRef','sourceRevision','workspaceRevision','byteStart','byteEnd','contentSha256']) assert.equal(n[k],m[k]);
  const bytes=read(path); assert.equal('sha256:'+sha(bytes),n.sourceRevision);
  assert.equal(sha(bytes.subarray(n.byteStart,n.byteEnd)),n.contentSha256);
}
for(const e of g.edges) {
  const a=nodes.get(e.from),b=nodes.get(e.to);
  assert.ok(a && b && a.id!==b.id && e.sourceRef===a.sourceRef && e.sourceRevision===a.sourceRevision);
  assert.ok(a.byteStart<=e.start && e.end<=a.byteEnd);
  const bytes=read(resolve(root,a.sourceRef)), source=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  assert.equal(sha(bytes.subarray(e.start,e.end)),e.spanSha256);
  const matches=[];
  if(e.predicate==='MARKDOWN_LINKS_TO') {
    function visit(n) { if(n.type==='link') matches.push({start:n.position.start.offset,end:n.position.end.offset,
      target:relative(root,resolve(root,dirname(a.sourceRef),decodeURIComponent(n.url.split(/[?#]/)[0]))).replaceAll('\\','/')});
      for(const c of n.children??[]) visit(c); }
    visit(parser.parse(source));
  } else if(e.predicate==='STATIC_MODULE_IMPORT') {
    const ast=ts.createSourceFile(a.sourceRef,source,ts.ScriptTarget.Latest,true);
    for(const n of ast.statements) if(ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier))
      matches.push({start:n.getStart(ast),end:n.end,target:resolveSpecifier({fromRel:a.sourceRef,specifier:n.moduleSpecifier.text,manifest}).target});
  } else throw Error('PREDICATE');
  assert.ok(matches.some(m=>Buffer.byteLength(source.slice(0,m.start))===e.start &&
    Buffer.byteLength(source.slice(0,m.end))===e.end && m.target===b.sourceRef),'EDGE_TARGET');
}
const edgeSet=new Set(g.edges.map(e=>JSON.stringify(e)));
for(const path of g.paths) {
  assert.ok(path.length>0 && path.length<=2 && g.seeds.includes(path[0].from));
  for(const [i,s] of path.entries()) {
    assert.ok(edgeSet.has(JSON.stringify(s.edge)) && (!i || path[i-1].to===s.from));
    assert.ok(s.direction==='FORWARD' ? s.from===s.edge.from && s.to===s.edge.to :
      s.direction==='REVERSE' && s.from===s.edge.to && s.to===s.edge.from);
  }
}
const receipt={schema:'atlas.wave35.bidirectional-source-graph-readback.v1',inputSha256:sha(raw),
  nodes:nodes.size,verifiedEdges:g.edges.length,verifiedPaths:g.paths.length,
  reverseSteps:g.paths.flat().filter(s=>s.direction==='REVERSE').length,graphAdmission:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-bidirectional-source-graph-readback-v1.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
