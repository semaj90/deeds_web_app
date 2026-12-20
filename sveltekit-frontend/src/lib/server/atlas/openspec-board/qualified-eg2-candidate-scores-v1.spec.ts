import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { scoreQualifiedEg2CandidatesV1 } from './qualified-eg2-candidate-scores-v1.js';
import type { CanonicalEg2EvidenceV1, ProvenChunkReadbackV1 } from './task-to-ace-vertical-slice-v1.js';

const sha = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
const vector = (index: number) => {
  const bytes = Buffer.alloc(768 * 4);
  bytes.writeFloatLE(1, index * 4);
  return Uint8Array.from(bytes);
};
function fixture() {
  const workspaceRevision = 'workspace';
  const representationRevision = 'representation';
  const artifact = `sha256:${'a'.repeat(64)}`;
  const chunks = [0, 1].map(i => ({ chunkRowId: `row${i}`, canonicalChunkId: `chunk${i}`,
    packetKey: `packet${i}`, sourceRef: `source${i}`, sourceRevision: `revision${i}`,
    workspaceRevision, representationRevision, contentHash: `hash${i}`, diskSha256Matched: true }));
  const proofs = new Map<string, CanonicalEg2EvidenceV1>(chunks.map((c, i) => {
    const vectorBytes = vector(i);
    return [c.chunkRowId, { ...c, modelId: 'google/embeddinggemma-2', modelRevision: 'document-model',
      modelArtifactSha256: artifact, tokenizerSha256: artifact, inputRecipeSha256: artifact,
      inputSha256: artifact, vectorBytes, vectorSha256: `sha256:${sha(vectorBytes)}`,
      executionReceiptSha256: artifact, receiptVerified: true }];
  }));
  const query = { query: 'find symbol', vector: Array.from({ length: 768 }, (_, i) => Number(i === 0)),
    representation: { representationId: 'semantic_768_eg2_trt_rtx_v1' as const, modelRevision: 'document-model',
      recipeRevision: 'query-recipe', queryDigest: sha('find symbol'), vectorDigest: sha(vector(0)), dimensions: 768 as const },
    documentModelArtifactSha256: artifact, documentTokenizerSha256: artifact, documentRepresentationRevision: representationRevision };
  return { workspaceRevision, representationRevision, chunks, proofs, query };
}
describe('qualified EG2 candidate scores', () => {
  it('scores the exact readback vectors and preserves chunk identity', () => {
    expect([...scoreQualifiedEg2CandidatesV1(fixture())]).toEqual([['chunk0', 1], ['chunk1', 0]]);
  });
  it.each(['query', 'vector', 'model', 'workspace', 'source', 'digest', 'duplicate', 'revision'] as const)(
    'rejects %s substitution', failure => {
      const f = fixture();
      if (failure === 'query') f.query.query = 'other';
      if (failure === 'vector') f.query.vector[0] = 0;
      if (failure === 'model') f.proofs.get('row0')!.modelRevision = 'other';
      if (failure === 'workspace') f.workspaceRevision = 'other';
      if (failure === 'source') f.proofs.get('row0')!.sourceRevision = 'other';
      if (failure === 'digest') f.proofs.get('row0')!.vectorBytes = vector(1);
      if (failure === 'duplicate') f.chunks[1] = f.chunks[0]!;
      if (failure === 'revision') f.query.documentRepresentationRevision = 'other';
      expect(() => scoreQualifiedEg2CandidatesV1(f)).toThrow();
    },
  );
});
