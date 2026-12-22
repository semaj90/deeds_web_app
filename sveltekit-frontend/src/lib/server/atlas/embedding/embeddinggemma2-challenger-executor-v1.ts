import type { EmbeddingGemmaNativeExecutorV1 } from './embeddinggemma-task-runtime-v1.js';
import { eg2VectorSha256V1 } from './eg2-vector-checksum-v1.js';
import { ENV } from '$lib/server/env.server.js';

/**
 * Isolated EmbeddingGemma 2 challenger executor (Ollama, Q8_0 GGUF).
 *
 * This is NOT the canonical semantic_768 owner. It stamps its own executor id and
 * model revision, never `representationId: 'semantic_768'`, and it does not change
 * any default. Vectors from this executor must be compared in a separate index
 * before any promotion decision.
 */
export const EMBEDDINGGEMMA2_CHALLENGER_MODEL = 'embeddinggemma2:q8_0';

/** unsloth/embeddinggemma-2-GGUF : embeddinggemma-2-Q8_0.gguf (downloaded 2026-10-14). */
export const EMBEDDINGGEMMA2_Q8_0_SHA256 =
  '6f1bd4ac6c5df7444f9cca7ca36cafe6cfa34cd6f49fefb1e0b4be8143aed8bc';

export const EMBEDDINGGEMMA2_CHALLENGER_MODEL_REVISION =
  `unsloth/embeddinggemma-2-GGUF:embeddinggemma-2-Q8_0.gguf@sha256:${EMBEDDINGGEMMA2_Q8_0_SHA256}`;

export const EMBEDDINGGEMMA2_CHALLENGER_EXECUTOR_ID = 'OLLAMA_CHALLENGER_EMBEDDINGGEMMA2_Q8_0';

export const EMBEDDINGGEMMA2_ONNX_8094_MODEL = 'onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx';
export const EMBEDDINGGEMMA2_ONNX_8094_SHA256 =
  'd06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953';
export const EMBEDDINGGEMMA2_ONNX_8094_EXTERNAL_DATA_SHA256 =
  '278a7ff1248c3618e4bd11a607fc54f7bdc7778854230f3956d3f86bd9db4f3b';
export const EMBEDDINGGEMMA2_ONNX_8094_TOKENIZER_SHA256 =
  '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4';
export const EMBEDDINGGEMMA2_ONNX_8094_PROCESSOR_CONFIG_SHA256 =
  '168f6a08522f3ce5dea596d94d003af2fd691742d4f41fe1f9d8cce76bfbf69c';
export const EMBEDDINGGEMMA2_ONNX_8094_ARTIFACT_MANIFEST_SHA256 =
  'd7add59576200d193203b92a3ffdc8dac0d93c4e2aa0d08d4afa5c2dde6be7e4';
export const EMBEDDINGGEMMA2_ONNX_8094_MODEL_REVISION =
  `${EMBEDDINGGEMMA2_ONNX_8094_MODEL}@runtime-manifest-sha256:${EMBEDDINGGEMMA2_ONNX_8094_ARTIFACT_MANIFEST_SHA256}`;
export const EMBEDDINGGEMMA2_ONNX_8094_EXECUTOR_ID = 'ONNX_8094_EMBEDDINGGEMMA2_Q8';

/**
 * Requalified 2026-12-21 under eg2-cpu-query-compat-receipt-v3.json (Option A: commit 0d1009a6a2a
 * additive POST /v1/embeddings, live /embed vs /v1/embeddings maxAbsDiff=0.0, all 9 non-source artifact
 * hashes unchanged; supersedes a25ef6d6cb982b1473105bfd8a0c7d6c4af9d8ff0266ca8a2d40f404fc7984f5).
 */
export const EG2_VERIFIED_8094_MANIFEST_SHA256 = 'ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996';

type FetchLike = typeof fetch;

