import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const sourceBytes = readFileSync('.tmp/review/wave35-external-doc-source-v1.json');
const proposalBytes = readFileSync('.tmp/review/wave35-external-doc-proposals-v1.json');
const { checksum, ...source } = JSON.parse(sourceBytes);
const proposal = JSON.parse(proposalBytes);
if (sha(JSON.stringify(source)) !== checksum || sha(sourceBytes) !== proposal.sourceSha256 ||
    source.rows.length !== proposal.rows.length) throw Error('SOURCE_BINDING');
let observations = 0;
for (let i = 0; i < source.rows.length; i++) {
  const s = source.rows[i], p = proposal.rows[i], bytes = Buffer.from(s.text);
  if (p.ordinal !== i || p.chunkId !== s.chunk_id || p.chunkChecksum !== s.chunk_checksum ||
      sha(bytes) !== s.chunk_checksum.replace(/^sha256:/, '') || p.pageEvidenceRevision !== s.page_revision ||
      p.chunkEvidenceRevision !== s.evidence_revision || p.embeddingPresent !== s.embedding_present) throw Error('ROW_BINDING');
  for (const o of p.observations) {
    if (!Number.isSafeInteger(o.chunkByteStart) || !Number.isSafeInteger(o.chunkByteEnd) ||
        o.chunkByteStart < 0 || o.chunkByteEnd > bytes.length || o.chunkByteEnd <= o.chunkByteStart ||
        !bytes.subarray(o.chunkByteStart, o.chunkByteEnd).equals(Buffer.from(o.signature))) throw Error('SIGNATURE_SPAN');
    observations++;
  }
}
const report = { schema: 'atlas.wave35.external-doc-readback.v1', sourceSha256: sha(sourceBytes),
  proposalSha256: sha(proposalBytes), rows: source.rows.length, observations,
  embedded: source.rows.filter(r => r.embedding_present).length,
  nullEmbeddings: source.rows.filter(r => !r.embedding_present).length,
  status: 'BYTE_VERIFIED_PROPOSALS_ONLY', canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave35-external-doc-readback-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
