#!/usr/bin/env node

/** One bounded EG2 query inference against the local RTX worker; no store writes. */
const baseUrl = (process.env.EG2_EMBED_URL ?? 'http://127.0.0.1:18094').replace(/\/+$/, '');
const expectedWorkerModel = 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx';
const model = 'google/embeddinggemma-2';

if (!/^http:\/\/127\.0\.0\.1:18094$/.test(baseUrl)) {
  throw new Error('EG2_API_SMOKE_LOOPBACK_18094_REQUIRED');
}

async function postJson(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`EG2_API_SMOKE_HTTP_${response.status}:${JSON.stringify(payload)}`);
  return payload;
}

const healthResponse = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
const health = await healthResponse.json().catch(() => null);
if (!healthResponse.ok || health?.status !== 'ok') throw new Error('EG2_API_SMOKE_WORKER_NOT_READY');
if (health.model_id !== expectedWorkerModel || health.native_dim !== 768) throw new Error('EG2_API_SMOKE_WORKER_IDENTITY_MISMATCH');
if (health.provider_mode !== 'trt_rtx' || health.fallback_to_cpu !== false || health.fallback_used !== false) {
  throw new Error('EG2_API_SMOKE_RTX_STRICT_MODE_REQUIRED');
}
if (health.gpu_lease_valid !== true) throw new Error('EG2_API_SMOKE_GPU_LEASE_REQUIRED');

const result = await postJson('/api/embed', {
  model,
  input: 'Find the source-bound implementation of the EG2 query embedding route.',
  dimensions: 768,
  truncate: false,
  options: { task: 'code_retrieval_query' },
});
const embedding = result?.embeddings?.[0];
if (result?.model !== model || !Array.isArray(embedding) || embedding.length !== 768
  || embedding.some((value) => !Number.isFinite(value))) {
  throw new Error('EG2_API_SMOKE_RESPONSE_SCHEMA_INVALID');
}
if (result?.atlas?.schema !== 'atlas.eg2-ollama-embed-compat.v1'
  || result?.atlas?.worker_model_id !== expectedWorkerModel
  || result?.atlas?.task !== 'code_retrieval_query'
  || !result?.atlas?.artifact_manifest_sha256
  || !result?.atlas?.tokenizer_sha256) {
  throw new Error('EG2_API_SMOKE_LINEAGE_METADATA_MISSING');
}

console.log(JSON.stringify({
  ok: true,
  endpoint: `${baseUrl}/api/embed`,
  model: result.model,
  workerModel: result.atlas.worker_model_id,
  task: result.atlas.task,
  promptRevision: result.atlas.prompt_revision,
  dimension: result.atlas.dimension,
  vectorLength: embedding.length,
  artifactManifestSha256: result.atlas.artifact_manifest_sha256,
  tokenizerSha256: result.atlas.tokenizer_sha256,
  gpuLeaseGeneration: result.atlas.gpu_lease_generation,
  executionProviders: result.atlas.execution_providers,
  healthProfileProof: health.execution_proof_status,
  writesPerformed: false,
}, null, 2));
