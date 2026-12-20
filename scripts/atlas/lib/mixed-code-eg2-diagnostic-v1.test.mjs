import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertCpuEg2DiagnosticWorkerV1, observeMixedCodeEg2V1, projectEg2DiagnosticCosinesV1 } from './mixed-code-eg2-diagnostic-v1.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const pin = { modelId: 'test', artifactManifestSha256: 'a'.repeat(64), tokenizerSha256: 'b'.repeat(64) };
const health = { status: 'ok', model_id: pin.modelId, artifact_manifest_sha256: pin.artifactManifestSha256,
  artifacts: { tokenizer_sha256: pin.tokenizerSha256 }, max_tokens: 512, providers: ['CPUExecutionProvider'] };
test('CPU identity must match all pins', () => {
  assert.doesNotThrow(() => assertCpuEg2DiagnosticWorkerV1(health, pin));
  assert.throws(() => assertCpuEg2DiagnosticWorkerV1({ ...health, providers: ['CUDAExecutionProvider'] }, pin));
  assert.throws(() => assertCpuEg2DiagnosticWorkerV1(health, { ...pin, tokenizerSha256: 'c'.repeat(64) }));
});
test('cosine uses independently normalized prefixes and rejects invalid vectors', () => {
  const a = Array(768).fill(0), b = Array(768).fill(0); a[0] = 1; b[0] = 2; b[600] = 2;
  const c = projectEg2DiagnosticCosinesV1(a, b);
  assert.ok(Math.abs(c.eg2_768_cos - Math.SQRT1_2) < 1e-12); assert.equal(c.eg2_512_cos, 1);
  assert.throws(() => projectEg2DiagnosticCosinesV1(a, Array(768).fill(0)));
  assert.throws(() => projectEg2DiagnosticCosinesV1(a, [NaN]));
});
test('source mismatches and duplicate candidates fail before worker calls', async () => {
  const bytes = Buffer.from('abc');
  const doc = { canonicalId: 'x', sourceRef: 'a.ts', sourceRevision: `sha256:${sha(bytes)}`, workspaceRevision: 'w',
    sourceBytes: bytes, byteStart: 0, byteEnd: 3, text: 'abc', contentSha256: sha(bytes) };
  const options = { query: 'abc', pin, baseUrl: 'unused', fetchImpl: () => { throw Error('UNEXPECTED_FETCH'); } };
  await assert.rejects(observeMixedCodeEg2V1({ ...options, documents: [{ ...doc, text: 'bad' }] }), /SPAN_MISMATCH/);
  await assert.rejects(observeMixedCodeEg2V1({ ...options, documents: [doc, doc] }), /DUPLICATE_ID/);
});
