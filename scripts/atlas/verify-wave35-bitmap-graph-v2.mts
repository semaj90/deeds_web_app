import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { materializeCandidateOrdinalMap } from '../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js';
import { buildCandidateOrdinalBitsetSelectionV1, compileCandidateOrdinalBitsetGateV1,
  encodeCandidateValkeyBitmapV1, decodeCandidateValkeyBitmapV1 } from '../../sveltekit-frontend/src/lib/server/atlas/features/candidate-ordinal-bitset-selection-v1.js';

const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const read = (p: string) => readFileSync('.tmp/review/' + p);
const bytes = read('wave35-bitmap-source-graph-v2.json'), graph = JSON.parse(bytes.toString());
const corpusBytes = read('wave35-structural-corpus-v1.json'), corpus = JSON.parse(corpusBytes.toString());
assert.equal(graph.corpusSha256, sha(corpusBytes));
assert.equal(graph.bitmapProof.candidateSnapshotRevision, 'sha256:' + sha(corpusBytes));
const workspaceRevision = graph.bitmapProof.workspaceRevision;
const map = materializeCandidateOrdinalMap({workspaceRevision, candidateSnapshotRevision:'sha256:'+sha(corpusBytes),
  producerRevision:'wave35-source-graph-diagnostic-v2', candidates:corpus.rows.map((n: any)=>({canonicalId:n.canonicalId,
    sourceRef:n.sourceRef, packetKey:null, treeNodeId:null, symbolVersionId:null, workspaceRevision:n.workspaceRevision,
    sourceRevision:n.sourceRevision, graphRevision:null, semanticRevision:null, degradedIdentity:true,
    evidenceRefs:['sha256:'+n.contentSha256], representationBindings:[] })) });
assert.equal(map.ordinalMapChecksum, graph.bitmapProof.ordinalMapChecksum);
const selection = buildCandidateOrdinalBitsetSelectionV1({ordinalMap:map, selectedOrdinals:map.candidates.map(c=>c.candidateOrdinal)});
const wire = encodeCandidateValkeyBitmapV1({ordinalMap:map, selection});
assert.equal(sha(wire), graph.bitmapProof.valkeyBitmapSha256);
assert.deepEqual(decodeCandidateValkeyBitmapV1({ordinalMap:map, manifest:selection.manifest, bytes:wire}).bytea, selection.bytea);
const nodes = new Set<string>(graph.nodes.map((n: any)=>n.id));
const byId = new Map(map.candidates.map(c=>[c.canonicalId,c.candidateOrdinal]));
assert.ok(nodes.size<=512 && graph.seeds.length<=100 && [...nodes].every(id=>byId.has(id)));
const counts = new Map<string,Set<string>>();
for (const path of graph.paths) {
  assert.ok(path.length>0 && path.length<=2 && graph.seeds.includes(path[0].from));
  for (const [i,s] of path.entries()) {
    assert.ok(nodes.has(s.from) && nodes.has(s.to) && (!i || path[i-1].to===s.from));
    const targets=counts.get(s.from)??new Set<string>(); targets.add(s.to); counts.set(s.from,targets);
  }
}
assert.ok([...counts.values()].every(s=>s.size<=8));
// An excluded ordinal must be rejected even when it is a valid source identity.
const subset = buildCandidateOrdinalBitsetSelectionV1({ordinalMap:map, selectedOrdinals:[0,7,8,15,16,2047]});
const gate = compileCandidateOrdinalBitsetGateV1({ordinalMap:map, selection:subset});
assert.deepEqual(gate.filterTileOrdinals([0,1,7,8,15,16,2047],7),[0,7,8,15,16,2047]);
const result={schema:'atlas.wave35.bitmap-graph-readback.v2',graphSha256:sha(bytes),ordinalMapChecksum:map.ordinalMapChecksum,
  candidateCount:map.rowCount,nodes:nodes.size,paths:graph.paths.length,bitmapRoundtrip:true,exclusionNegativeControl:true,
  authorizationVerified:false,graphAdmission:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-bitmap-graph-readback-v2.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result));
