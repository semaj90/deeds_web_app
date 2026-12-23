import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const sha=b=>createHash('sha256').update(b).digest('hex');
const read=p=>readFileSync('.tmp/review/'+p);
const raw=read('wave35-hybrid-fusion-diagnostic-v1.json'), report=JSON.parse(raw);
const tournamentRaw=read('wave35-same-model-tournament-v2.json'), tournament=JSON.parse(tournamentRaw);
assert.equal(report.tournamentSha256,sha(tournamentRaw));
assert.equal(report.results.length,500);
let candidates=0, shared=0;
for (const [i,r] of report.results.entries()) {
  const dense=tournament.results[i]; assert.equal(r.taskKey,dense.taskKey); assert.equal(r.querySha256,dense.querySha256);
  assert.deepEqual(r.dense,dense.top10[0].map(h=>[h.id,h.score]));
  const expected=new Map();
  for (const [lane,hits] of [['dense',r.dense],['lexical',r.lexical]]) {
    const seen=new Set();
    const ordered=[...hits].sort((a,b)=>Math.abs(b[1]-a[1])>1e-12 ? b[1]-a[1] : (`diagnostic:${a[0]}::chunk:${a[0]}`).localeCompare(`diagnostic:${b[0]}::chunk:${b[0]}`));
    ordered.forEach(([id,score],rank)=>{
      assert.ok(!seen.has(id) && Number.isFinite(score)); seen.add(id);
      const entry=expected.get(id)??{score:0,lanes:[]};
      entry.score+=1/(61+rank); entry.lanes.push([lane,rank+1]); expected.set(id,entry);
    });
  }
  assert.equal(r.fused.length,expected.size);
  const seen=new Set();
  for (const hit of r.fused) {
    const e=expected.get(hit.id); assert.ok(e && !seen.has(hit.id)); seen.add(hit.id);
    assert.ok(Math.abs(hit.score-e.score)<1e-12);
    assert.deepEqual(hit.lanes.map(l=>[l.lane,l.rank]).sort(),e.lanes.sort());
    if(e.lanes.length===2) shared++;
  }
  candidates+=seen.size;
}
const result={schema:'atlas.wave35.hybrid-fusion-readback.v1',reportSha256:sha(raw),queries:500,
  candidateObservations:candidates,sharedObservations:shared,rrfParity:true,productionAdmission:false,
  deployedParadeDb:false,relevanceMetrics:null};
writeFileSync('.tmp/review/wave35-hybrid-fusion-readback-v1.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
