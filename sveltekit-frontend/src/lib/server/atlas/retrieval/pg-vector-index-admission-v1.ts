import { createHash } from 'node:crypto';
import { z } from 'zod';

const PREFIXED_SHA256_RE = /^sha256:[a-f0-9]{64}$/i;

export const PgVectorIndexAdmissionV1Schema = z.discriminatedUnion('indexKind', [
  z.object({
    schema: z.literal('atlas.pg-vector-index-admission.v1'),
    indexKind: z.literal('hnsw_vector'),
    tableName: z.string().min(1),
    columnName: z.string().min(1),
    representationId: z.string().min(1),
    dimensions: z.union([z.literal(768), z.literal(512), z.literal(256), z.literal(128)]),
    metric: z.literal('cosine'),
    modelRevision: z.string().min(1),
    corpusRevision: z.string().regex(PREFIXED_SHA256_RE),
    sourceAuthorityVerified: z.literal(true),
    canonicalAuthority: z.boolean(),
  }).strict(),
  z.object({
    schema: z.literal('atlas.pg-vector-index-admission.v1'),
    indexKind: z.literal('hnsw_halfvec'),
    tableName: z.string().min(1),
    columnName: z.string().min(1),
    representationId: z.string().min(1),
    dimensions: z.union([z.literal(768), z.literal(512), z.literal(256), z.literal(128)]),
    metric: z.literal('cosine'),
    modelRevision: z.string().min(1),
    corpusRevision: z.string().regex(PREFIXED_SHA256_RE),
    sourceAuthorityVerified: z.literal(true),
    canonicalAuthority: z.literal(false),
  }).strict(),
  z.object({
    schema: z.literal('atlas.pg-vector-index-admission.v1'),
    indexKind: z.literal('hnsw_bit'),
    tableName: z.string().min(1),
    columnName: z.string().min(1),
    representationId: z.string().min(1),
    dimensions: z.union([z.literal(768), z.literal(512), z.literal(256), z.literal(128)]),
    metric: z.literal('hamming'),
    modelRevision: z.string().min(1),
    corpusRevision: z.string().regex(PREFIXED_SHA256_RE),
    sourceAuthorityVerified: z.literal(true),
    // Binary quantized HNSW cannot be promoted to canonical authority; candidate generation only.
    canonicalAuthority: z.literal(false),
  }).strict(),
]);
export type PgVectorIndexAdmissionV1 = z.infer<typeof PgVectorIndexAdmissionV1Schema>;

export const AtlasLexicalCsrManifestV1Schema = z.object({
  schema: z.literal('atlas.lexical-csr-manifest.v1'),
  corpusRevision: z.string().regex(PREFIXED_SHA256_RE),
  tokenizerRevision: z.string().min(1),
  vocabularySha256: z.string().regex(PREFIXED_SHA256_RE),
  bm25Variant: z.literal('okapi_positive_idf_distinct_v1'),
  k1: z.number().finite().positive().max(10),
  b: z.number().finite().min(0).max(1),
  documentCount: z.number().int().positive(),
  avgdl: z.number().finite().positive(),
  ordinalMapChecksum: z.string().regex(PREFIXED_SHA256_RE),
  csrMatrixChecksum: z.string().regex(PREFIXED_SHA256_RE),
  canonicalAuthority: z.literal(false),
}).strict();
export type AtlasLexicalCsrManifestV1 = z.infer<typeof AtlasLexicalCsrManifestV1Schema>;

export interface AtlasLexicalCsrMatrixV1 {
  vocabularySize: number;
  rowPtr: readonly number[] | Uint32Array;
  colIndices: readonly number[] | Uint32Array;
  values: readonly number[] | Float32Array;
}

