import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

const [analysisPath, output] = process.argv.slice(2);
if (!analysisPath || !output) throw new Error('ANALYSIS_AND_OUTPUT_REQUIRED');
const root = process.cwd(), out = resolve(output), rel = relative(resolve(root, '.tmp/review'), out);
if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('OUTPUT_OUTSIDE_REVIEW');
const hash = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(analysisPath), analysis = JSON.parse(bytes.toString());
if (analysis.schema !== 'atlas.file-analysis-before-ace-audit.v1' || analysis.aceAdmission !== false)
  throw new Error('ANALYSIS_INVALID');
const health = await (await fetch('http://127.0.0.1:8094/health', { signal: AbortSignal.timeout(5000) })).json() as any;
if (health.status !== 'ok' || !/^[a-f0-9]{64}$/.test(health.artifact_manifest_sha256 ?? '') ||
    !/^[a-f0-9]{64}$/.test(health.worker_source_sha256 ?? '') ||
    !health.providers?.includes('CPUExecutionProvider')) throw new Error('WORKER_IDENTITY_INVALID');
const candidates = analysis.results.filter((r: any) => r.structuralStatus === 'SYNTAX_OBSERVED' ||
  r.structuralStatus === 'SVELTE_SYMBOL_OBSERVATIONS').slice(0, 4);
if (!candidates.length) throw new Error('NO_STRUCTURALLY_OBSERVED_ROWS');
const texts = candidates.map((r: any) => {
  const path = resolve(root, r.sourceRef), local = relative(root, path);
  if (local.startsWith('..') || isAbsolute(local)) throw new Error('SOURCE_OUTSIDE_REPO');
  const source = readFileSync(path), chunk = source.subarray(r.startByte, r.endByte);
  if ('sha256:' + hash(source) !== r.sourceRevision || hash(chunk) !== r.chunkSha256)
    throw new Error('SOURCE_CHANGED');
  const input = encodeRetrievalDocument(chunk.toString('utf8'), r.sourceRef).formattedText;
  if (hash(input) !== r.inputSha256) throw new Error('INPUT_DIGEST_MISMATCH');
  return input;
});
const response = await fetch('http://127.0.0.1:8094/embed', { method: 'POST',
  headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(120000),
  body: JSON.stringify({ texts, dims: [768], reject_over_context: true,
    expected_artifact_manifest_sha256: health.artifact_manifest_sha256,
    expected_worker_source_sha256: health.worker_source_sha256 }) });
if (!response.ok) throw new Error('EMBED_HTTP_' + response.status);
const body = await response.json() as any, vectors = body.embeddings?.['768'];
if (!Array.isArray(vectors) || vectors.length !== candidates.length) throw new Error('VECTOR_COUNT_INVALID');
const rows = vectors.map((v: number[], i: number) => {
  if (!Array.isArray(v) || v.length !== 768 || !v.every(Number.isFinite)) throw new Error('VECTOR_INVALID');
  const norm = Math.sqrt(v.reduce((s, x) => s + x*x, 0));
  if (Math.abs(norm - 1) > 1e-3) throw new Error('VECTOR_NORM_INVALID');
  const buffer = Buffer.alloc(768 * 4);
  v.forEach((x, j) => buffer.writeFloatLE(x, j * 4));
  return { chunkRowId: candidates[i].chunkRowId, sourceRevision: candidates[i].sourceRevision,
    inputSha256: candidates[i].inputSha256, vectorSha256: hash(buffer), norm };
});
const report = { schema: 'atlas.file-analysis-eg2-probe.v1', authority: 'EXPERIMENT',
  analysisSha256: hash(bytes), workerManifest: health.artifact_manifest_sha256,
  workerSource: health.worker_source_sha256, representation: 'CPU_Q8_CHALLENGER',
  rows, canonicalWrites: false, aceAdmission: false, productionRetrievalProven: false };
writeFileSync(out, JSON.stringify(report, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ rows: rows.length, representation: report.representation, aceAdmission: false }));
