// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  EMBEDDING_MODEL_MANIFEST_SCHEMA_V1,
  EmbeddingModelManifestV1Schema,
} from './embedding-model-manifest-v1.js';

const BASE = {
  schema: EMBEDDING_MODEL_MANIFEST_SCHEMA_V1,
  modelId: 'onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx',
  modelRevision: 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd',
  modelChecksum: 'sha256:f77a4fd3cc1e6841cbf40921fc043eb44a34057d99958f96ef478dafbd768b78',
  tokenizerRevision: 'models/embeddinggemma2/onnx-q8/tokenizer.json',
  tokenizerChecksum: 'sha256:4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4',
  representationId: 'semantic_768' as const,
  dimensions: 768 as const,
  metric: 'COSINE' as const,
  pooling: 'MEAN' as const,
  normalization: 'L2' as const,
  maxInputTokens: 512,
  promptRevision: 'eg2-document-v1',
  supportedRoles: ['RETRIEVAL_DOCUMENT' as const, 'RETRIEVAL_QUERY' as const],
  canonicalAuthority: false as const,
};

describe('EmbeddingModelManifestV1Schema', () => {
  it('accepts pinned EG2 ONNX_TRT_RTX and ONNX_CPU executors', () => {
    const parsed = EmbeddingModelManifestV1Schema.parse({
      ...BASE,
      canonicalWriter: 'ONNX_TRT_RTX',
      executorIds: ['ONNX_TRT_RTX', 'ONNX_CPU'],
    });
    expect(parsed.canonicalWriter).toBe('ONNX_TRT_RTX');
    expect(parsed.executorIds).toEqual(['ONNX_TRT_RTX', 'ONNX_CPU']);
  });

  it('preserves backward compatibility for legacy OLLAMA and UNRESOLVED manifests', () => {
    expect(
      EmbeddingModelManifestV1Schema.parse({
        ...BASE,
        canonicalWriter: 'OLLAMA',
        executorIds: ['OLLAMA'],
      }).canonicalWriter,
    ).toBe('OLLAMA');
    expect(
      EmbeddingModelManifestV1Schema.parse({
        ...BASE,
        canonicalWriter: 'UNRESOLVED',
        executorIds: ['ONNX_WEBGPU'],
      }).canonicalWriter,
    ).toBe('UNRESOLVED');
  });

  it('rejects unknown executor ids', () => {
    expect(() =>
      EmbeddingModelManifestV1Schema.parse({
        ...BASE,
        canonicalWriter: 'UNKNOWN_ENGINE',
        executorIds: ['ONNX_TRT_RTX'],
      }),
    ).toThrow();
  });
});
