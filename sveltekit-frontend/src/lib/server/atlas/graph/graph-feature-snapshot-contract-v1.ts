import { z } from 'zod';

export interface GraphFeatureSnapshotRowV1 {
  packetKey: string;
  graphNodeKey?: string;
  sourceRef?: string;
  sourceRevision?: string;
  graphRevision: string;
  pagerank: number | null;
  personalizedPageRank: number | null;
  communityId: string | null;
  algorithmRevisions: string[];
}

export const graphFeatureSnapshotRowV1Schema = z.object({
  packetKey: z.string().min(1),
  graphNodeKey: z.string().min(1).optional(),
  sourceRef: z.string().min(1).optional(),
  sourceRevision: z.string().min(1).optional(),
  graphRevision: z.string().min(1),
  pagerank: z.number().finite().nullable(),
  personalizedPageRank: z.number().finite().nullable(),
  communityId: z.string().min(1).nullable(),
  algorithmRevisions: z.array(z.string().min(1)),
}).strict();

export const graphFeatureSnapshotAdmissionV1Schema = z.object({
  schema: z.literal('atlas.graph-feature-snapshot-admission.v1'),
  status: z.enum(['ADMITTED', 'BLOCKED_CURRENT_GRAPH']),
  workspaceRevision: z.string().min(1),
  graphRevision: z.string().min(1),
  ordinalMapChecksum: z.string().min(1),
  projectionBinding: z.object({ projectionRevision: z.string().min(1), nodeTableHash: z.string().min(1),
    edgeTableHash: z.string().min(1) }).strict().optional(),
  rows: z.array(graphFeatureSnapshotRowV1Schema),
  rowCount: z.number().int().nonnegative(),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
  reason: z.string().min(1).nullable(),
}).strict().superRefine((admission, ctx) => {
  if (admission.rowCount !== admission.rows.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['rowCount'], message: 'GRAPH_FEATURE_ROW_COUNT_MISMATCH' });
  }
  if (admission.status === 'ADMITTED' && admission.reason !== null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'ADMITTED_GRAPH_FEATURE_REASON_FORBIDDEN' });
  }
  if (admission.status === 'BLOCKED_CURRENT_GRAPH' && admission.reason === null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'BLOCKED_GRAPH_FEATURE_REASON_REQUIRED' });
  }
});
export type GraphFeatureSnapshotAdmissionV1 = z.infer<typeof graphFeatureSnapshotAdmissionV1Schema>;

/**
 * Admit graph features only against a sealed current graph manifest. This is
 * intentionally pure: it validates an already-read projection and performs
 * no graph computation, database write, or promotion.
 */
export function admitCurrentGraphFeatureSnapshotV1(input: {
  workspaceRevision: string;
  graphRevision: string;
  ordinalMapChecksum: string;
  graphManifestStatus: 'SEALED_CURRENT' | 'UNAVAILABLE' | 'HISTORICAL';
  projectionBinding?: { projectionRevision: string; nodeTableHash: string; edgeTableHash: string };
  expectedPacketKeys: readonly string[];
  rows: readonly GraphFeatureSnapshotRowV1[];
}): GraphFeatureSnapshotAdmissionV1 {
  const expected = new Set(input.expectedPacketKeys.filter(Boolean));
  const rows = input.rows.map((row) => graphFeatureSnapshotRowV1Schema.parse(row));
  const seen = new Set<string>();
  let reason: string | null = null;

  if (input.graphManifestStatus !== 'SEALED_CURRENT') {
    reason = `GRAPH_MANIFEST_${input.graphManifestStatus}`;
  } else if (expected.size === 0) {
    reason = 'CURRENT_GRAPH_NODE_SET_EMPTY';
  } else if (rows.length !== expected.size) {
    reason = 'GRAPH_FEATURE_ROW_COUNT_MISMATCH';
  } else {
    const nodeKeys = new Set<string>();
    for (const row of rows) {
      if (row.graphRevision !== input.graphRevision) {
        reason = 'GRAPH_FEATURE_REVISION_MISMATCH';
        break;
      }
      if (seen.has(row.packetKey)) {
        reason = 'GRAPH_FEATURE_DUPLICATE_PACKET_KEY';
        break;
      }
      if (!expected.has(row.packetKey)) {
        reason = 'GRAPH_FEATURE_UNKNOWN_PACKET_KEY';
        break;
      }
      if (row.graphNodeKey && nodeKeys.has(row.graphNodeKey)) {
        reason = 'GRAPH_FEATURE_DUPLICATE_NODE_KEY';
        break;
      }
      if (row.graphNodeKey) nodeKeys.add(row.graphNodeKey);
      seen.add(row.packetKey);
    }
    if (!reason && seen.size !== expected.size) reason = 'GRAPH_FEATURE_NODE_MISSING';
  }

  return graphFeatureSnapshotAdmissionV1Schema.parse({
    schema: 'atlas.graph-feature-snapshot-admission.v1',
    status: reason ? 'BLOCKED_CURRENT_GRAPH' : 'ADMITTED',
    workspaceRevision: input.workspaceRevision,
    graphRevision: input.graphRevision,
    ordinalMapChecksum: input.ordinalMapChecksum,
    ...(input.projectionBinding ? { projectionBinding: input.projectionBinding } : {}),
    rows,
    rowCount: rows.length,
    canonicalAuthority: false,
    writesPerformed: false,
    reason,
  });
}

