import { createHash } from 'node:crypto';
import {
  SEMANTIC_DIMENSION,
  formatEmbeddingGemmaTaskInputV1,
  type EmbeddingGemmaTaskModeV1,
} from '../../embedding/embedding-contract-768.js';

export const EMBEDDINGGEMMA_MODEL_ID = 'google/embeddinggemma-300m' as const;
/** Compatibility alias; the canonical dimension is owned by embedding-contract-768. */
export const EMBEDDINGGEMMA_NATIVE_DIMENSION = SEMANTIC_DIMENSION;
export const EMBEDDINGGEMMA_MRL_DIMENSIONS = [128, 256, 512, 768] as const;
export type EmbeddingGemmaMrlDimension = (typeof EMBEDDINGGEMMA_MRL_DIMENSIONS)[number];

export type { EmbeddingGemmaTaskModeV1 } from '../../embedding/embedding-contract-768.js';

export const EMBEDDINGGEMMA_PROMPT_REVISION_V1 = 'embeddinggemma.task-prompts.google-v1' as const;

/**
 * EmbeddingGemma 2 repository corpus recipe. It shares the document template with the constants
 * above (the text bytes are identical), but is a different model and must carry its own label.
 * The corpus puts the file path in `title`; the in-app evidence adapter uses `title: none`,
 * so the two sets of document vectors stay separate.
 */
export const EMBEDDINGGEMMA2_BASE_MODEL_ID = 'google/embeddinggemma-2' as const;
export const EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1 = 'embeddinggemma2.corpus-document.path-title-512.v1' as const;

