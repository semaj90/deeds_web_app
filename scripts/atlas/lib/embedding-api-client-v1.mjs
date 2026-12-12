import { createHash } from 'node:crypto';

export function resolveEmbeddingApiBaseUrlV1(env = process.env) {
  const candidate = env.EMBEDDING_API_URL ?? env.SELF_URL ?? env.PUBLIC_API_URL;
  if (typeof candidate !== 'string' || candidate.trim() === '') return null;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('INVALID_EMBEDDING_API_BASE_URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('INVALID_EMBEDDING_API_BASE_URL');
  }
  return parsed.origin;
}

export function assertEmbeddingApiConfiguredForApplyV1({ apply, noQdrant, baseUrl }) {
  if (apply && !noQdrant && !baseUrl) throw new Error('EMBEDDING_API_BASE_URL_REQUIRED_FOR_QDRANT_APPLY');
}

export async function requestEmbeddingV1({ baseUrl, text, mode = 'unprompted_legacy', fetchImpl = fetch }) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) throw new Error('EMBEDDING_API_BASE_URL_REQUIRED');
  if (typeof text !== 'string' || text.length === 0) throw new Error('EMBEDDING_API_TEXT_REQUIRED');
  if (mode !== 'unprompted_legacy') throw new Error(`UNSUPPORTED_EMBEDDING_API_MODE:${mode}`);

  const response = await fetchImpl(new URL('/api/embed', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, taskMode: mode }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`EMBEDDING_API_HTTP_${response.status}`);

  const result = await response.json();
  if (
    result?.inputRecipe?.mode !== mode ||
    typeof result.inputRecipe.promptRevision !== 'string' ||
    !result.inputRecipe.promptRevision
  ) {
    throw new Error('EMBEDDING_API_RECIPE_RECEIPT_MISMATCH');
  }
  if (
    !Array.isArray(result.embedding) ||
    result.embedding.length !== 768 ||
    !result.embedding.every(Number.isFinite)
  ) {
    throw new Error('EMBEDDING_API_VECTOR_INVALID');
  }

  return { embedding: result.embedding, inputRecipe: result.inputRecipe };
}

// EG2 document embedding through the pinned TRT-RTX worker (POST /embed).
// Legacy requestEmbeddingV1 (/api/embed, EG1 recipe) is unchanged; this is a separate
// representation and must not be mixed into an EG1 collection. Fails closed on any mismatch.
export const EG2_REPRESENTATION_ID_V1 = 'semantic_768_eg2_trt_rtx_v1';
export const EG2_RTX_MODEL_ID_V1 = 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx';
export const EG2_TOOL_MANIFEST_INPUT_RECIPE_V1 = 'atlas.eg2.tool-manifest-title-text.v1';
const SHA256_RE = /^[a-f0-9]{64}$/i;

export async function requestEg2EmbeddingV1({
  workerUrl = process.env.EG2_EMBED_URL ?? 'http://127.0.0.1:18094',
  text,
  title = 'untitled',
  fetchImpl = fetch,
}) {
  if (typeof text !== 'string' || text.trim().length === 0) throw new Error('EG2_EMBEDDING_TEXT_REQUIRED');
  const prompt = `title: ${title} | text: ${text.trim()}`;

  const response = await fetchImpl(new URL('/embed', workerUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts: [prompt], dims: [768] }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`EG2_EMBED_HTTP_${response.status}`);

  const result = await response.json();
  const vector = result?.embeddings?.['768']?.[0];
  if (!Array.isArray(vector) || vector.length !== 768 || !vector.every(Number.isFinite)) {
    throw new Error('EG2_EMBED_VECTOR_INVALID');
  }
  const expectedInputSha256 = createHash('sha256').update(prompt, 'utf8').digest('hex');
  if (
    result?.model_id !== EG2_RTX_MODEL_ID_V1 ||
    !SHA256_RE.test(String(result?.artifact_manifest_sha256 ?? '')) ||
    !SHA256_RE.test(String(result?.tokenizer_sha256 ?? '')) ||
    result?.input_sha256?.[0] !== expectedInputSha256 ||
    !Array.isArray(result?.execution_providers) ||
    !result.execution_providers.includes('NvTensorRTRTXExecutionProvider') ||
    typeof result?.instance_id !== 'string' || !result.instance_id ||
    result?.gpu_lease_id == null ||
    !Number.isInteger(Number(result?.gpu_lease_generation)) || Number(result.gpu_lease_generation) <= 0
  ) {
    throw new Error('EG2_EMBED_EXECUTION_RECEIPT_MISMATCH');
  }
  return {
    embedding: vector,
    provenance: {
      representation_id: EG2_REPRESENTATION_ID_V1,
      model_id: result.model_id,
      artifact_manifest_sha256: result.artifact_manifest_sha256,
      tokenizer_sha256: result.tokenizer_sha256,
      input_sha256: expectedInputSha256,
      worker_instance_id: result.instance_id,
      gpu_lease_id: String(result.gpu_lease_id),
      gpu_lease_generation: Number(result.gpu_lease_generation),
      execution_providers: result.execution_providers,
      input_recipe_revision: EG2_TOOL_MANIFEST_INPUT_RECIPE_V1,
    },
  };
}
