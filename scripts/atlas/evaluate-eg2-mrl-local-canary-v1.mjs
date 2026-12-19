import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validateEmbeddingResponseV1, validateTokenizeResponseV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { formatEg2DocumentInputV1 } from './lib/eg2-rechunk-plan-v1.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const base = 'http://127.0.0.1:8094';
const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
if (health.status !== 'ok' || !health.providers?.includes('CPUExecutionProvider') ||
    !/^[a-f0-9]{64}$/.test(health.artifacts?.tokenizer_sha256 ?? '')) throw Error('CPU_WORKER_IDENTITY_REQUIRED');
const refs = ['scripts/atlas/lib/treesitter-structural-observation-v1.mjs', 'python/atlas_graph_runtime/packed_feature_block_v1.py',
  'scripts/atlas/lib/eg2-rechunk-plan-v1.mjs', 'scripts/atlas/sparse/lib/bm25-corpus-reference-v1.mjs'];
const documents = refs.map(ref => {
  const bytes = readFileSync(ref);
  // Bound the canary to an exact UTF-8 prefix and retain its source identity.
  const text = [...new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)].slice(0, 500).join('');
  return { ref, sourceRevision: `sha256:${sha(bytes)}`, input: formatEg2DocumentInputV1(ref, text) };
});
async function post(path, body) {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw Error(`CPU_WORKER_HTTP_${r.status}`);
  const data = await r.json();
  if (data.model_id !== health.model_id || data.tokenizer_sha256 !== health.artifacts.tokenizer_sha256 ||
      data.artifact_manifest_sha256 !== health.artifact_manifest_sha256) throw Error('CPU_WORKER_IDENTITY_CHANGED');
  return data;
}
async function embed(inputs) {
  const vectors = [];
  for (const input of inputs) {
    const tok = validateTokenizeResponseV1(await post('/tokenize', { texts: [input] }), 1, health.max_tokens);
    if (tok.wouldTruncate[0]) throw Error('CANARY_INPUT_TRUNCATED');
    const payload = await post('/embed', { texts: [input], dims: [768] });
    if (payload.input_sha256?.[0] !== sha(input)) throw Error('EMBED_INPUT_DIGEST_MISMATCH');
    vectors.push(validateEmbeddingResponseV1(payload, 1, tok.wouldTruncate, health.max_tokens)[0]);
  }
  return vectors;
}
const queries = ['Tree sitter structural observations', 'packed feature block nibble bitmask',
  'EG2 source byte chunk replacement', 'BM25 sparse corpus postings'];
const docs = await embed(documents.map(d => d.input));
const qvec = await embed(queries.map(q => `task: code retrieval | query: ${q}`));
function project(v, dim) {
  const part = v.slice(0, dim), norm = Math.hypot(...part);
  if (!norm || !Number.isFinite(norm)) throw Error('PROJECTION_NORM_INVALID');
  return part.map(x => x / norm);
}
const rank = (q, dim) => docs.map((d, i) => {
  const a = project(q, dim), b = project(docs[i], dim);
  return { ref: d.ref, score: a.reduce((s, x, j) => s + x * b[j], 0) };
}).sort((a, b) => b.score - a.score || a.ref.localeCompare(b.ref));
const cases = queries.map((q, i) => {
  const baseline = rank(qvec[i], 768);
  return { querySha256: sha(q), rankings: [768, 512, 256, 128].map(dim => {
    const rows = rank(qvec[i], dim);
    const overlap = k => rows.slice(0, k).filter(r => baseline.slice(0, k).some(b => b.ref === r.ref)).length / k;
    return { dim, recallAt1: overlap(1), recallAt3: overlap(3), rows };
  }) };
});
const report = { schema: 'atlas.eg2-mrl-local-canary.v1', diagnostic: true, modelId: health.model_id,
  artifactManifestSha256: health.artifact_manifest_sha256, tokenizerSha256: health.artifacts.tokenizer_sha256,
  documentBindings: documents.map(d => ({ ref: d.ref, sourceRevision: d.sourceRevision, inputSha256: sha(d.input) })),
  cases, writesPerformed: false, canonicalAdmission: false,
  limitations: ['Four local prefixes and manually written queries; no reviewed relevance labels.', 'MRL prefix normalization evaluated in memory only.'] };
writeFileSync('.tmp/review/goal-eg2-mrl-local-canary-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ documents: docs.length, queries: queries.length, dimensions: [768, 512, 256, 128],
  meanRecallAt3: [768, 512, 256, 128].map(dim => ({ dim, value: cases.reduce((s, c) => s + c.rankings.find(r => r.dim === dim).recallAt3, 0) / cases.length })),
  report: '.tmp/review/goal-eg2-mrl-local-canary-v1.json' }));