export function createEmbeddingGemma2Onnx8094ExecutorV1(input: {
  endpoint?: string;
  fetchImpl?: FetchLike;
  /** Exact runtime build the caller has verified against its own stored vectors. */
  artifactManifestSha256?: string;
} = {}): EmbeddingGemmaNativeExecutorV1 {
  const manifestSha256 = input.artifactManifestSha256 ?? EMBEDDINGGEMMA2_ONNX_8094_ARTIFACT_MANIFEST_SHA256;
  const endpoint = (
    input.endpoint ??
    process.env.GEMMA2_ONNX_URL ??
    'http://127.0.0.1:8094'
  ).replace(/\/+$/, '');
  const fetchImpl = input.fetchImpl ?? fetch;
  let verifiedInstanceId: string | null = null;

  return {
    async embedNative768(formattedText: string) {
      const started = performance.now();
      if (verifiedInstanceId === null) {
        const healthRes = await fetchImpl(`${endpoint}/health`);
        if (!healthRes.ok) throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_HEALTH_HTTP_${healthRes.status}`);
        const health = (await healthRes.json()) as {
          model_id?: string;
          instance_id?: string;
          artifact_manifest_sha256?: string | null;
          artifacts?: {
            model_file_sha256?: string;
            external_data_sha256?: string | null;
            tokenizer_sha256?: string;
            processor_config_sha256?: string | null;
            manifest_sha256?: string;
          } | null;
        };
        if (health.model_id !== EMBEDDINGGEMMA2_ONNX_8094_MODEL) {
          throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_IDENTITY_MISMATCH model_id=${String(health.model_id)}`);
        }
        const artifacts = health.artifacts;
        const identityMatches =
          artifacts?.model_file_sha256 === EMBEDDINGGEMMA2_ONNX_8094_SHA256 &&
          artifacts.external_data_sha256 === EMBEDDINGGEMMA2_ONNX_8094_EXTERNAL_DATA_SHA256 &&
          artifacts.tokenizer_sha256 === EMBEDDINGGEMMA2_ONNX_8094_TOKENIZER_SHA256 &&
          artifacts.processor_config_sha256 === EMBEDDINGGEMMA2_ONNX_8094_PROCESSOR_CONFIG_SHA256 &&
          artifacts.manifest_sha256 === manifestSha256 &&
          health.artifact_manifest_sha256 === manifestSha256;
        if (!identityMatches || !health.instance_id) {
          throw new Error('EMBEDDINGGEMMA2_ONNX_8094_IDENTITY_MISMATCH artifact_manifest_or_instance');
        }
        verifiedInstanceId = health.instance_id;
      }

      const response = await fetchImpl(`${endpoint}/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ texts: [formattedText], dims: [768] }),
      });
      if (!response.ok) throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_HTTP_${response.status}`);

      const payload = (await response.json()) as {
        model_id?: string;
        instance_id?: string;
        artifact_manifest_sha256?: string | null;
        embeddings?: Record<string, unknown[]>;
      };
      if (
        payload.model_id !== EMBEDDINGGEMMA2_ONNX_8094_MODEL ||
        payload.instance_id !== verifiedInstanceId ||
        payload.artifact_manifest_sha256 !== manifestSha256
      ) {
        throw new Error('EMBEDDINGGEMMA2_ONNX_8094_IDENTITY_MISMATCH embed_response');
      }
      const dimBucket = payload.embeddings?.['768'];
      const raw = Array.isArray(dimBucket) ? dimBucket[0] : undefined;
      if (!Array.isArray(raw)) throw new Error('EMBEDDINGGEMMA2_ONNX_8094_VECTOR_MISSING');
      if (raw.length !== 768) {
        throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_DIMENSION_MISMATCH expected=768 got=${raw.length}`);
      }

      const vector = new Float32Array(768);
      let norm = 0;
      for (let i = 0; i < 768; i += 1) {
        const value = raw[i];
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_NONFINITE index=${i}`);
        }
        vector[i] = value;
        norm += vector[i] * vector[i];
      }
      norm = Math.sqrt(norm);
      if (norm === 0) throw new Error('EMBEDDINGGEMMA2_ONNX_8094_ZERO_NORM');
      const workerVectorSha256 = eg2VectorSha256V1(vector);
      for (let i = 0; i < 768; i += 1) vector[i] /= norm;

      return {
        vector,
        executor: EMBEDDINGGEMMA2_ONNX_8094_EXECUTOR_ID,
        executorRevision: 'onnx-8094-http-embed-v1',
        modelRevision: `${EMBEDDINGGEMMA2_ONNX_8094_MODEL}@runtime-manifest-sha256:${manifestSha256}`,
        workerVectorSha256,
        execMs: performance.now() - started,
      };
    },
  };
}

