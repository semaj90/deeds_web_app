import { createHash } from 'node:crypto';
import { cosineSimilarity } from '../../retrieval/packet-dense-rerank.js';
import type { CanonicalEg2EvidenceV1, ProvenChunkReadbackV1 } from './task-to-ace-vertical-slice-v1.js';
import type { VerifiedQueryRepresentationV1 } from '../execution/verified-context-service-v1.js';

const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Server-owned binding from the approved query/document compatibility receipt. */
export interface QualifiedEg2QueryForCandidatesV1 {
  query: string;
  vector: readonly number[];
  representation: VerifiedQueryRepresentationV1;
  documentModelArtifactSha256: string;
  documentTokenizerSha256: string;
  documentRepresentationRevision: string;
}

/** Score only the already authorized, independently read-back canonical cohort. */
export function scoreQualifiedEg2CandidatesV1(input: {
  query: QualifiedEg2QueryForCandidatesV1;
  workspaceRevision: string;
  representationRevision: string;
  chunks: readonly ProvenChunkReadbackV1[];
  proofs: ReadonlyMap<string, CanonicalEg2EvidenceV1>;
}): Map<string, number> {
  const { query, chunks, proofs } = input;
  const r = query.representation;
  if (!chunks.length || chunks.length !== proofs.size || r.dimensions !== 768
    || r.representationId !== 'semantic_768_eg2_trt_rtx_v1'
    || !r.modelRevision || !r.recipeRevision || r.queryDigest !== digest(query.query)
    || query.documentRepresentationRevision !== input.representationRevision
    || !/^sha256:[a-f0-9]{64}$/.test(query.documentModelArtifactSha256)
    || !/^sha256:[a-f0-9]{64}$/.test(query.documentTokenizerSha256)
    || query.vector.length !== 768 || query.vector.some(v => !Number.isFinite(v))) {
    throw new Error('EG2_QUERY_SCORE_BINDING_INVALID');
  }
  const bytes = Buffer.alloc(768 * 4);
  query.vector.forEach((v, i) => bytes.writeFloatLE(v, i * 4));
  if (digest(bytes) !== r.vectorDigest) throw new Error('EG2_QUERY_SCORE_DIGEST_MISMATCH');
  const queryVector = Array.from({ length: 768 }, (_, i) => bytes.readFloatLE(i * 4));
  const norm = (v: readonly number[]) => v.reduce((sum, x) => sum + x * x, 0);
  if (Math.abs(norm(queryVector) - 1) > 0.002) throw new Error('EG2_QUERY_SCORE_NORM_INVALID');
  const scores = new Map<string, number>();
  const seenRows = new Set<string>();
  for (const chunk of chunks) {
    const proof = proofs.get(chunk.chunkRowId);
    if (seenRows.has(chunk.chunkRowId) || scores.has(chunk.canonicalChunkId) || !proof
      || proof.chunkRowId !== chunk.chunkRowId || proof.packetKey !== chunk.packetKey
      || proof.sourceRef !== chunk.sourceRef || proof.sourceRevision !== chunk.sourceRevision
      || chunk.workspaceRevision !== input.workspaceRevision || proof.workspaceRevision !== input.workspaceRevision
      || chunk.representationRevision !== input.representationRevision || proof.representationRevision !== input.representationRevision
      || proof.modelId !== 'google/embeddinggemma-2' || proof.receiptVerified !== true
      || proof.modelRevision !== r.modelRevision
      || proof.tokenizerSha256 !== query.documentTokenizerSha256
      || proof.modelArtifactSha256 !== query.documentModelArtifactSha256
      || !(proof.vectorBytes instanceof Uint8Array) || proof.vectorBytes.byteLength !== 768 * 4
      || `sha256:${digest(proof.vectorBytes)}` !== proof.vectorSha256) {
      throw new Error('EG2_CANDIDATE_SCORE_IDENTITY_MISMATCH');
    }
    seenRows.add(chunk.chunkRowId);
    const view = new DataView(proof.vectorBytes.buffer, proof.vectorBytes.byteOffset, proof.vectorBytes.byteLength);
    const vector = Array.from({ length: 768 }, (_, i) => view.getFloat32(i * 4, true));
    if (vector.some(v => !Number.isFinite(v)) || Math.abs(norm(vector) - 1) > 0.002) {
      throw new Error('EG2_CANDIDATE_SCORE_VECTOR_INVALID');
    }
    const score = cosineSimilarity(queryVector, vector);
    if (!Number.isFinite(score)) throw new Error('EG2_CANDIDATE_SCORE_NONFINITE');
    scores.set(chunk.canonicalChunkId, score);
  }
  return scores;
}
