import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { SummaryRoutingPayloadV1 } from './summary-routing-payload-v1.js';

/** A queue-safe identity contract for EG2 summary vectors; it is not a write authorization. */
export const EG2_SUMMARY_MODEL_ID = 'google/embeddinggemma-2' as const;
export const EG2_SUMMARY_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1' as const;
export const EG2_SUMMARY_PROMPT_REVISION = 'embeddinggemma2.summary-document.title-none-512.v1' as const;

const sha256 = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const Body = z.object({
  schema: z.literal('atlas.eg2-summary-embedding-job.v2'),
  jobId: sha256,
  chunkRowId: z.string().uuid(),
  canonicalChunkId: z.string().min(1),
  packetKey: z.string().min(1).nullable(),
  sourceRef: z.string().min(1),
  sourceRevision: sha256,
  workspaceRevision: sha256,
  bindingChecksum: sha256,
  summaryDigest: sha256,
  routingPayloadChecksum: sha256,
  modelId: z.literal(EG2_SUMMARY_MODEL_ID),
  modelRevision: sha256,
  representationId: z.literal(EG2_SUMMARY_REPRESENTATION_ID),
  representationRevision: sha256,
  promptRevision: z.literal(EG2_SUMMARY_PROMPT_REVISION),
  producerRevision: z.string().min(1),
  canonicalAuthority: z.literal(false),
  writesAuthorized: z.literal(false),
}).strict();

export type Eg2SummaryEmbeddingJobV2 = z.infer<typeof Body>;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')}`;
}

/**
 * Produces an EG2-specific identity message from the canonical summary-routing payload.
 * Requires caller-pinned EG2 artifacts. No vectors, summary text, database writes, or authority
 * are included. The current V1 semantic_768 consumer is deliberately not reused because its
 * representation identity cannot distinguish EG2 from earlier EmbeddingGemma spaces.
 */
export function buildEg2SummaryEmbeddingJobV2(input: {
  payload: SummaryRoutingPayloadV1;
  modelRevision: string;
  representationRevision: string;
  producerRevision: string;
}): Eg2SummaryEmbeddingJobV2 {
  const p = input.payload;
  if (p.summary.state !== 'CURRENT' || p.summary.source !== 'CANONICAL_SUMMARY_TEXT'
    || p.summary.admissionStatus !== 'ADMITTED' || !p.summary.textDigest) {
    throw new Error('EG2_SUMMARY_REQUIRES_CURRENT_ADMITTED_SUMMARY');
  }
  if (p.semantic.summaryEmbeddingAvailable) throw new Error('EG2_SUMMARY_VECTOR_ALREADY_BOUND');
  if (p.identity.sourceRevision !== p.summary.sourceAlignment.sourceRevision
    || p.identity.workspaceRevision !== p.summary.sourceAlignment.workspaceRevision
    || p.summary.sourceAlignment.status !== 'CURRENT_LINEAGE_EXACT') {
    throw new Error('EG2_SUMMARY_SOURCE_BINDING_MISMATCH');
  }
  const body = {
    schema: 'atlas.eg2-summary-embedding-job.v2' as const,
    jobId: digest({
      chunkRowId: p.identity.chunkRowId,
      sourceRevision: p.identity.sourceRevision,
      workspaceRevision: p.identity.workspaceRevision,
      summaryDigest: p.summary.textDigest,
      modelId: EG2_SUMMARY_MODEL_ID,
      modelRevision: input.modelRevision,
      representationId: EG2_SUMMARY_REPRESENTATION_ID,
      representationRevision: input.representationRevision,
      promptRevision: EG2_SUMMARY_PROMPT_REVISION,
    }),
    chunkRowId: p.identity.chunkRowId,
    canonicalChunkId: p.identity.canonicalChunkId,
    packetKey: p.identity.packetKey,
    sourceRef: p.identity.sourceRef,
    sourceRevision: p.identity.sourceRevision,
    workspaceRevision: p.identity.workspaceRevision,
    bindingChecksum: p.identity.bindingChecksum,
    summaryDigest: p.summary.textDigest,
    routingPayloadChecksum: p.payloadChecksum,
    modelId: EG2_SUMMARY_MODEL_ID,
    modelRevision: input.modelRevision,
    representationId: EG2_SUMMARY_REPRESENTATION_ID,
    representationRevision: input.representationRevision,
    promptRevision: EG2_SUMMARY_PROMPT_REVISION,
    producerRevision: input.producerRevision,
    canonicalAuthority: false as const,
    writesAuthorized: false as const,
  };
  return Body.parse(body);
}