export function createEmbeddingGemma2ChallengerExecutorV1(input: {
  endpoint?: string;
  model?: string;
  fetchImpl?: FetchLike;
} = {}): EmbeddingGemmaNativeExecutorV1 {
  const endpoint = (input.endpoint ?? ENV.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const model = input.model ?? EMBEDDINGGEMMA2_CHALLENGER_MODEL;
  const fetchImpl = input.fetchImpl ?? fetch;

  return {
    async embedNative768(formattedText: string) {
      const started = performance.now();
      const response = await fetchImpl(`${endpoint}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, input: [formattedText] }),
      });
      if (!response.ok) throw new Error(`EMBEDDINGGEMMA2_CHALLENGER_HTTP_${response.status}`);

      const payload = (await response.json()) as { embeddings?: unknown[] };
      const raw = Array.isArray(payload.embeddings) ? payload.embeddings[0] : undefined;
      if (!Array.isArray(raw)) throw new Error('EMBEDDINGGEMMA2_CHALLENGER_VECTOR_MISSING');
      if (raw.length !== 768) {
        throw new Error(`EMBEDDINGGEMMA2_CHALLENGER_DIMENSION_MISMATCH expected=768 got=${raw.length}`);
      }

      const vector = new Float32Array(768);
      let norm = 0;
      for (let i = 0; i < 768; i += 1) {
        const value = raw[i];
        // Accept only real numbers: Number(null) is 0 and would silently hide a bad entry.
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw new Error(`EMBEDDINGGEMMA2_CHALLENGER_NONFINITE index=${i}`);
        }
        vector[i] = value;
        norm += value * value;
      }
      // Normalize explicitly: this executor does not rely on the server's normalization.
      norm = Math.sqrt(norm);
      if (norm === 0) throw new Error('EMBEDDINGGEMMA2_CHALLENGER_ZERO_NORM');
      for (let i = 0; i < 768; i += 1) vector[i] /= norm;

      return {
        vector,
        executor: EMBEDDINGGEMMA2_CHALLENGER_EXECUTOR_ID,
        executorRevision: 'ollama-api-embed',
        modelRevision: EMBEDDINGGEMMA2_CHALLENGER_MODEL_REVISION,
        execMs: performance.now() - started,
      };
    },
  };
}

export interface Eg2TokenizeResultV1 {
  modelId: string;
  maxTokens: number;
  tokenCounts: number[];
  wouldTruncate: boolean[];
}

/**
 * Query exact EmbeddingGemma 2 token counts from :8094 `POST /tokenize`
 * without running ONNX inference. Fails closed on invalid/non-finite payloads.
 */
export async function countEmbeddingGemma2TokensOnnx8094V1(
  texts: string[],
  input: { endpoint?: string; fetchImpl?: FetchLike } = {},
): Promise<Eg2TokenizeResultV1> {
  if (texts.length === 0) {
    throw new Error('EMBEDDINGGEMMA2_ONNX_8094_TOKENIZE_EMPTY_INPUT');
  }
  const endpoint = (
    input.endpoint ??
    process.env.GEMMA2_ONNX_URL ??
    'http://127.0.0.1:8094'
  ).replace(/\/+$/, '');
  const fetchImpl = input.fetchImpl ?? fetch;

  const response = await fetchImpl(`${endpoint}/tokenize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts }),
  });
  if (!response.ok) {
    throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_TOKENIZE_HTTP_${response.status}`);
  }

  const payload = (await response.json()) as {
    model_id?: unknown;
    max_tokens?: unknown;
    token_counts?: unknown;
    would_truncate?: unknown;
  };
  if (
    typeof payload.model_id !== 'string' ||
    typeof payload.max_tokens !== 'number' ||
    !Number.isSafeInteger(payload.max_tokens) ||
    !Array.isArray(payload.token_counts) ||
    payload.token_counts.length !== texts.length ||
    !Array.isArray(payload.would_truncate) ||
    payload.would_truncate.length !== texts.length
  ) {
    throw new Error('EMBEDDINGGEMMA2_ONNX_8094_TOKENIZE_INVALID_RESPONSE');
  }
  for (let i = 0; i < texts.length; i += 1) {
    if (
      typeof payload.token_counts[i] !== 'number' ||
      !Number.isSafeInteger(payload.token_counts[i]) ||
      (payload.token_counts[i] as number) < 0 ||
      typeof payload.would_truncate[i] !== 'boolean'
    ) {
      throw new Error(`EMBEDDINGGEMMA2_ONNX_8094_TOKENIZE_INVALID_ITEM index=${i}`);
    }
  }
  return {
    modelId: payload.model_id,
    maxTokens: payload.max_tokens,
    tokenCounts: payload.token_counts as number[],
    wouldTruncate: payload.would_truncate as boolean[],
  };
}
