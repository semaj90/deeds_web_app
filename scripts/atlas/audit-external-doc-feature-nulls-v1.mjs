import fs from 'node:fs';
import { createHash } from 'node:crypto';

const sha = x => 'sha256:' + createHash('sha256').update(x).digest('hex');
const input = process.argv[2] ?? '.tmp/review/external-doc-ordinal-universe-v1.json';
const output = process.argv[3] ?? '.tmp/review/external-doc-feature-nulls-v1.json';
const bytes = fs.readFileSync(input);
const corpus = JSON.parse(bytes);
const { checksum, ...body } = corpus;
if (corpus.schema !== 'atlas.external-doc-ordinal-universe.v1' || sha(JSON.stringify(body)) !== checksum)
  throw new Error('EXTERNAL_DOC_MANIFEST_CHECKSUM_INVALID');
const ownerPath = 'sveltekit-frontend/src/lib/server/atlas/contracts/feature-extraction-v1.ts';
const owner = fs.readFileSync(ownerPath, 'utf8');
const match = /export const CANDIDATE_FEATURE_NAMES = \[([\s\S]*?)\] as const/.exec(owner);
if (!match) throw new Error('CANDIDATE_FEATURE_NAMES_NOT_FOUND');
const names = [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
if (names.length !== 25 || new Set(names).size !== names.length) throw new Error('FEATURE_SCHEMA_CHANGED');
const ordinalMap = corpus.entries.map(({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte }) =>
  ({ ordinal, chunkId, pageId, chunkEvidenceRevision, pageEvidenceRevision, chunkDigest, startByte, endByte }));
if (sha(JSON.stringify(ordinalMap)) !== corpus.ordinalMapSha256) throw new Error('ORDINAL_MAP_CHECKSUM_INVALID');
const seen = new Set();
const rows = corpus.entries.map((entry, index) => {
  if (entry.ordinal !== index || seen.has(entry.chunkId)) throw new Error('ORDINAL_IDENTITY_INVALID');
  seen.add(entry.chunkId);
  const reasons = names.map(name => {
    if (name === 'semantic_similarity_768') return entry.embeddingPresent
      ? 'QUERY_AND_COMPATIBLE_EG2_LINEAGE_UNQUALIFIED' : 'MISSING_EMBEDDING';
    if (name === 'lexical_score') return entry.lexicalPresent ? 'QUERY_SCORE_NOT_COMPUTED' : 'MISSING_LEXICAL_INDEX';
    if (name === 'source_revision_match' || name === 'representation_revision_match') return 'REQUEST_BINDING_NOT_VERIFIED';
    return 'NO_QUALIFIED_FEATURE_PRODUCER';
  });
  return { ordinal: index, chunkId: entry.chunkId, values: names.map(() => null), presenceMask: names.map(() => 0), missingReasons: reasons };
});
const report = {
  schema: 'atlas.external-doc-feature-nulls.v1', proposalOnly: true, writesPerformed: false,
  inputSha256: sha(bytes), corpusChecksum: checksum, ordinalMapSha256: corpus.ordinalMapSha256,
  featureOwnerSha256: sha(owner), featureNames: names, featureNamesSha256: sha(JSON.stringify(names)),
  coverage: names.map((name, i) => ({ name, declared: rows.length, computed: 0, sourceQualified: 0, consumed: 0,
    missing: rows.filter(r => r.presenceMask[i] === 0).length,
    reasons: Object.fromEntries([...new Set(rows.map(r => r.missingReasons[i]))].map(reason =>
      [reason, rows.filter(r => r.missingReasons[i] === reason).length])) })),
  rows,
};
const serialized = JSON.stringify(report) + '\n';
fs.writeFileSync(output, serialized);
console.log(JSON.stringify({ output, sha256: sha(serialized), rows: rows.length, columns: names.length }));
