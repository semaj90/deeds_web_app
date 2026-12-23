import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {canonicalJsonStringify,sha256Hex} from '../../sveltekit-frontend/src/lib/server/retrieval/mcp-registry-checksum-v1.js';
const read=p=>readFileSync('.tmp/review/'+p);
const a=JSON.parse(read('wave35-mcp-live-inventory-followup-v1.json'));
const raw=read('wave35-mcp-live-inventory-followup-v2.json'), b=JSON.parse(raw);
assert.ok(a.allReachable && b.allReachable);
const surfaces={};
for (const [key,entry] of Object.entries(b.servers)) {
  assert.equal(entry.status,'REACHABLE');
  const {toolSurfaceRevision,discoveredAt,...body}=entry.surface;
  assert.equal(sha256Hex(canonicalJsonStringify(body)),toolSurfaceRevision);
  assert.equal(body.toolCount,body.tools.length);
  assert.equal(new Set(body.tools.map(t=>t.ref.toolName)).size,body.toolCount);
  const previous=a.servers[key].surface;
  assert.equal(previous.toolSurfaceRevision,toolSurfaceRevision);
  surfaces[key]={count:body.toolCount,revision:toolSurfaceRevision,stable:true,
    toolNames:body.tools.map(t=>t.ref.toolName).filter(n=>/search_tools|keyword_corpus_search/.test(n))};
}
const result={schema:'atlas.wave35.mcp-live-readback.v1',inventorySha256:createHash('sha256').update(raw).digest('hex'),
  surfaces,transport:'ATLAS_TOOLS_STDIO_AND_TRACE_HTTP',toolCalls:0,authorizationProven:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-mcp-live-readback-v1.json',JSON.stringify(result,null,2)+String.fromCharCode(10),{flag:'wx'});
console.log(JSON.stringify(result));
