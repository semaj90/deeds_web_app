import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/';
const sourceBytes = readFileSync(root+'wave35-external-doc-source-v1.json');
const planBytes = readFileSync(root+'wave35-null-doc-embedding-plan-v1.json');
const probeBytes = readFileSync(root+'wave35-null-doc-embedding-cpu-probe-v1.json');
const repeatBytes = readFileSync(root+'wave35-null-doc-embedding-cpu-repeat-v1.json');
const source = JSON.parse(sourceBytes), plan = JSON.parse(planBytes);
const a = JSON.parse(probeBytes), b = JSON.parse(repeatBytes);
for (const p of [a,b]) {
  if (p.sourceSha256 !== sha(sourceBytes) || p.planSha256 !== sha(planBytes) ||
      p.writesPerformed !== false || p.canonicalAuthority !== false ||
      p.recipe.profile !== 'eg2-onnx-q8-mrl-768' || p.recipe.prompt_name !== 'Document' ||
      p.recipe.dimensions !== 768 || JSON.stringify(p.recipe.execution_providers) !== '["CPUExecutionProvider"]')
    throw Error('RECIPE_BINDING');
  for (const key of ['artifact_manifest_sha256','tokenizer_sha256'])
    if (!/^[a-f0-9]{64}$/.test(p.recipe[key] ?? '')) throw Error('ARTIFACT_DIGEST');
}
const byId = new Map(source.rows.map(r => [r.chunk_id,r]));
if (a.rows.length !== plan.candidates.length || b.rows.length !== a.rows.length) throw Error('COUNT');
for (let i=0; i<a.rows.length; i++) {
  const x=a.rows[i], y=b.rows[i], r=byId.get(x.chunkId);
  if (!r || r.embedding_present || x.chunkId !== plan.candidates[i].chunkId || x.chunkId !== y.chunkId ||
      x.chunkSha256 !== sha(Buffer.from(r.text)) || x.chunkSha256 !== y.chunkSha256 ||
      !/^[a-f0-9]{64}$/.test(x.inputSha256) || !/^[a-f0-9]{64}$/.test(x.vectorF32leSha256) ||
      x.inputSha256 !== y.inputSha256 || x.vectorF32leSha256 !== y.vectorF32leSha256)
    throw Error('REPEAT_BINDING');
}
for (const key of ['artifact_manifest_sha256','tokenizer_sha256','worker_instance_id'])
  if (a.recipe[key] !== b.recipe[key]) throw Error('WORKER_CHANGED');
const receipt = {schema:'atlas.wave35.null-doc-cpu-readback.v1', probeSha256:sha(probeBytes),
  repeatSha256:sha(repeatBytes), rows:a.rows.length, exactInputAndVectorDigestMatches:a.rows.length,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false, writesPerformed:false};
writeFileSync(root+'wave35-null-doc-cpu-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
