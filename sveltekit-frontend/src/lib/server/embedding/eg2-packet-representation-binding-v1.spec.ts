import { describe, expect, it } from 'vitest';
import { bindEg2PacketRepresentationV1, digestEg2PacketRegistryV1, EG2_PACKET_SOURCE_REPRESENTATION_ID } from './eg2-packet-representation-binding-v1.js';
import { digestSemanticEmbedding } from './semantic-lineage.js';
import type { CanonicalEg2EvidenceV1 } from '../atlas/openspec-board/task-to-ace-vertical-slice-v1.js';

const hash = (c: string) => 'sha256:' + c.repeat(64);
const vector = Float32Array.from({ length: 768 }, (_, i) => i === 0 ? 1 : 0);
const registry = {
  representation_id: EG2_PACKET_SOURCE_REPRESENTATION_ID, schema_version: 'atlas_representation_registry_v3',
  upstream_model_id: 'google/embeddinggemma-2', upstream_revision: 'eg2-trt-epcontext@' + hash('a'),
  tokenizer_revision: hash('b'), artifact_digest: hash('c'), native_dimensions: 768, output_dimensions: 768,
  dimension_method: 'NATIVE', normalization: 'L2', pooling: 'MEAN', quantization: 'f32', input_role: 'DOCUMENT',
  prompt_template_id: 'doc-v1', prompt_template_revision: 'doc-v1', max_input_tokens: 512, truncation_policy: 'END',
};
const evidence: CanonicalEg2EvidenceV1 = {
  chunkRowId: 'chunk-1', packetKey: 'packet-1', sourceRef: 'src/a.ts', sourceRevision: hash('a'),
  workspaceRevision: hash('b'), representationRevision: hash('f'), modelId: 'google/embeddinggemma-2',
  modelRevision: registry.upstream_revision, modelArtifactSha256: hash('d'), tokenizerSha256: registry.tokenizer_revision,
  inputRecipeSha256: hash('f'), inputSha256: hash('1'), vectorSha256: 'sha256:' + digestSemanticEmbedding(vector),
  vectorBytes: (() => { const b = new Uint8Array(3072); new DataView(b.buffer).setFloat32(0, 1, true); return b; })(),
  executionReceiptSha256: hash('2'), receiptVerified: true,
  recipeBinding: { engineSha256: registry.artifact_digest, contextModelSha256: hash('d'),
    corpusPromptRevision: 'doc-v1', maxTokens: 512 },
};
const input = { evidence, registry, vector, packetKey: evidence.packetKey, sourceRef: evidence.sourceRef,
  sourceRevision: evidence.sourceRevision, workspaceRevision: evidence.workspaceRevision };

describe('EG2 packet representation binding', () => {
  it('keeps registry, model and vector identities separate', () => {
    expect(bindEg2PacketRepresentationV1(input)).toEqual({
      sourceRepresentationId: EG2_PACKET_SOURCE_REPRESENTATION_ID,
      sourceRepresentationRevision: digestEg2PacketRegistryV1(registry), encoderRevision: registry.upstream_revision,
    });
  });
  it('rejects mismatched source, workspace, encoder and vector', () => {
    for (const override of [
      { packetKey: 'other' }, { sourceRef: 'src/b.ts' }, { sourceRevision: hash('3') },
      { workspaceRevision: hash('4') }, { encoderRevision: 'other' },
      { sourceRepresentationId: 'semantic_768' }, { vector: Float32Array.from(vector, x => x / 2) },
      { evidence: { ...evidence, representationRevision: '1' } },
      { registry: { ...registry, pooling: 'CLS' } }, { sourceDimension: 384 },
      { evidence: { ...evidence, vectorBytes: new Uint8Array(3072) } },
      { evidence: { ...evidence, recipeBinding: undefined } },
      { evidence: { ...evidence, inputRecipeSha256: hash('3') } },
    ]) expect(() => bindEg2PacketRepresentationV1({ ...input, ...override })).toThrow();
  });
});
