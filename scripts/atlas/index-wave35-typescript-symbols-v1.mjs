import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { Project, SyntaxKind, ts } from 'ts-morph';
import { extractSymbolsViaAstGrep, isAstGrepAvailable } from './lib/ast-grep-symbol-extraction.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const corpus=JSON.parse(readFileSync('.tmp/review/wave35-structural-corpus-v1.json','utf8'));
if(sha(JSON.stringify(corpus.rows))!==corpus.rowsSha256) throw Error('CORPUS_CHECKSUM');
const root=realpathSync('.'), project=new Project({useInMemoryFileSystem:true,compilerOptions:{allowJs:true,noResolve:true}});
const results=[];
for(const row of corpus.rows) {
  const ext=extname(row.sourceRef).toLowerCase();
  if(!['.ts','.mts','.cts','.tsx','.js','.mjs','.cjs'].includes(ext)) continue;
  const path=realpathSync(resolve(root,row.sourceRef)), rel=relative(root,path);
  if(rel.startsWith('..')||isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes=readFileSync(path);
  if('sha256:'+sha(bytes)!==row.sourceRevision) throw Error('SOURCE_DRIFT');
  const content=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const file=project.createSourceFile('/'+row.sourceRef,content,{overwrite:true});
  const nodes=file.getDescendants().filter(n=>[SyntaxKind.FunctionDeclaration,SyntaxKind.ClassDeclaration,
    SyntaxKind.InterfaceDeclaration,SyntaxKind.MethodDeclaration,SyntaxKind.TypeAliasDeclaration,
    SyntaxKind.EnumDeclaration,SyntaxKind.VariableDeclaration].includes(n.getKind()));
  const declarations=[];
  for(const n of nodes) {
    const name=n.getName?.(); if(!name) continue;
    const start=Buffer.byteLength(content.slice(0,n.getStart())), end=Buffer.byteLength(content.slice(0,n.getEnd()));
    if(start>=row.byteEnd||end<=row.byteStart) continue;
    declarations.push({name,kind:n.getKindName(),byteStart:start,byteEnd:end,sha256:sha(bytes.subarray(start,end)),
      exported:n.getFirstAncestorByKind(SyntaxKind.SourceFile)?Boolean(n.isExported?.()):false});
  }
  const grep=ext==='.ts'||ext==='.js' ? extractSymbolsViaAstGrep(content,ext==='.ts'?'typescript':'javascript') : null;
  const verifiedGrep=(grep?.observations??[]).filter(x=>x.spanVerified&&x.startByte<row.byteEnd&&x.endByte>row.byteStart)
    .map(({kind,symbol,startByte,endByte})=>({kind,symbol,startByte,endByte}));
  results.push({candidateId:row.rowId,sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,
    workspaceRevision:row.workspaceRevision,compilerVersion:ts.version,language:ext,canonicalSymbolId:null,
    symbolVersionId:null,declarations,astGrep:grep?.method??null,verifiedGrep});
  project.removeSourceFile(file);
}
const report={schema:'atlas.wave35.typescript-symbol-observations.v1',results,astGrepAvailable:isAstGrepAvailable(),
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
const json=JSON.stringify(report,null,2)+'\n';
writeFileSync('.tmp/review/wave35-typescript-symbol-observations-v1.json',json);
console.log(JSON.stringify({files:results.length,declarations:results.reduce((n,r)=>n+r.declarations.length,0),
  astGrepAvailable:report.astGrepAvailable,sha256:sha(json)}));
