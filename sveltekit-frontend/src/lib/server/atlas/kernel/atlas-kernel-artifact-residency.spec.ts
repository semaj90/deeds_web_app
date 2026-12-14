import { describe, expect, it } from 'vitest';
import { buildResidencyPlan } from '../policy/ace-residency.js';
import { AtlasKernelArtifactHandleV1Schema } from './atlas-kernel-session.js';
import {
  assertNoInlineLargeMatrixInJsonHostMessage,
  CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1,
  toAceResidencyManifestFromHandle,
  validateKernelArtifactHandleForRead,
} from './atlas-kernel-artifact-residency.js';

const sampleHandle = AtlasKernelArtifactHandleV1Schema.parse({
  schema: 'atlas.kernel-artifact-handle.v1',
  artifactId: 'art-sem-768',
  representationId: 'semantic_768_eg2_trt_rtx_v1',
  representationRevision: 'rep-r1',
  workspaceRevision: 'ws-1',
  graphRevision: 'g-1',
  checksumSha256: 'a'.repeat(64),
  format: 'MMAP_F32',
  rows: 1000,
  cols: 768,
  byteLength: 3_072_000,
  readOnly: true,
});

describe('Section 7: Kernel Artifact Handles & ACE Residency Integration (7.1–7.6)', () => {
  it('defines canonical handle compatibility for all 7 artifact families and delegates residency planning to ACE (7.1, 7.2, 7.6)', () => {
    expect(Object.keys(CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1)).toEqual([
      'semantic_768',
      'pca_latent',
      'candidate_feature_matrix',
      'graph_snapshot',
      'hypergraph_incidence',
      'source_card',
      'compact_topk',
    ]);

    const m1 = toAceResidencyManifestFromHandle({
      handle: sampleHandle,
      fidelity: CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1.semantic_768.aceFidelity,
      residency: 'HOT',
      utility: 0.9,
      transferCostMs: 2.5,
      recomputeCostMs: 140.0,
    });
    const m2 = toAceResidencyManifestFromHandle({
      handle: { ...sampleHandle, artifactId: 'art-topk', format: 'ARROW_IPC', byteLength: 4096 },
      fidelity: CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1.compact_topk.aceFidelity,
      residency: 'VERY_HOT',
      utility: 0.95,
      transferCostMs: 0.2,
      recomputeCostMs: 12.0,
    });

    const plan = buildResidencyPlan([m1, m2], { maxBytes: 100_000 });
    expect(plan.selected.map((s) => s.objectId)).toEqual(['art-topk']);
    expect(plan.deferred.map((d) => d.objectId)).toEqual(['art-sem-768']);
  });

  it('prohibits embedding large 768D float matrices in JSON host messages (7.3)', () => {
    expect(() =>
      assertNoInlineLargeMatrixInJsonHostMessage({
        embeddings: new Array(768).fill(0.1),
      }),
    ).toThrow(/INLINE_MATRIX_PAYLOAD_FORBIDDEN:embeddings:768/);

    expect(() =>
      assertNoInlineLargeMatrixInJsonHostMessage({
        artifactHandleId: 'art-sem-768',
        scores: [0.9, 0.8],
      }),
    ).not.toThrow();
  });

  it('validates checksums/revisions, triggers fail-open refetch on stale non-gate reads, and blocks stale exact-promotion/mutation reads (7.4, 7.5)', () => {
    const ok = validateKernelArtifactHandleForRead({
      handle: sampleHandle,
      session: { workspaceRevision: 'ws-1', graphRevision: 'g-1' },
      actualChecksumSha256: 'a'.repeat(64),
    });
    expect(ok.ok).toBe(true);

    const staleChecksum = validateKernelArtifactHandleForRead({
      handle: sampleHandle,
      session: { workspaceRevision: 'ws-1', graphRevision: 'g-1' },
      actualChecksumSha256: 'b'.repeat(64),
    });
    expect(staleChecksum).toEqual({
      ok: false,
      action: 'REFETCH_OR_RECOMPUTE',
      reason: 'ARTIFACT_CHECKSUM_MISMATCH',
    });

    expect(() =>
      validateKernelArtifactHandleForRead({
        handle: sampleHandle,
        session: { workspaceRevision: 'ws-2', graphRevision: 'g-1' },
        actualChecksumSha256: 'a'.repeat(64),
        forExactPromotionOrMutation: true,
      }),
    ).toThrow(/STALE_ARTIFACT_FORBIDDEN_FOR_EXACT_GATE:ARTIFACT_WORKSPACE_REVISION_STALE/);
  });
});
