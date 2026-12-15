import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_MODEL_ID = 'onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx';
const EXPECTED_PROVIDER = 'CPUExecutionProvider';
const SMOKE_DIMS = [768, 512];
const DIGEST_RE = /^[0-9a-f]{64}$/i;
const WORKER_SOURCE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'gemma2-onnx-embed-server-v1.py');
const LOCAL_WORKER_SOURCE_SHA256 = createHash('sha256').update(readFileSync(WORKER_SOURCE_PATH)).digest('hex');

async function readJson(response, label) {
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${label}_HTTP_${response.status}`);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label}_JSON_INVALID`);
  }
  return payload;
}

export function assertEg2CpuWorkerUrlV1(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('EG2_CPU_SMOKE_URL_INVALID');
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.port !== '8094'
    || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
    throw new Error('EG2_CPU_SMOKE_LOOPBACK_8094_REQUIRED');
  }
  return url.origin;
}

/** One synthetic CPU-only request. It validates deployment lineage and never writes a store. */
export async function runEg2CpuWorkerSmokeV1({
  baseUrl = 'http://127.0.0.1:8094',
  fetchImpl = fetch,
  expectedWorkerSourceSha256 = LOCAL_WORKER_SOURCE_SHA256,
} = {}) {
  const origin = assertEg2CpuWorkerUrlV1(baseUrl);
  const healthResponse = await fetchImpl(`${origin}/health`, {
    signal: AbortSignal.timeout(5_000),
  });
  const health = await readJson(healthResponse, 'EG2_CPU_SMOKE_HEALTH');
  if (health.status !== 'ok') throw new Error('EG2_CPU_SMOKE_WORKER_NOT_READY');
  if (health.model_id !== EXPECTED_MODEL_ID || health.native_dim !== 768) {
    throw new Error('EG2_CPU_SMOKE_MODEL_IDENTITY_MISMATCH');
  }
  if (health.ownership !== 'EXPERIMENT' || health.provider_mode !== 'cpu'
    || health.fallback_to_cpu !== false || health.fallback_used !== false
    || !Array.isArray(health.providers) || health.providers.length !== 1
    || health.providers[0] !== EXPECTED_PROVIDER) {
    throw new Error('EG2_CPU_SMOKE_CPU_CHALLENGER_PROFILE_REQUIRED');
  }
  if (!Array.isArray(health.dims) || !health.dims.includes(768)
    || !Number.isInteger(health.max_batch) || health.max_batch < 1
    || !Number.isInteger(health.max_tokens) || health.max_tokens < 1) {
    throw new Error('EG2_CPU_SMOKE_LIMITS_INVALID');
  }
  const healthTokenizerSha256 = health.tokenizer_sha256 ?? health.artifacts?.tokenizer_sha256;
  if (!DIGEST_RE.test(String(health.artifact_manifest_sha256 ?? ''))
    || !DIGEST_RE.test(String(healthTokenizerSha256 ?? ''))
    || !DIGEST_RE.test(String(health.worker_source_sha256 ?? ''))
    || !String(health.instance_id ?? '').trim()) {
    throw new Error('EG2_CPU_SMOKE_HEALTH_LINEAGE_MISSING');
  }
  if (health.worker_source_sha256 !== expectedWorkerSourceSha256) {
    throw new Error('EG2_CPU_SMOKE_WORKER_SOURCE_MISMATCH');
  }

  const embedResponse = await fetchImpl(`${origin}/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      texts: ['parent atlas cpu onnx smoke query'],
      dims: SMOKE_DIMS,
      reject_over_context: true,
      expected_artifact_manifest_sha256: health.artifact_manifest_sha256,
      expected_worker_source_sha256: health.worker_source_sha256,
      expected_instance_id: health.instance_id,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await readJson(embedResponse, 'EG2_CPU_SMOKE_EMBED');
  if (result.model_id !== EXPECTED_MODEL_ID || result.instance_id !== health.instance_id
    || result.artifact_manifest_sha256 !== health.artifact_manifest_sha256
    || result.worker_source_sha256 !== health.worker_source_sha256
    || result.tokenizer_sha256 !== healthTokenizerSha256
    || !Array.isArray(result.input_sha256) || result.input_sha256.length !== 1
    || !DIGEST_RE.test(String(result.input_sha256[0]))
    || JSON.stringify(result.dims) !== JSON.stringify(SMOKE_DIMS)
    || !Array.isArray(result.execution_providers)
    || result.execution_providers.length !== 1
    || result.execution_providers[0] !== EXPECTED_PROVIDER) {
    throw new Error('EG2_CPU_SMOKE_RESPONSE_LINEAGE_MISMATCH');
  }
  const vector = result.embeddings?.['768']?.[0];
  if (!Array.isArray(vector) || vector.length !== 768
    || vector.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new Error('EG2_CPU_SMOKE_VECTOR_INVALID');
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-4) {
    throw new Error('EG2_CPU_SMOKE_VECTOR_NOT_L2_NORMALIZED');
  }
  const mrl512 = result.embeddings?.['512']?.[0];
  if (!Array.isArray(mrl512) || mrl512.length !== 512
    || mrl512.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
    throw new Error('EG2_CPU_SMOKE_MRL512_INVALID');
  }
  const mrl512Norm = Math.sqrt(mrl512.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(mrl512Norm) || Math.abs(mrl512Norm - 1) > 1e-4) {
    throw new Error('EG2_CPU_SMOKE_MRL512_NOT_L2_NORMALIZED');
  }
  const prefixNorm = Math.sqrt(vector.slice(0, 512).reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(prefixNorm) || prefixNorm <= 0) {
    throw new Error('EG2_CPU_SMOKE_MRL512_PREFIX_INVALID');
  }
  const maxMrl512PrefixDelta = mrl512.reduce(
    (max, value, index) => Math.max(max, Math.abs(value - vector[index] / prefixNorm)), 0,
  );
  if (maxMrl512PrefixDelta > 1e-5) {
    throw new Error('EG2_CPU_SMOKE_MRL512_TRANSFORM_MISMATCH');
  }

  return {
    schema: 'atlas.eg2-cpu-worker-smoke.v1',
    ok: true,
    endpoint: `${origin}/embed`,
    modelId: result.model_id,
    instanceId: result.instance_id,
    artifactManifestSha256: result.artifact_manifest_sha256,
    workerSourceSha256: result.worker_source_sha256,
    tokenizerSha256: result.tokenizer_sha256,
    inputSha256: result.input_sha256[0],
    provider: result.execution_providers[0],
    batchCount: result.count,
    dimensions: SMOKE_DIMS,
    l2Norm: norm,
    mrl512L2Norm: mrl512Norm,
    maxMrl512PrefixDelta,
    ownership: health.ownership,
    writesPerformed: false,
  };
}

export { EXPECTED_MODEL_ID as EG2_CPU_EXPECTED_MODEL_ID_V1 };
