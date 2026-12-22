import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
const sha = b=>createHash('sha256').update(b).digest('hex');
const root=realpathSync(process.cwd());
const raw=readFileSync('.tmp/review/wave35-program-v1.json');
const program=JSON.parse(raw);
const cache=new Map(), rows=[], rejected={};
for(const t of [...program.tasks].sort((a,b)=>a.taskKey.localeCompare(b.taskKey))) {
  if(t.state!=='OPEN' || t.mutationClass!=='CODE_ONLY' || t.executionState!=='ACTIONABLE') continue;
  try {
    if(!t.source.startsWith('openspec/changes/') || !t.source.endsWith('/tasks.md')) throw Error('SOURCE_SCOPE');
    const file=realpathSync(resolve(root,t.source)), rel=relative(root,file);
    if(rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
    if(!cache.has(file)) cache.set(file,readFileSync(file));
    const bytes=cache.get(file), lines=bytes.toString('utf8').split(/\r?\n/);
    const line=lines[t.line-1];
    if(!line || !line.includes('[ ]')) throw Error('CHECKBOX_DRIFT');
    const title=line.replace(/^.*?\[ \]\s*/,'').replace(/\*\*/g,'').trim();
    if(title.length<20 || title.length>500) throw Error('TITLE_BOUND');
    rows.push({taskKey:t.taskKey,taskRevision:t.taskIdentity.taskRevision,source:t.source,line:t.line,
      sourceSha256:sha(bytes),lineSha256:sha(line),query:title,querySha256:sha(title),
      owner:t.owner,gateState:t.gateState,dependencies:t.effectiveDependencies,
      relevanceLabel:null,executionAuthorized:false});
    if(rows.length===500) break;
  } catch(e) { rejected[e.message]=(rejected[e.message]??0)+1; }
}
const repair=rows.filter(r=>r.gateState==='READY' && !r.dependencies.length).slice(0,40);
const report={schema:'atlas.wave35.task-evaluation-proposals.v1',programSha256:sha(raw),
  queries:rows,queryTarget:500,repairCandidates:repair,repairTarget:40,rejected,
  reviewedLabels:0,executionAuthorized:false,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
report.rowsSha256=sha(JSON.stringify(rows));
writeFileSync('.tmp/review/wave35-task-evaluation-proposals-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({queries:rows.length,repairCandidates:repair.length,rejected}));
