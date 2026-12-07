import { describe, expect, it } from 'vitest';

import {
  buildEmbeddingCacheIdentityV1,
  buildEmbeddingGemma2TaskRepresentationLineageV1,
  EMBEDDINGGEMMA2_BASE_MODEL_ID,
  EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1,
  embeddingGemmaTaskRepresentationIdV1,
  encodeClassificationInput,
  encodeCodeRetrievalQuery,
  encodeEg2ErrorQueryV1,
  encodeRetrievalDocument,
  encodeRetrievalQuery,
  projectEmbeddingGemmaMrlV1,
} from './embeddinggemma-task-representation-v1.js';

function nativeVector(): Float32Array {
  const vector = new Float32Array(768);
  for (let index = 0; index < vector.length; index += 1) vector[index] = (index + 1) / 1000;
  return vector;
}

function norm(vector: Float32Array): number {
  let sum = 0;
  for (const value of vector) sum += value * value;
  return Math.sqrt(sum);
}

describe('EmbeddingGemma task representation V1', () => {
  it('keeps the EG2 corpus recipe identity separate from the legacy shared prompt label', () => {
    expect(EMBEDDINGGEMMA2_BASE_MODEL_ID).toBe('google/embeddinggemma-2');
    expect(EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1).toBe('embeddinggemma2.corpus-document.path-title-512.v1');
    expect(EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1).not.toBe('embeddinggemma.task-prompts.google-v1');
  });

  it('formats retrieval, code retrieval, document, and classification tasks distinctly', () => {
    expect(encodeRetrievalQuery('find writer').formattedText).toBe('task: search result | query: find writer');
    expect(encodeCodeRetrievalQuery('find writer').formattedText).toBe('task: code retrieval | query: find writer');
    expect(encodeRetrievalDocument('body', 'Writer').formattedText).toBe('title: Writer | text: body');
    expect(encodeClassificationInput('debug qdrant').formattedText).toBe('task: classification | query: debug qdrant');
  });

  it('binds source and formatted-input digests to the selected task prompt', () => {
    const formatted = encodeRetrievalQuery(' find writer ');
    expect(formatted.sourceTextDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(formatted.formattedTextChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect(formatted.formattedTextChecksum).not.toBe(formatted.sourceTextDigest);
  });

  it('keeps task identity separate from dimension', () => {
    expect(embeddingGemmaTaskRepresentationIdV1('classification', 768)).toBe('classification_768');
    expect(embeddingGemmaTaskRepresentationIdV1('classification', 128)).toBe('classification_mrl_128');
    expect(embeddingGemmaTaskRepresentationIdV1('retrieval_query', 512)).toBe('retrieval_query_mrl_512');
    expect(embeddingGemmaTaskRepresentationIdV1('code_retrieval_query', 768)).toBe('code_query_768');
  });

  it('projects 768 to normalized MRL dimensions without changing the native vector', () => {
    const native = nativeVector();
    const originalTail = native[767];
    for (const dimension of [128, 256, 512, 768] as const) {
      const projected = projectEmbeddingGemmaMrlV1(native, dimension);
      expect(projected).toHaveLength(dimension);
      expect(norm(projected)).toBeCloseTo(1, 6);
    }
    expect(native).toHaveLength(768);
    expect(native[767]).toBe(originalTail);
  });

  it('makes prompt/executor/model revisions part of cache identity', () => {
    const base = {
      modelRevision: 'model-r1', artifactChecksum: 'a'.repeat(64), executorRevision: 'llama-r1',
      mode: 'classification' as const, sourceTextDigest: 'b'.repeat(64), representationRevision: 'repr-r1',
      outputDimension: 128 as const,
    };
    const one = buildEmbeddingCacheIdentityV1(base);
    const two = buildEmbeddingCacheIdentityV1({ ...base, executorRevision: 'llama-r2' });
    expect(one).not.toBe(two);
  });

  it('builds explicit EmbeddingGemma 2 lineage without falling back to google/embeddinggemma-300m', () => {
    const eg2 = buildEmbeddingGemma2TaskRepresentationLineageV1({
      mode: 'retrieval_document',
      dimension: 768,
      modelRevision: 'sha256:' + 'a'.repeat(64),
      representationRevision: 'eg2-rtx-v1',
    });
    expect(eg2.schema).toBe('atlas.embeddinggemma2-task-representation-lineage.v1');
    expect(eg2.modelId).toBe(EMBEDDINGGEMMA2_BASE_MODEL_ID);
    expect(eg2.promptRevision).toBe(EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1);
    expect(eg2.representationId).toBe('eg2_retrieval_document_768');
    expect(eg2.projectionMethod).toBe('native-l2');

    const eg2Mrl = buildEmbeddingGemma2TaskRepresentationLineageV1({
      mode: 'retrieval_document',
      dimension: 512,
      modelRevision: 'sha256:' + 'a'.repeat(64),
      representationRevision: 'eg2-mrl-512-v1',
    });
    expect(eg2Mrl.representationId).toBe('eg2_retrieval_document_mrl_512');
    expect(eg2Mrl.projectionMethod).toBe('mrl-prefix-l2-renorm');
  });

  it('formats EG2 error queries with code-retrieval prompt and blocks EG1/384 mixing', () => {
    const encoded = encodeEg2ErrorQueryV1({
      errorText: 'TypeError: Cannot read properties of undefined',
      stackTrace: 'at fuseRrf (src/lib/server/retrieval/search-runtime.ts:42:10)',
    });
    expect(encoded.schema).toBe('atlas.eg2-error-query-embedding.v1');
    expect(encoded.modelId).toBe('google/embeddinggemma-2');
    expect(encoded.targetRepresentationId).toBe('semantic_768_eg2_trt_rtx_v1');
    expect(encoded.maxTokens).toBe(512);
    expect(encoded.nativeDimension).toBe(768);
    expect(encoded.reject384Path).toBe(true);
    expect(encoded.allowEg1VectorsAgainstEg2Query).toBe(false);
    expect(encoded.formatted.formattedText).toBe(
      'task: code retrieval | query: TypeError: Cannot read properties of undefined\nat fuseRrf (src/lib/server/retrieval/search-runtime.ts:42:10)'
    );
    expect(() => encodeEg2ErrorQueryV1({ errorText: '   ' })).toThrow('EG2_ERROR_QUERY_TEXT_REQUIRED');
  });
});
