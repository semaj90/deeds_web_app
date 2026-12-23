import { digestSemanticEmbedding } from './semantic-lineage.js';
import { createHash } from 'node:crypto';
import type { CanonicalEg2EvidenceV1 } from '../atlas/openspec-board/task-to-ace-vertical-slice-v1.js';

export const EG2_PACKET_SOURCE_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const sha256 = /^sha256:[a-f0-9]{64}$/;
const registryKeys = ['representation_id', 'schema_version', 'upstream_model_id', 'upstream_revision',
  'tokenizer_revision', 'artifact_digest', 'native_dimensions', 'output_dimensions', 'dimension_method',
  'normalization', 'pooling', 'quantization', 'input_role', 'prompt_template_id',
  'prompt_template_revision', 'max_input_tokens', 'truncation_policy'] as const;
export type Eg2PacketRegistryRowV1 = Record<(typeof registryKeys)[number], unknown>;

/** Compare shared identities only. This does not validate vector bytes or admit a packet. */
export function matchEg2ReceiptRegistryV1(e: CanonicalEg2EvidenceV1, registry: Eg2PacketRegistryRowV1): boolean {
  const recipe = e.recipeBinding;
  return e.receiptVerified === true && e.modelId === 'google/embeddinggemma-2' &&
    e.representationRevision === e.inputRecipeSha256 && e.modelRevision === registry.upstream_revision &&
    !!recipe && sha256.test(recipe.contextModelSha256) && recipe.contextModelSha256 === e.modelArtifactSha256 &&
    recipe.engineSha256 === registry.artifact_digest && e.tokenizerSha256 === registry.tokenizer_revision &&
    recipe.corpusPromptRevision === registry.prompt_template_revision && recipe.maxTokens === Number(registry.max_input_tokens);
}

/** Same length-prefixed registry contract as the Go and projection owners. */
export function digestEg2PacketRegistryV1(row: Eg2PacketRegistryRowV1): string {
  if (!row || registryKeys.some(k => row[k] == null || String(row[k]).trim() === '') ||
      row.representation_id !== EG2_PACKET_SOURCE_REPRESENTATION_ID ||
      row.upstream_model_id !== 'google/embeddinggemma-2' ||
      !sha256.test(String(row.artifact_digest)) || !sha256.test(String(row.tokenizer_revision)) ||
      !/^eg2-trt-epcontext@sha256:[a-f0-9]{64}$/.test(String(row.upstream_revision)) ||
      Number(row.native_dimensions) !== 768 || Number(row.output_dimensions) !== 768 || row.normalization !== 'L2' ||
      row.dimension_method !== 'NATIVE' || row.pooling !== 'MEAN' || row.quantization !== 'f32' ||
      row.input_role !== 'DOCUMENT' || row.truncation_policy !== 'END' ||
      row.prompt_template_id !== row.prompt_template_revision) {
    throw new Error('EG2_PACKET_REGISTRY_UNQUALIFIED');
  }
  const hash = createHash('sha256');
  for (const value of ['atlas.eg2-registry-representation-revision.v1', ...registryKeys.map(k => String(row[k]))]) {
    const bytes = Buffer.from(value, 'utf8');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    hash.update(length).update(bytes);
  }
  return 'sha256:' + hash.digest('hex');
}

/** Validate the readback against the exact packet being written. This grants no write authority. */
export function bindEg2PacketRepresentationV1(input: {
  evidence: CanonicalEg2EvidenceV1;
  registry: Eg2PacketRegistryRowV1;
  packetKey: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  vector: readonly number[] | Float32Array;
  sourceRepresentationId?: string;
  sourceDimension?: number;
  encoderRevision?: string;
}): { sourceRepresentationId: string; sourceRepresentationRevision: string; encoderRevision: string } {
  const e = input.evidence;
  const registryRevision = digestEg2PacketRegistryV1(input.registry);
  // The inference receipt hashes the input recipe. The registry hashes its
  // own contract. Bind the two through their actual shared artifact fields.
  if (!matchEg2ReceiptRegistryV1(e, input.registry) ||
      ![e.representationRevision, e.modelArtifactSha256, e.tokenizerSha256, e.inputRecipeSha256,
        e.inputSha256, e.vectorSha256, e.executionReceiptSha256, e.sourceRevision, e.workspaceRevision]
        .every(v => typeof v === 'string' && sha256.test(v)) ||
      !e.chunkRowId || e.packetKey !== input.packetKey || e.sourceRef !== input.sourceRef ||
      e.sourceRevision !== input.sourceRevision || e.workspaceRevision !== input.workspaceRevision ||
      (input.sourceRepresentationId !== undefined && input.sourceRepresentationId !== EG2_PACKET_SOURCE_REPRESENTATION_ID) ||
      (input.sourceDimension !== undefined && input.sourceDimension !== 768) ||
      (input.encoderRevision !== undefined && input.encoderRevision !== e.modelRevision) ||
      e.vectorBytes.byteLength !== 768 * 4 ||
      'sha256:' + createHash('sha256').update(e.vectorBytes).digest('hex') !== e.vectorSha256 ||
      'sha256:' + digestSemanticEmbedding(input.vector) !== e.vectorSha256) {
    throw new Error('EG2_PACKET_REPRESENTATION_BINDING_MISMATCH');
  }
  return { sourceRepresentationId: EG2_PACKET_SOURCE_REPRESENTATION_ID,
    sourceRepresentationRevision: registryRevision, encoderRevision: e.modelRevision };
}
