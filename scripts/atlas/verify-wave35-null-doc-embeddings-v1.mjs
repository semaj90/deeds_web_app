import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-external-doc-source-v1.json');
const planBytes = readFileSync('.tmp/review/wave35-null-doc-embedding-plan-v1.json');
const plan = JSON.parse(planBytes), source = JSON.parse(raw);
if (plan.sourceSha256 !== sha(raw) || plan.writesPerformed !== false ||
    plan.canonicalAuthority !== false) throw Error('PLAN_BINDING');
const expected = new Map(source.rows.filter(r => !r.embedding_present).map(r => [r.chunk_id,r]));
if (expected.size !== plan.candidates.length) throw Error('COVERAGE');
const seen = new Set();
for (const c of plan.candidates) {
  const r = expected.get(c.chunkId);
  if (!r || seen.has(c.chunkId) || c.sourceRef !== r.url || c.pageRevision !== r.page_revision ||
      c.evidenceRevision !== r.evidence_revision || c.chunkSha256 !== sha(Buffer.from(r.text)) ||
      c.expectedEmbedding !== null) throw Error('CANDIDATE_BINDING');
  seen.add(c.chunkId);
}
const receipt = {schema:'atlas.wave35.null-doc-embedding-readback.v1', planSha256:sha(planBytes),
  sourceSha256:sha(raw), candidatesVerified:seen.size, embeddingsGenerated:0, writesPerformed:false,
  canonicalAuthority:false, productionAdmission:false, trainingEligible:false};
writeFileSync('.tmp/review/wave35-null-doc-embedding-readback-v1.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
