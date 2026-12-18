// Bounded audit of the existing BM25 owner against an independent Python oracle.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
import { buildBm25CorpusReferenceV1, scoreBm25QueryV1, tokenizeCodeAwareBm25V1 }
  from './sparse/lib/bm25-corpus-reference-v1.mjs';

const hash = b => createHash('sha256').update(b).digest('hex');
const [manifestPath, outputPath, python] = process.argv.slice(2);
if (!manifestPath || !outputPath || !python) throw new Error('MANIFEST_OUTPUT_PYTHON_REQUIRED');
const root = process.cwd(), out = resolve(outputPath), rel = relative(resolve(root, '.tmp/review'), out);
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const bytes = readFileSync(manifestPath), manifest = JSON.parse(bytes);
if (!Array.isArray(manifest.sources) || manifest.sources.length < 2 || manifest.sources.length > 128)
  throw new Error('COHORT_SIZE_INVALID');
const documents = manifest.sources.map((s, ordinal) => {
  const path = resolve(root, s.path), local = relative(root, path);
  if (local.startsWith('..') || isAbsolute(local)) throw new Error('SOURCE_OUTSIDE_REPO');
  const sourceBytes = readFileSync(path);
  if (hash(sourceBytes) !== s.revision) throw new Error('SOURCE_REVISION_MISMATCH');
  const text = sourceBytes.subarray(s.start, s.end).toString('utf8');
  return { ordinal, candidateId: s.path + ':' + s.start, sourceRef: s.path,
    sourceRevision: 'sha256:' + s.revision, workspaceRevision: 'sha256:' + hash(bytes),
    byteStart: s.start, byteEnd: s.end, text, sourceBytes, contentSha256: hash(text) };
});
const reference = buildBm25CorpusReferenceV1(documents);
const queries = manifest.sources.map(s => s.name);
const payload = { documents: documents.map(d => tokenizeCodeAwareBm25V1(d.text)),
  queries: queries.map(tokenizeCodeAwareBm25V1) };
const child = spawnSync(python, ['python/atlas_bm25_scalar_oracle_v1.py'],
  { input: JSON.stringify(payload), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
if (child.status !== 0) throw new Error('PYTHON_ORACLE_FAILED: ' + child.stderr);
const expected = JSON.parse(child.stdout);
let maxError = 0;
queries.forEach((q, i) => {
  for (const row of scoreBm25QueryV1(reference, q).scores) {
    const error = Math.abs(row.score - expected[i][row.ordinal]);
    maxError = Math.max(maxError, error);
    if (error > 1e-5 * Math.max(1, Math.abs(expected[i][row.ordinal]))) throw new Error('BM25_PARITY_FAILED');
  }
});
const report = { schema: 'atlas.bm25-cross-language-audit.v1', authority: 'PROPOSAL_ONLY',
  manifestSha256: hash(bytes), documents: documents.length, queries: queries.length,
  vocabularyRevision: reference.vocabularyRevision, weightingRevision: reference.weightingRevision,
  orderedRowChecksum: reference.orderedRowChecksum, maxScalarError: maxError,
  tokenizerOwner: 'bm25-corpus-reference-v1', datastoreWritesPerformed: false };
writeFileSync(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify(report));
