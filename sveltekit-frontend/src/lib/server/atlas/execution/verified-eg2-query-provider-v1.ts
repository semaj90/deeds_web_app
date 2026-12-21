import { createHash } from 'node:crypto';
import { encodeCodeRetrievalQuery } from '../embedding/embeddinggemma-task-representation-v1.js';
import type { VerifiedQueryRepresentationV1 } from './verified-context-service-v1.js';

// These pins match the Go workstation exception (eg2-cpu-query-compat-receipt-v3.json).
// Changing them requires a new reviewed receipt and coordinated gate changes.
const RECEIPT = '201a005bfe74b5b2bcd77a06a26ce7a31e2de67db9536a2c574b16301d686777';
const MANIFEST = 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996';
const CPU_MODEL = 'onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx';
const WORKER_SOURCE = '7d7a1006ac9d145644449c50a7838ea311a79834e6fdcad782d46008b073f848';
const DOCUMENT = 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd';
const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface VerifiedEg2QueryConfigV1 {
  environment: string;
  workerOrigin: string;
  receiptBytes: Uint8Array;
  documentModelRevision: string;
}

/** Read-only DEV query execution. The vector and its evidence share one request. */
export async function resolveVerifiedEg2QueryV1(
  query: string, config: VerifiedEg2QueryConfigV1, fetchImpl: typeof fetch = fetch, signal?: AbortSignal,
): Promise<{ representation: VerifiedQueryRepresentationV1; vector: number[] } | null> {
  if (signal?.aborted || config.environment !== 'workstation' || config.documentModelRevision !== DOCUMENT
    || sha(config.receiptBytes) !== RECEIPT) return null;
  let receipt;
  let origin;
  try {
    receipt = JSON.parse(Buffer.from(config.receiptBytes).toString('utf8'));
    origin = new URL(config.workerOrigin);
  } catch { return null; }
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.port !== '8094'
    || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password
    || receipt.schema !== 'atlas.eg2-cpu-query-vs-rtx-docs-compat.v2'
    || receipt.status !== 'MEASURED_THRESHOLD_NOT_MET_DEV_EXCEPTION_APPROVED'
    || receipt.deviationApproval?.status !== 'APPROVED'
    || receipt.deviationApproval?.scope !== 'DEV, workstation environment only, query-side only'
    || receipt.cpuWorker?.artifactManifestSha256 !== MANIFEST || receipt.cpuWorker?.modelId !== CPU_MODEL
    || receipt.documentModelRevision !== DOCUMENT || receipt.documentRepresentation !== 'semantic_768_eg2_trt_rtx_v1'
    || receipt.queryRecipes?.code_retrieval_query !== 'task: code retrieval | query: {text}') return null;
  let formatted;
  try { formatted = encodeCodeRetrievalQuery(query); } catch { return null; }
  const read = async (path: string, init?: RequestInit) => {
    if (signal?.aborted) throw new Error('REQUEST_CANCELLED');
    const response = await fetchImpl(new URL(path, origin), {
      ...init, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('EG2_WORKER_UNAVAILABLE');
    return await response.json() as Record<string, any>;
  };
  try {
    const health = await read('/health');
    if (health.status !== 'ok' || health.model_id !== CPU_MODEL || health.native_dim !== 768
      || health.artifact_manifest_sha256 !== MANIFEST || health.provider_mode !== 'cpu'
      || health.fallback_used !== false || health.fallback_to_cpu !== false
      || JSON.stringify(health.providers) !== '["CPUExecutionProvider"]'
      || JSON.stringify(health.requested_providers) !== '["CPUExecutionProvider"]'
      || health.worker_source_sha256 !== WORKER_SOURCE || typeof health.instance_id !== 'string' || !health.instance_id.trim()
      || !Number.isSafeInteger(health.max_tokens) || health.max_tokens < 1 || health.max_tokens > 8192) return null;
    const result = await read('/embed', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: [formatted.formattedText], dims: [768], reject_over_context: true,
        expected_artifact_manifest_sha256: MANIFEST, expected_worker_source_sha256: health.worker_source_sha256,
        expected_instance_id: health.instance_id }) });
    const vector: unknown = result.embeddings?.['768']?.[0];
    if (result.model_id !== CPU_MODEL || result.instance_id !== health.instance_id
      || result.artifact_manifest_sha256 !== MANIFEST || result.worker_source_sha256 !== health.worker_source_sha256
      || !Array.isArray(result.input_sha256) || result.input_sha256.length !== 1 || result.input_sha256[0] !== sha(formatted.formattedText)
      || result.count !== 1 || result.max_tokens !== health.max_tokens || result.truncated_count !== 0
      || !Array.isArray(result.truncated_indices) || result.truncated_indices.length !== 0
      || !Array.isArray(result.token_counts) || result.token_counts.length !== 1
      || !Number.isSafeInteger(result.token_counts[0]) || result.token_counts[0] < 1 || result.token_counts[0] > health.max_tokens
      || !Array.isArray(result.execution_providers) || result.execution_providers.length !== 1
      || result.execution_providers[0] !== 'CPUExecutionProvider'
      || !Array.isArray(vector) || vector.length !== 768 || vector.some(v => typeof v !== 'number' || !Number.isFinite(v))) return null;
    const values = Float32Array.from(vector);
    const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
    if (!Number.isFinite(norm) || Math.abs(norm - 1) > 1e-3) return null;
    const bytes = Buffer.alloc(768 * 4);
    values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
    return { vector: Array.from(values), representation: {
      representationId: 'semantic_768_eg2_trt_rtx_v1', modelRevision: DOCUMENT,
      recipeRevision: formatted.promptRevision + ':code_retrieval_query',
      queryDigest: sha(query), vectorDigest: sha(bytes), dimensions: 768,
    } };
  } catch { return null; }
}
