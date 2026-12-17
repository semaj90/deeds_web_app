import { describe, expect, it } from 'vitest';
import {
  buildEg2BatchExecutionReceiptV1,
  persistEg2BatchExecutionReceiptV1,
  validateEg2BatchExecutionReceiptV1,
  type Eg2BatchExecutionReceiptRowV1,
  type SqlClientV1,
} from './topk-execution-receipt-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';

const runId = '50a143cf-60dd-4bd3-9d1f-7054b58c42a2';
const batchRequestId = '647af072-0d8c-45fc-823c-215a6e9a0180';
const sourceId = '11111111-2222-4333-8444-555555555555';
const sha = (char: string) => char.repeat(64);

function receipt(vectorValue = 0.25): Eg2BatchExecutionReceiptRowV1 {
  const fp32Vector = Array.from({ length: 768 }, () => 0);
  fp32Vector[0] = vectorValue;
  return buildEg2BatchExecutionReceiptV1({
    runId,
    batchRequestId,
    workerInstanceId: 'fixture-worker-1',
    profilePrefix: '.tmp/review/ort/fixture',
    modelArtifactSha256: sha('1'),
    tokenizerSha256: sha('2'),
    inputRecipe: {
      schema: 'atlas.eg2-embedding-input-recipe.v1',
      modelId: 'google/embeddinggemma-2',
      compileReceiptSha256: sha('a'), sourceGraphSha256: sha('b'), weightsSha256: sha('c'),
      contextModelSha256: sha('d'), engineSha256: sha('e'), ortVersion: '1.23.0',
      modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1', tokenizerSha256: sha('2'),
      representationId: 'semantic_768_eg2_trt_rtx_v1', maxTokens: 512,
      corpusPromptRevision: 'embeddinggemma2-corpus-v1', encoderRevision: 'embeddinggemma2-corpus-encoder-v1',
    },
    admittedWorkspaceRevision: `sha256:${sha('3')}`,
    manifestSha256: sha('4'),
    representationId: 'semantic_768_eg2_trt_rtx_v1',
    modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1',
    actorId: 'operator-james',
    taskId: 'task-eg2-fixture',
    rows: [{
      sourceId,
      sourceRef: 'src/example.ts',
      chunkId: 'fullrepo:src/example.ts:7',
      sourceRevision: `sha256:${sha('5')}`,
      sourceFileSha256: sha('5'),
      chunkSha256: sha('6'),
      storedChunkHash: sha('6'),
      bindingChecksum: sha('8'),
      hashMatchedBy: 'UTF8_CHUNK_BYTES_SHA256_V1',
      sourceByteLength: 100,
      startByte: 10,
      endByte: 24,
      sourceSpanSha256: sha('6'),
      inputSha256: sha('7'),
      inputTruncated: false,
      fp32Vector,
      halfvecSendBytes: new Uint8Array(1540).fill(8),
      precisionComparison: {
        policyRevision: 'atlas.eg2-fp32-halfvec-comparison-v1',
        status: 'DIAGNOSTIC_ONLY',
        cosineDistance: 0.00001,
        l2Distance: 0.002,
      },
    }],
  });
}