function assertCsrStructuralInvariantsV1(documentCount: number, matrix: AtlasLexicalCsrMatrixV1): number {
  const { vocabularySize, rowPtr, colIndices, values } = matrix;
  if (!Number.isInteger(vocabularySize) || vocabularySize <= 0) {
    throw new Error('CSR_VOCABULARY_SIZE_INVALID');
  }
  if (rowPtr.length !== documentCount + 1) {
    throw new Error(`CSR_ROW_PTR_LENGTH_MISMATCH:${rowPtr.length}!=${documentCount + 1}`);
  }
  if (rowPtr[0] !== 0) {
    throw new Error(`CSR_ROW_PTR_ZERO_INVALID:${rowPtr[0]}`);
  }
  const nnz = colIndices.length;
  if (values.length !== nnz) {
    throw new Error(`CSR_COL_VALUE_LENGTH_MISMATCH:${nnz}!=${values.length}`);
  }
  if (rowPtr[documentCount] !== nnz) {
    throw new Error(`CSR_ROW_PTR_END_MISMATCH:${rowPtr[documentCount]}!=${nnz}`);
  }
  for (let r = 0; r < documentCount; r++) {
    const start = rowPtr[r]!;
    const end = rowPtr[r + 1]!;
    if (!Number.isInteger(start) || !Number.isInteger(end) || end < start || end > nnz) {
      throw new Error(`CSR_ROW_PTR_NONMONOTONIC:${r}`);
    }
    const rowCols = new Set<number>();
    for (let j = start; j < end; j++) {
      const col = colIndices[j]!;
      if (!Number.isInteger(col) || col < 0 || col >= vocabularySize) {
        throw new Error(`CSR_COL_INDEX_OUT_OF_RANGE:${col}`);
      }
      if (rowCols.has(col)) {
        throw new Error(`CSR_DUPLICATE_COL_IN_ROW:${r}:${col}`);
      }
      rowCols.add(col);
      const val = values[j]!;
      if (!Number.isFinite(val)) {
        throw new Error(`CSR_NONFINITE_VALUE:${j}`);
      }
    }
  }
  return nnz;
}

export function computeAtlasLexicalCsrMatrixChecksumV1(
  documentCount: number,
  matrix: AtlasLexicalCsrMatrixV1,
): string {
  const nnz = assertCsrStructuralInvariantsV1(documentCount, matrix);
  const header = Buffer.allocUnsafe(12);
  header.writeUInt32LE(documentCount, 0);
  header.writeUInt32LE(matrix.vocabularySize, 4);
  header.writeUInt32LE(nnz, 8);

  const rowPtrBytes = Buffer.allocUnsafe(matrix.rowPtr.length * 4);
  for (let i = 0; i < matrix.rowPtr.length; i++) rowPtrBytes.writeUInt32LE(matrix.rowPtr[i]!, i * 4);

  const colBytes = Buffer.allocUnsafe(nnz * 4);
  const valBytes = Buffer.allocUnsafe(nnz * 4);
  for (let i = 0; i < nnz; i++) {
    colBytes.writeUInt32LE(matrix.colIndices[i]!, i * 4);
    valBytes.writeFloatLE(matrix.values[i]!, i * 4);
  }

  const digest = createHash('sha256')
    .update(header)
    .update(rowPtrBytes)
    .update(colBytes)
    .update(valBytes)
    .digest('hex');
  return `sha256:${digest}`;
}

export function validateAtlasLexicalCsrMatrixV1(input: {
  manifest: AtlasLexicalCsrManifestV1;
  matrix: AtlasLexicalCsrMatrixV1;
}): void {
  const manifest = AtlasLexicalCsrManifestV1Schema.parse(input.manifest);
  const actualChecksum = computeAtlasLexicalCsrMatrixChecksumV1(manifest.documentCount, input.matrix);
  if (actualChecksum.toLowerCase() !== manifest.csrMatrixChecksum.toLowerCase()) {
    throw new Error(`CSR_MATRIX_CHECKSUM_MISMATCH:${actualChecksum}`);
  }
}
