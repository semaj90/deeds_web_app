import {
  validateResidencyManifest,
  type Fidelity,
  type GpuResidencyManifest,
  type ResidencyTier,
} from '../policy/ace-residency.js';
import {
  AtlasKernelArtifactHandleV1Schema,
  type AtlasKernelArtifactHandleV1,
  type AtlasKernelSessionV1,
} from './atlas-kernel-session.js';

export type CanonicalArtifactFamily =
  | 'semantic_768'
  | 'pca_latent'
  | 'candidate_feature_matrix'
  | 'graph_snapshot'
  | 'hypergraph_incidence'
  | 'source_card'
  | 'compact_topk';

export const CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1: Readonly<
  Record<CanonicalArtifactFamily, { preferredFormats: readonly AtlasKernelArtifactHandleV1['format'][]; aceFidelity: Fidelity }>
> = {
  semantic_768: { preferredFormats: ['MMAP_F32', 'ARROW_IPC'], aceFidelity: 'SEMANTIC_768' },
  pca_latent: { preferredFormats: ['MMAP_F32', 'ARROW_IPC'], aceFidelity: 'LATENT_128' },
  candidate_feature_matrix: { preferredFormats: ['ARROW_IPC', 'MMAP_F32'], aceFidelity: 'FEATURE_ROW' },
  graph_snapshot: { preferredFormats: ['ARROW_IPC', 'PROTOBUF'], aceFidelity: 'METADATA' },
  hypergraph_incidence: { preferredFormats: ['ARROW_IPC', 'PROTOBUF'], aceFidelity: 'METADATA' },
  source_card: { preferredFormats: ['JSON', 'MSGPACK'], aceFidelity: 'SOURCE_CARD' },
  compact_topk: { preferredFormats: ['ARROW_IPC', 'RAW_BYTES'], aceFidelity: 'SEMANTIC_COMPRESSED' },
};

export function toAceResidencyManifestFromHandle(input: {
  handle: AtlasKernelArtifactHandleV1;
  fidelity: Fidelity;
  residency: ResidencyTier;
  utility: number;
  transferCostMs: number;
  recomputeCostMs: number;
  preemptible?: boolean;
}): GpuResidencyManifest {
  const handle = AtlasKernelArtifactHandleV1Schema.parse(input.handle);
  return validateResidencyManifest({
    objectId: handle.artifactId,
    representationId: handle.representationId,
    representationRevision: handle.representationRevision,
    fidelity: input.fidelity,
    residency: input.residency,
    bytes: Math.max(1, handle.byteLength),
    utility: input.utility,
    transferCostMs: input.transferCostMs,
    recomputeCostMs: input.recomputeCostMs,
    preemptible: input.preemptible ?? true,
  });
}

export function assertNoInlineLargeMatrixInJsonHostMessage(
  payload: Record<string, unknown>,
  maxInlineFloats = 128,
): void {
  for (const [key, value] of Object.entries(payload)) {
    if (Array.isArray(value) && value.length > maxInlineFloats && value.every((v) => typeof v === 'number')) {
      throw new Error(`INLINE_MATRIX_PAYLOAD_FORBIDDEN:${key}:${value.length}`);
    }
    if (Array.isArray(value) && value.length > 0 && Array.isArray(value[0]) && value.length * value[0].length > maxInlineFloats) {
      throw new Error(`INLINE_MATRIX_PAYLOAD_FORBIDDEN:${key}`);
    }
  }
}

export type ArtifactReadValidationResult =
  | { ok: true; handle: AtlasKernelArtifactHandleV1 }
  | { ok: false; action: 'REFETCH_OR_RECOMPUTE'; reason: string };

export function validateKernelArtifactHandleForRead(input: {
  handle: AtlasKernelArtifactHandleV1;
  session: Pick<AtlasKernelSessionV1, 'workspaceRevision' | 'graphRevision'>;
  actualChecksumSha256: string;
  forExactPromotionOrMutation?: boolean;
}): ArtifactReadValidationResult {
  const handle = AtlasKernelArtifactHandleV1Schema.parse(input.handle);
  let reason: string | null = null;
  if (handle.checksumSha256 !== input.actualChecksumSha256) {
    reason = 'ARTIFACT_CHECKSUM_MISMATCH';
  } else if (handle.workspaceRevision !== input.session.workspaceRevision) {
    reason = 'ARTIFACT_WORKSPACE_REVISION_STALE';
  } else if (handle.graphRevision !== input.session.graphRevision) {
    reason = 'ARTIFACT_GRAPH_REVISION_STALE';
  }

  if (reason !== null) {
    if (input.forExactPromotionOrMutation) {
      throw new Error(`STALE_ARTIFACT_FORBIDDEN_FOR_EXACT_GATE:${reason}`);
    }
    return { ok: false, action: 'REFETCH_OR_RECOMPUTE', reason };
  }
  return { ok: true, handle };
}