describe('EG2 batch execution row provenance receipt', () => {
  it('binds ordered row identity, exact input, FP32 output and PostgreSQL halfvec send bytes', () => {
    const first = receipt();
    const replay = receipt();
    expect(first).toEqual(replay);
    expect(first.manifest.schema).toBe('atlas.eg2-batch-row-provenance.v1');
    expect(first.manifest.inputRecipeSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.manifest.representationRevision).toBe(`sha256:${first.manifest.inputRecipeSha256}`);
    expect(first.manifest.writeTarget).toBe('public.codebase_chunk_eg2_embeddings');
    expect(first.representation_revision).toBe(first.manifest.representationRevision);
    expect(first.manifest.inputRecipe).toMatchObject({
      schema: 'atlas.eg2-embedding-input-recipe.v1',
      modelId: 'google/embeddinggemma-2',
      compileReceiptSha256: sha('a'),
      representationId: 'semantic_768_eg2_trt_rtx_v1',
      maxTokens: 512,
    });
    expect(first.manifest.rows[0]).toMatchObject({
      sourceId,
      sourceRef: 'src/example.ts',
      chunkId: 'fullrepo:src/example.ts:7',
      sourceRevision: `sha256:${sha('5')}`,
      sourceFileSha256: sha('5'),
      chunkSha256: sha('6'),
      storedChunkHash: sha('6'),
      bindingChecksum: sha('8'),
      hashMatchedBy: 'UTF8_CHUNK_BYTES_SHA256_V1' as const,
      sourceByteLength: 100,
      startByte: 10,
      endByte: 24,
      sourceSpanSha256: sha('6'),
      inputSha256: sha('7'),
      persistedHalfvecWireSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      fp32OutputSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      precisionComparison: {
        policyRevision: 'atlas.eg2-fp32-halfvec-comparison-v1',
        status: 'DIAGNOSTIC_ONLY',
        cosineDistance: 0.00001,
        l2Distance: 0.002,
      },
    });
  });

  it('accepts a 16-character stored hash only under the card recipe and only as the chunk digest prefix', () => {
    const { manifest, ...rest } = receipt();
    const withRow = (patch: Record<string, unknown>) => ({
      ...rest, manifest: { ...manifest, rows: [{ ...manifest.rows[0], ...patch }] },
    }) as Parameters<typeof validateEg2BatchExecutionReceiptV1>[0];
    const card = 'CARD_UTF8_CHUNK_BYTES_SHA256_PREFIX16_V1';
    const build = (hashMatchedBy: string, storedChunkHash: string) => buildEg2BatchExecutionReceiptV1({
      runId, batchRequestId, workerInstanceId: 'fixture-worker-1', profilePrefix: '.tmp/review/ort/fixture',
      modelArtifactSha256: sha('1'), tokenizerSha256: sha('2'), admittedWorkspaceRevision: `sha256:${sha('3')}`,
      inputRecipe: manifest.inputRecipe!, manifestSha256: sha('4'), representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1', actorId: 'operator-james', taskId: 'task-eg2-fixture',
      rows: [{ ...manifest.rows[0], hashMatchedBy, storedChunkHash,
        fp32Vector: Array(768).fill(0), halfvecSendBytes: new Uint8Array(1540) } as never],
    });
    const prefix = sha('6').slice(0, 16);
    const built = build(card, prefix);
    expect(built.manifest.rows[0].storedChunkHash).toBe(prefix);
    expect(() => validateEg2BatchExecutionReceiptV1(built)).not.toThrow();
    for (const [recipe, stored] of [[card, '7'.repeat(16)], [card, sha('6')], [card, prefix.slice(0, 15)],
      ['UTF8_CHUNK_BYTES_SHA256_V1', prefix], ['FULLREPO_PATH_ORDINAL_CONTENT_SHA256_V1', prefix], ['UNKNOWN_RECIPE', sha('6')]]) {
      expect(() => build(recipe, stored)).toThrow('STORED_CHUNK_HASH_INVALID');
      expect(() => validateEg2BatchExecutionReceiptV1(withRow({ hashMatchedBy: recipe, storedChunkHash: stored }))).toThrow();
    }
  });

  it('accepts a differing raw span digest only as a declared CRLF span that normalizes to the chunk digest', () => {
    const { manifest, ...rest } = receipt();
    const build = (patch: Record<string, unknown>) => buildEg2BatchExecutionReceiptV1({
      runId, batchRequestId, workerInstanceId: 'fixture-worker-1', profilePrefix: '.tmp/review/ort/fixture',
      modelArtifactSha256: sha('1'), tokenizerSha256: sha('2'), admittedWorkspaceRevision: `sha256:${sha('3')}`,
      inputRecipe: manifest.inputRecipe!, manifestSha256: sha('4'), representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1', actorId: 'operator-james', taskId: 'task-eg2-fixture',
      rows: [{ ...manifest.rows[0], ...patch, fp32Vector: Array(768).fill(0), halfvecSendBytes: new Uint8Array(1540) } as never],
    });
    const crlf = { sourceSpanSha256: sha('9'), spanNormalization: 'CRLF_TO_LF_V1', normalizedSpanSha256: sha('6') };
    const built = build(crlf);
    expect(built.manifest.rows[0]).toMatchObject(crlf);
    expect(() => validateEg2BatchExecutionReceiptV1(built)).not.toThrow();
    expect(receipt().manifest.rows[0]).not.toHaveProperty('spanNormalization');
    for (const patch of [
      { sourceSpanSha256: sha('9') },
      { ...crlf, normalizedSpanSha256: sha('9') },
      { ...crlf, normalizedSpanSha256: undefined },
      { ...crlf, spanNormalization: 'ANY_OTHER' },
      { ...crlf, sourceSpanSha256: sha('6') },
      { normalizedSpanSha256: sha('6') },
    ]) {
      expect(() => build(patch)).toThrow('SOURCE_SPAN_INVALID');
      expect(() => validateEg2BatchExecutionReceiptV1({
        ...rest, manifest: { ...manifest, rows: [{ ...manifest.rows[0], ...patch }] },
      } as Parameters<typeof validateEg2BatchExecutionReceiptV1>[0])).toThrow();
    }
  });

  it('refuses duplicate row IDs, stale file digests, invalid dimensions, or missing halfvec readback', () => {
    const base = {
      runId, batchRequestId, workerInstanceId: 'fixture-worker-1', profilePrefix: '.tmp/review/ort/fixture',
      modelArtifactSha256: sha('1'), tokenizerSha256: sha('2'), admittedWorkspaceRevision: `sha256:${sha('3')}`,
      inputRecipe: {
        schema: 'atlas.eg2-embedding-input-recipe.v1' as const,
        modelId: 'google/embeddinggemma-2' as const,
        compileReceiptSha256: sha('a'), sourceGraphSha256: sha('b'), weightsSha256: sha('c'),
        contextModelSha256: sha('d'), engineSha256: sha('e'), ortVersion: '1.23.0',
        modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1', tokenizerSha256: sha('2'),
        representationId: 'semantic_768_eg2_trt_rtx_v1', maxTokens: 512,
        corpusPromptRevision: 'embeddinggemma2-corpus-v1', encoderRevision: 'embeddinggemma2-corpus-encoder-v1' as const,
      },
      manifestSha256: sha('4'), representationId: 'semantic_768_eg2_trt_rtx_v1',
      modelRevision: 'embeddinggemma2-fp32-trt-rtx-v1', actorId: 'operator-james', taskId: 'task-eg2-fixture',
      rows: [{ sourceId, sourceRef: 'src/example.ts', chunkId: 'fullrepo:src/example.ts:7', sourceRevision: `sha256:${sha('5')}`, sourceFileSha256: sha('5'), chunkSha256: sha('6'), storedChunkHash: sha('6'), bindingChecksum: sha('8'), hashMatchedBy: 'UTF8_CHUNK_BYTES_SHA256_V1' as const, sourceByteLength: 100, startByte: 10, endByte: 24, sourceSpanSha256: sha('6'), inputSha256: sha('7'), inputTruncated: false, fp32Vector: Array(768).fill(0), halfvecSendBytes: new Uint8Array(1540), precisionComparison: { policyRevision: 'atlas.eg2-fp32-halfvec-comparison-v1' as const, status: 'DIAGNOSTIC_ONLY' as const, cosineDistance: 0, l2Distance: 0 } }],
    };
    expect(() => buildEg2BatchExecutionReceiptV1({ ...base, rows: [...base.rows, ...base.rows] })).toThrow('SOURCE_ID_DUPLICATE_OR_INVALID');
    expect(() => buildEg2BatchExecutionReceiptV1({ ...base, rows: [{ ...base.rows[0], sourceFileSha256: sha('8') }] })).toThrow('SOURCE_REVISION_DIGEST_MISMATCH');
    expect(() => buildEg2BatchExecutionReceiptV1({ ...base, rows: [{ ...base.rows[0], fp32Vector: Array(767).fill(0) }] })).toThrow('FP32_VECTOR_INVALID');
    expect(() => buildEg2BatchExecutionReceiptV1({ ...base, rows: [{ ...base.rows[0], halfvecSendBytes: new Uint8Array(1536) }] })).toThrow('HALFVEC_READBACK_INVALID');
    expect(() => buildEg2BatchExecutionReceiptV1({ ...base, rows: [{ ...base.rows[0], precisionComparison: { ...base.rows[0].precisionComparison, l2Distance: Number.NaN } }] })).toThrow('PRECISION_COMPARISON_INVALID');
  });

  it('keeps historical v1 receipts readable while validating recipe-bound receipts', () => {
    const historical = structuredClone(receipt());
    delete historical.manifest.inputRecipe;
    delete historical.manifest.inputRecipeSha256;
    delete historical.manifest.representationRevision;
    historical.representation_revision = historical.manifest.modelRevision;
    historical.manifest_checksum = canonicalSha256V1({
      schema: 'atlas.eg2-batch-receipt-checksum.v1',
      manifest: historical.manifest,
    });
    expect(() => validateEg2BatchExecutionReceiptV1(historical)).not.toThrow();

    const tampered = structuredClone(receipt());
    tampered.manifest.inputRecipe!.maxTokens = 1024;
    expect(() => validateEg2BatchExecutionReceiptV1(tampered)).toThrow('EG2_PROVENANCE_RECEIPT_CHECKSUM_MISMATCH');

    const historicalRecipeReceipt = structuredClone(receipt());
    delete historicalRecipeReceipt.manifest.rows[0].precisionComparison;
    historicalRecipeReceipt.output_checksum = canonicalSha256V1({
      schema: 'atlas.eg2-batch-outputs.v1',
      rows: historicalRecipeReceipt.manifest.rows.map(({ sourceId: rowSourceId, fp32OutputSha256, persistedHalfvecWireSha256 }) => ({
        sourceId: rowSourceId, fp32OutputSha256, persistedHalfvecWireSha256,
      })),
    });
    historicalRecipeReceipt.manifest_checksum = canonicalSha256V1({ schema: 'atlas.eg2-batch-receipt-checksum.v1', manifest: historicalRecipeReceipt.manifest });
    expect(() => validateEg2BatchExecutionReceiptV1(historicalRecipeReceipt)).not.toThrow();
  });

  it('persists idempotently through the shared execution-receipt table contract and rejects content conflicts', async () => {
    const stored = new Map<string, string>();
    const client: SqlClientV1 = {
      async query(text, values = []) {
        if (text.startsWith('INSERT INTO atlas_algorithm_execution_receipts')) {
          const id = String(values[0]);
          const checksum = String(values[20]);
          if (stored.has(id)) return { rows: [] };
          stored.set(id, checksum);
          return { rows: [{ execution_id: id }] };
        }
        if (text.startsWith('SELECT manifest_checksum')) {
          const checksum = stored.get(String(values[0]));
          return { rows: checksum ? [{ manifest_checksum: checksum }] : [] };
        }
        throw new Error('UNEXPECTED_SQL');
      },
    };
    const accepted = receipt();
    await expect(persistEg2BatchExecutionReceiptV1(client, accepted)).resolves.toBe('INSERTED');
    await expect(persistEg2BatchExecutionReceiptV1(client, accepted)).resolves.toBe('IDEMPOTENT');
    await expect(persistEg2BatchExecutionReceiptV1(client, receipt(0.5))).rejects.toThrow('EG2_PROVENANCE_RECEIPT_CONFLICT');
  });
});
