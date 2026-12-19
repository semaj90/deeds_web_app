import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { adaptTreeSitterEvidence } from './lib/treesitter-structural-observation-v1.mjs';
import { formatEg2DocumentInputV1, planReplacementChunksV1, replacementQdrantIdV1 } from './lib/eg2-rechunk-plan-v1.mjs';
import { qualifyChunkSourceSpanV1 } from './lib/chunk-source-span-v1.mjs';
import { tokenizeInBoundedBatchesV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';

const [snapshotPath, output] = process.argv.slice(2);
if (!snapshotPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) {
  throw new Error('USAGE: snapshot.json .tmp/review/new-report.json');
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const snapshotBytes = readFileSync(snapshotPath);
const snapshot = JSON.parse(snapshotBytes.toString('utf8'));
const admissionBytes = readFileSync('.tmp/atlas/readmit-r5/admission.json');
const preflightBytes = readFileSync('.tmp/atlas/readmit-r5/preflight.json');
validateCurrentSourceAuthorityInputsV1({ admission: JSON.parse(admissionBytes), preflight: JSON.parse(preflightBytes),
  manifest: snapshot, admissionReceiptSha256: sha(admissionBytes), preflightSha256: sha(preflightBytes),
  manifestSha256: sha(snapshotBytes) });
if (!Array.isArray(snapshot.sources) || !/^sha256:[a-f0-9]{64}$/.test(snapshot.snapshotRevision ?? '')) {
  throw new Error('SNAPSHOT_INVALID');
}
const health = await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) }).then(r => {
  if (!r.ok) throw new Error('TOKENIZER_HEALTH_UNAVAILABLE');
  return r.json();
});
if (health.status !== 'ok' || !/^[a-f0-9]{64}$/.test(health.artifacts?.tokenizer_sha256 ?? '')) {
  throw new Error('TOKENIZER_LINEAGE_REQUIRED');
}
const countTokens = async texts => (await tokenizeInBoundedBatchesV1({
  texts, maxBatch: Math.min(4, health.max_batch), maxTokens: health.max_tokens,
  expectedModelId: health.model_id,
  requestSlice: async slice => {
    const response = await fetch('http://127.0.0.1:8094/tokenize', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: slice }), signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`TOKENIZE_HTTP_${response.status}`);
    const data = await response.json();
    if (data.tokenizer_sha256 !== health.artifacts.tokenizer_sha256) throw new Error('TOKENIZER_CHANGED');
    return data;
  },
})).tokenCounts;
// Small fixed selection, with byte identity checked against the captured snapshot.
const refs = [
  'scripts/atlas/lib/treesitter-structural-observation-v1.mjs',
  'python/atlas_graph_runtime/packed_feature_block_v1.py',
];
const results = [];
for (const ref of refs) {
  const entry = snapshot.sources.find(s => s.repositoryId === 'repo:root' && s.sourceRef === ref);
  const bytes = readFileSync(resolve(ref));
  const revision = 'sha256:' + sha(bytes);
  if (!entry || entry.sourceRevision !== revision) throw new Error('SOURCE_SNAPSHOT_MISMATCH:' + ref);
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const language = extname(ref) === '.py' ? 'python' : 'javascript';
  const response = await fetch('http://127.0.0.1:8095/ast/chunk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ source, language, filePath: ref, sourceRef: ref,
      sourceRevision: revision, workspaceRevision: snapshot.snapshotRevision }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`AST_HTTP_${response.status}`);
  const raw = await response.json();
  if (raw.source_revision !== revision || raw.source_ref !== ref || raw.workspace_revision !== snapshot.snapshotRevision) {
    throw new Error('AST_SOURCE_ECHO_MISMATCH');
  }
  const ast = adaptTreeSitterEvidence({ sourceRef: ref, sourceRevision: revision, response: raw });
  const valid = ast.chunks.filter(c => c.startByte >= 0 && c.endByte > c.startByte && c.endByte <= bytes.length
    && Buffer.from(bytes.subarray(c.startByte, c.endByte).toString('utf8'), 'utf8').equals(bytes.subarray(c.startByte, c.endByte)));
  const structural = valid.filter(c => c.name).slice(0, 12);
  const counts = structural.length ? await countTokens(structural.map(c =>
    formatEg2DocumentInputV1(ref, bytes.subarray(c.startByte, c.endByte).toString('utf8')))) : [];
  const oversizedRepairs = [];
  for (const [index, node] of structural.entries()) {
    if (counts[index] <= 512) continue;
    const parentBytes = bytes.subarray(node.startByte, node.endByte);
    const plan = await planReplacementChunksV1({ sourceBytes: parentBytes, sourceRef: ref, countTokens,
      maxTokens: 512, size: 800, overlap: 0 });
    const children = plan.chunks.map(chunk => {
      const startByte = node.startByte + chunk.span.startByte;
      const endByte = node.startByte + chunk.span.endByte;
      const span = qualifyChunkSourceSpanV1({ sourceBytes: bytes, chunkContent: chunk.content, sourceRef: ref, startByte, endByte });
      if (span.status !== 'BYTE_MATCH_NOT_ADMITTED' || span.sourceRevision !== revision || chunk.tokenCount > 512) {
        throw new Error('STRUCTURAL_CHILD_SPAN_INVALID');
      }
      return { startByte, endByte, tokenCount: chunk.tokenCount, contentHash: chunk.contentHash,
        qdrantId: replacementQdrantIdV1({ sourceRef: ref, sourceRevision: revision, startByte, endByte }) };
    });
    let cursor = node.startByte;
    for (const child of children) {
      if (child.startByte < cursor || child.endByte > node.endByte || child.startByte > cursor) {
        throw new Error('STRUCTURAL_CHILD_COVERAGE_INVALID');
      }
      cursor = child.endByte;
    }
    if (cursor !== node.endByte) throw new Error('STRUCTURAL_CHILD_COVERAGE_INCOMPLETE');
    oversizedRepairs.push({ parentEvidenceKey: node.evidenceKey, parentStartByte: node.startByte,
      parentEndByte: node.endByte, originalTokens: counts[index], children });
  }
  const windows = await planReplacementChunksV1({ sourceBytes: bytes, sourceRef: ref, countTokens,
    maxTokens: 512, size: 800, overlap: 100 });
  results.push({ ref, sourceRevision: revision, language, syntaxStatus: ast.syntaxStatus,
    astObserved: ast.chunks.length, validByteSpans: valid.length, sampledNamedSpans: structural.length,
    namedSpanTokens: counts, namedOver512: counts.filter(n => n > 512).length, oversizedRepairs,
    windowCount: windows.chunks.length, windowMaxTokens: Math.max(0, ...windows.chunks.map(c => c.tokenCount)),
    windowInputDigests: windows.chunks.map(c => sha(formatEg2DocumentInputV1(ref, c.content))),
    observationChecksum: ast.observationChecksum });
}
const report = { schema: 'atlas.ast-eg2-chunk-boundaries-canary.v1', snapshotRevision: snapshot.snapshotRevision,
  tokenizerSha256: health.artifacts.tokenizer_sha256, modelId: health.model_id, results,
  writesPerformed: false, canonicalAdmission: false,
  limitations: ['Named AST spans are a bounded sample and may overlap.', 'Window sizes are character-based with tokenizer-enforced 512-token cap.', 'No embeddings generated or persisted.'] };
const json = JSON.stringify(report, null, 2);
writeFileSync(output, json, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(json), files: results.length, writesPerformed: false }));
