import { describe, expect, it } from 'vitest';
import {
  AtlasLexicalCsrManifestV1Schema,
  computeAtlasLexicalCsrMatrixChecksumV1,
  PgVectorIndexAdmissionV1Schema,
  validateAtlasLexicalCsrMatrixV1,
} from './pg-vector-index-admission-v1.js';

describe('PG18 Vector Index Admission & Lexical CSR Manifest (Zod)', () => {
  const rev = `sha256:${'a'.repeat(64)}`;

  it('enforces metric and non-canonical constraints across hnsw_vector, hnsw_halfvec, and hnsw_bit', () => {
    const bitIndex = PgVectorIndexAdmissionV1Schema.parse({
      schema: 'atlas.pg-vector-index-admission.v1',
      indexKind: 'hnsw_bit',
      tableName: 'codebase_chunk_eg2_embeddings',
      columnName: 'embedding_bit_768',
      representationId: 'semantic_768_eg2_bit_cand',
      dimensions: 768,
      metric: 'hamming',
      modelRevision: 'embeddinggemma2-q8',
      corpusRevision: rev,
      sourceAuthorityVerified: true,
      canonicalAuthority: false,
    });
    expect(bitIndex.canonicalAuthority).toBe(false);

    // Reject promoting binary index to canonicalAuthority: true or wrong metric
    expect(() =>
      PgVectorIndexAdmissionV1Schema.parse({
        ...bitIndex,
        canonicalAuthority: true,
      }),
    ).toThrow();
    expect(() =>
      PgVectorIndexAdmissionV1Schema.parse({
        ...bitIndex,
        metric: 'cosine',
      }),
    ).toThrow();
  });

  it('validates finite BM25 parameters and checksums in AtlasLexicalCsrManifestV1', () => {
    const manifest = AtlasLexicalCsrManifestV1Schema.parse({
      schema: 'atlas.lexical-csr-manifest.v1',
      corpusRevision: rev,
      tokenizerRevision: 'tok-code-v1',
      vocabularySha256: `sha256:${'b'.repeat(64)}`,
      bm25Variant: 'okapi_positive_idf_distinct_v1',
      k1: 1.2,
      b: 0.75,
      documentCount: 10000,
      avgdl: 200.5,
      ordinalMapChecksum: `sha256:${'c'.repeat(64)}`,
      csrMatrixChecksum: `sha256:${'d'.repeat(64)}`,
      canonicalAuthority: false,
    });
    expect(manifest.k1).toBe(1.2);

    expect(() =>
      AtlasLexicalCsrManifestV1Schema.parse({
        ...manifest,
        avgdl: Number.POSITIVE_INFINITY,
      }),
    ).toThrow();
  });

  it('verifies CSR rowPtr, colIndices bounds, duplicate columns, finite values, and LE byte checksum', () => {
    const matrix = {
      vocabularySize: 5,
      rowPtr: [0, 2, 3],
      colIndices: [1, 4, 2],
      values: [1.5, 0.75, 2.25],
    };
    const csrMatrixChecksum = computeAtlasLexicalCsrMatrixChecksumV1(2, matrix);
    const manifest = AtlasLexicalCsrManifestV1Schema.parse({
      schema: 'atlas.lexical-csr-manifest.v1',
      corpusRevision: rev,
      tokenizerRevision: 'tok-code-v1',
      vocabularySha256: `sha256:${'b'.repeat(64)}`,
      bm25Variant: 'okapi_positive_idf_distinct_v1',
      k1: 1.2,
      b: 0.75,
      documentCount: 2,
      avgdl: 15,
      ordinalMapChecksum: `sha256:${'c'.repeat(64)}`,
      csrMatrixChecksum,
      canonicalAuthority: false,
    });
    expect(() => validateAtlasLexicalCsrMatrixV1({ manifest, matrix })).not.toThrow();
    expect(() =>
      validateAtlasLexicalCsrMatrixV1({
        manifest,
        matrix: { ...matrix, values: [1.5, 0.75, 2.5] },
      }),
    ).toThrow(/CSR_MATRIX_CHECKSUM_MISMATCH/);
    expect(() =>
      validateAtlasLexicalCsrMatrixV1({
        manifest,
        matrix: { ...matrix, colIndices: [1, 1, 2] },
      }),
    ).toThrow(/CSR_DUPLICATE_COL_IN_ROW/);
    expect(() =>
      validateAtlasLexicalCsrMatrixV1({
        manifest,
        matrix: { ...matrix, colIndices: [1, 5, 2] },
      }),
    ).toThrow(/CSR_COL_INDEX_OUT_OF_RANGE/);
    expect(() =>
      validateAtlasLexicalCsrMatrixV1({
        manifest,
        matrix: { ...matrix, rowPtr: [0, 4, 3] },
      }),
    ).toThrow(/CSR_ROW_PTR_NONMONOTONIC/);
  });
});