export interface EmbeddingGemmaFormattedInputV1 {
  schema: 'atlas.embeddinggemma-formatted-input.v1';
  mode: EmbeddingGemmaTaskModeV1;
  promptRevision: typeof EMBEDDINGGEMMA_PROMPT_REVISION_V1;
  formattedText: string;
  sourceTextDigest: string;
  formattedTextChecksum: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function formatEmbeddingGemmaInputV1(input: {
  mode: EmbeddingGemmaTaskModeV1;
  text: string;
  title?: string | null;
}): EmbeddingGemmaFormattedInputV1 {
  const text = input.text.trim();
  if (!text) throw new Error('EMBEDDINGGEMMA_SOURCE_TEXT_REQUIRED');

  const formattedText = formatEmbeddingGemmaTaskInputV1({
    mode: input.mode,
    content: text,
    title: input.title,
  });

  return {
    schema: 'atlas.embeddinggemma-formatted-input.v1',
    mode: input.mode,
    promptRevision: EMBEDDINGGEMMA_PROMPT_REVISION_V1,
    formattedText,
    sourceTextDigest: sha256(text),
    formattedTextChecksum: sha256(formattedText),
  };
}

export function encodeRetrievalQuery(text: string): EmbeddingGemmaFormattedInputV1 {
  return formatEmbeddingGemmaInputV1({ mode: 'retrieval_query', text });
}

export function encodeCodeRetrievalQuery(text: string): EmbeddingGemmaFormattedInputV1 {
  return formatEmbeddingGemmaInputV1({ mode: 'code_retrieval_query', text });
}

export function encodeRetrievalDocument(text: string, title?: string | null): EmbeddingGemmaFormattedInputV1 {
  return formatEmbeddingGemmaInputV1({ mode: 'retrieval_document', text, title });
}

export function encodeClassificationInput(text: string): EmbeddingGemmaFormattedInputV1 {
  return formatEmbeddingGemmaInputV1({ mode: 'classification', text });
}

export function assertEmbeddingGemmaNative768(vector: readonly number[] | Float32Array): void {
  if (vector.length !== EMBEDDINGGEMMA_NATIVE_DIMENSION) {
    throw new Error(`EMBEDDINGGEMMA_NATIVE_DIMENSION_MISMATCH expected=768 got=${vector.length}`);
  }
  for (let index = 0; index < vector.length; index += 1) {
    if (!Number.isFinite(vector[index])) throw new Error(`EMBEDDINGGEMMA_NONFINITE_VALUE index=${index}`);
  }
}

export function projectEmbeddingGemmaMrlV1(
  native768: readonly number[] | Float32Array,
  dimension: EmbeddingGemmaMrlDimension,
): Float32Array {
  assertEmbeddingGemmaNative768(native768);
  const output = new Float32Array(dimension);
  let normSq = 0;
  for (let index = 0; index < dimension; index += 1) {
    const value = native768[index];
    output[index] = value;
    normSq += value * value;
  }
  const norm = Math.sqrt(normSq);
  if (!Number.isFinite(norm) || norm <= 0) throw new Error('EMBEDDINGGEMMA_MRL_ZERO_OR_INVALID_NORM');
  for (let index = 0; index < output.length; index += 1) output[index] /= norm;
  return output;
}

export function embeddingGemmaTaskRepresentationIdV1(
  mode: EmbeddingGemmaTaskModeV1,
  dimension: EmbeddingGemmaMrlDimension,
): string {
  const family = mode === 'code_retrieval_query' ? 'code_query' : mode;
  return dimension === 768 ? `${family}_768` : `${family}_mrl_${dimension}`;
}

export interface EmbeddingGemmaTaskRepresentationLineageV1 {
  schema: 'atlas.embeddinggemma-task-representation-lineage.v1';
  modelId: typeof EMBEDDINGGEMMA_MODEL_ID;
  modelRevision: string;
  mode: EmbeddingGemmaTaskModeV1;
  promptRevision: typeof EMBEDDINGGEMMA_PROMPT_REVISION_V1;
  nativeDimension: typeof EMBEDDINGGEMMA_NATIVE_DIMENSION;
  outputDimension: EmbeddingGemmaMrlDimension;
  representationId: string;
  representationRevision: string;
  projectionMethod: 'native-l2' | 'mrl-prefix-l2-renorm';
  persistenceAuthority: 'SEPARATE_CONTRACT';
}

export function buildEmbeddingGemmaTaskRepresentationLineageV1(input: {
  mode: EmbeddingGemmaTaskModeV1;
  dimension: EmbeddingGemmaMrlDimension;
  modelRevision: string;
  representationRevision: string;
}): EmbeddingGemmaTaskRepresentationLineageV1 {
  if (!input.modelRevision.trim()) throw new Error('EMBEDDINGGEMMA_MODEL_REVISION_REQUIRED');
  if (!input.representationRevision.trim()) throw new Error('EMBEDDINGGEMMA_REPRESENTATION_REVISION_REQUIRED');
  return {
    schema: 'atlas.embeddinggemma-task-representation-lineage.v1',
    modelId: EMBEDDINGGEMMA_MODEL_ID,
    modelRevision: input.modelRevision,
    mode: input.mode,
    promptRevision: EMBEDDINGGEMMA_PROMPT_REVISION_V1,
    nativeDimension: EMBEDDINGGEMMA_NATIVE_DIMENSION,
    outputDimension: input.dimension,
    representationId: embeddingGemmaTaskRepresentationIdV1(input.mode, input.dimension),
    representationRevision: input.representationRevision,
    projectionMethod: input.dimension === 768 ? 'native-l2' : 'mrl-prefix-l2-renorm',
    persistenceAuthority: 'SEPARATE_CONTRACT',
  };
}

export interface EmbeddingGemma2TaskRepresentationLineageV1 {
  schema: 'atlas.embeddinggemma2-task-representation-lineage.v1';
  modelId: typeof EMBEDDINGGEMMA2_BASE_MODEL_ID;
  modelRevision: string;
  mode: EmbeddingGemmaTaskModeV1;
  promptRevision: string;
  nativeDimension: typeof EMBEDDINGGEMMA_NATIVE_DIMENSION;
  outputDimension: EmbeddingGemmaMrlDimension;
  representationId: string;
  representationRevision: string;
  projectionMethod: 'native-l2' | 'mrl-prefix-l2-renorm';
  persistenceAuthority: 'SEPARATE_CONTRACT';
}

export function buildEmbeddingGemma2TaskRepresentationLineageV1(input: {
  mode: EmbeddingGemmaTaskModeV1;
  dimension: EmbeddingGemmaMrlDimension;
  modelRevision: string;
  representationRevision: string;
  promptRevision?: string;
}): EmbeddingGemma2TaskRepresentationLineageV1 {
  if (!input.modelRevision.trim()) throw new Error('EMBEDDINGGEMMA2_MODEL_REVISION_REQUIRED');
  if (!input.representationRevision.trim()) throw new Error('EMBEDDINGGEMMA2_REPRESENTATION_REVISION_REQUIRED');
  const promptRevision = (input.promptRevision ?? EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1).trim();
  if (!promptRevision) throw new Error('EMBEDDINGGEMMA2_PROMPT_REVISION_REQUIRED');
  return {
    schema: 'atlas.embeddinggemma2-task-representation-lineage.v1',
    modelId: EMBEDDINGGEMMA2_BASE_MODEL_ID,
    modelRevision: input.modelRevision,
    mode: input.mode,
    promptRevision,
    nativeDimension: EMBEDDINGGEMMA_NATIVE_DIMENSION,
    outputDimension: input.dimension,
    representationId: `eg2_${embeddingGemmaTaskRepresentationIdV1(input.mode, input.dimension)}`,
    representationRevision: input.representationRevision,
    projectionMethod: input.dimension === 768 ? 'native-l2' : 'mrl-prefix-l2-renorm',
    persistenceAuthority: 'SEPARATE_CONTRACT',
  };
}

export function buildEmbeddingCacheIdentityV1(input: {
  modelRevision: string;
  artifactChecksum: string;
  executorRevision: string;
  mode: EmbeddingGemmaTaskModeV1;
  promptRevision?: string;
  sourceTextDigest: string;
  representationRevision: string;
  outputDimension: EmbeddingGemmaMrlDimension;
}): string {
  const fields = [
    input.modelRevision,
    input.artifactChecksum,
    input.executorRevision,
    input.mode,
    input.promptRevision ?? EMBEDDINGGEMMA_PROMPT_REVISION_V1,
    input.sourceTextDigest,
    input.representationRevision,
    String(input.outputDimension),
  ];
  if (fields.some((value) => !value.trim())) throw new Error('EMBEDDING_CACHE_IDENTITY_FIELD_REQUIRED');
  return `egcache:${sha256(fields.join('\u001f'))}`;
}

export interface Eg2ErrorQueryEmbeddingContractV1 {
  schema: 'atlas.eg2-error-query-embedding.v1';
  modelId: typeof EMBEDDINGGEMMA2_BASE_MODEL_ID;
  targetRepresentationId: 'semantic_768_eg2_trt_rtx_v1';
  documentPromptRevision: typeof EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1;
  maxTokens: 512;
  nativeDimension: typeof EMBEDDINGGEMMA_NATIVE_DIMENSION;
  reject384Path: true;
  allowEg1VectorsAgainstEg2Query: false;
  formatted: EmbeddingGemmaFormattedInputV1;
}

/**
 * Formats error text and optional stack trace for EG2 code-retrieval error search
 * (`task: code retrieval | query: {text}`), recipe-matched to 512-token EG2 documents.
 */
export function encodeEg2ErrorQueryV1(input: {
  errorText: string;
  stackTrace?: string | null;
}): Eg2ErrorQueryEmbeddingContractV1 {
  const errorText = input.errorText.trim();
  if (!errorText) {
    throw new Error('EG2_ERROR_QUERY_TEXT_REQUIRED');
  }
  const stackTrace = input.stackTrace?.trim();
  const combined = stackTrace ? `${errorText}\n${stackTrace}` : errorText;
  return {
    schema: 'atlas.eg2-error-query-embedding.v1',
    modelId: EMBEDDINGGEMMA2_BASE_MODEL_ID,
    targetRepresentationId: 'semantic_768_eg2_trt_rtx_v1',
    documentPromptRevision: EMBEDDINGGEMMA2_CORPUS_PROMPT_REVISION_V1,
    maxTokens: 512,
    nativeDimension: EMBEDDINGGEMMA_NATIVE_DIMENSION,
    reject384Path: true,
    allowEg1VectorsAgainstEg2Query: false,
    formatted: encodeCodeRetrievalQuery(combined),
  };
}
