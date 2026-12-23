import { assertCandidateOrdinalMapIntegrityV1, buildCandidateReverseIndexV1, candidateOrdinalMapV1Schema, type CandidateOrdinalMapV1 } from '../features/canonical-candidate-v1.js';
import { buildCandidateOrdinalBitsetSelectionV1, compileCandidateOrdinalBitsetGateV1 } from '../features/candidate-ordinal-bitset-selection-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { scoreCompactKnnTileWithOrdinalGateCpuV1 } from '../retrieval/compact-knn-topk.js';
import { z } from 'zod';
import { appendWorkspaceEventV1, assertWorkspaceEventChecksumV1, deriveWorkspaceHeadRevisionV1, WorkspaceEventV1Schema, WorkspaceHeadV1Schema, type WorkspaceEventV1, type WorkspaceHeadV1 } from './workspace-event-sourcing-v1.js';

/** Read-only projection state. The durable workspace stream remains the authority.
 * A map is immutable within a DAG epoch. New membership requires a fresh snapshot.
 */
export interface OrdinalEpochReplayV1 {
  readonly schema: 'atlas.ordinal-epoch-replay.v1';
  readonly ordinalMap: CandidateOrdinalMapV1;
  readonly head: WorkspaceHeadV1;
  readonly graphWatermark: string;
  readonly dagEpoch: string;
  readonly retiredOrdinals: readonly number[];
  readonly eligibleOrdinals: readonly number[];
  readonly delivered: readonly { sequence: bigint; checksum: string }[];
  readonly resyncRequired: boolean;
  readonly checksum: string;
}

function seal(state: Omit<OrdinalEpochReplayV1, 'checksum'>): OrdinalEpochReplayV1 {
  return { ...state, checksum: canonicalSha256V1({
    schema: state.schema, map: { checksum: state.ordinalMap.ordinalMapChecksum, producer: state.ordinalMap.producerRevision },
    head: { ...state.head, lastEventSequence: state.head.lastEventSequence.toString() },
    graphWatermark: state.graphWatermark, dagEpoch: state.dagEpoch,
    retiredOrdinals: state.retiredOrdinals, eligibleOrdinals: state.eligibleOrdinals,
    delivered: state.delivered.map(d => ({ ...d, sequence: d.sequence.toString() })),
    resyncRequired: state.resyncRequired,
  }) };
}

function validate(state: OrdinalEpochReplayV1): void {
  assertCandidateOrdinalMapIntegrityV1(candidateOrdinalMapV1Schema.parse(state.ordinalMap));
  WorkspaceHeadV1Schema.parse(state.head);
  if (state.head.workspaceHeadRevision !== deriveWorkspaceHeadRevisionV1(
    state.head.baseSnapshotRevision, state.head.lastEventSequence, state.head.deltaRootChecksum,
  )) throw new Error('ORDINAL_EPOCH_HEAD_CHECKSUM_MISMATCH');
  const retired = new Set(state.retiredOrdinals);
  const validOrdinal = (n: number) => Number.isInteger(n) && n >= 0 && n < state.ordinalMap.rowCount;
  if (retired.size !== state.retiredOrdinals.length || state.eligibleOrdinals.some(n => !validOrdinal(n) || retired.has(n))
    || state.retiredOrdinals.some(n => !validOrdinal(n)) || new Set(state.eligibleOrdinals).size !== state.eligibleOrdinals.length
    || state.delivered.length > 256) throw new Error('ORDINAL_EPOCH_STATE_INVALID');
  const { checksum, ...body } = state;
  if (seal(body).checksum !== checksum) throw new Error('ORDINAL_EPOCH_CHECKSUM_MISMATCH');
}

/** Recover a run-scoped checkpoint. The caller must still compare the live
 * authoritative head/watermark with compileOrdinalEpochGateV1 before retrieval.
 * A checksum detects corruption and does not authenticate the checkpoint.
 */
export function restoreOrdinalEpochReplayV1(json: string): OrdinalEpochReplayV1 {
  if (Buffer.byteLength(json, 'utf8') > 32 * 1024 * 1024) throw new Error('ORDINAL_EPOCH_CHECKPOINT_TOO_LARGE');
  const seq = z.string().regex(/^(0|[1-9][0-9]{0,19})$/).transform(v => BigInt(v));
  const decoded = z.object({
    schema: z.literal('atlas.ordinal-epoch-replay.v1'), ordinalMap: candidateOrdinalMapV1Schema,
    head: WorkspaceHeadV1Schema.omit({ lastEventSequence: true }).extend({ lastEventSequence: seq }),
    graphWatermark: z.string().min(1), dagEpoch: z.string().min(1),
    retiredOrdinals: z.array(z.number().int().nonnegative()), eligibleOrdinals: z.array(z.number().int().nonnegative()),
    delivered: z.array(z.object({ sequence: seq, checksum: z.string().regex(/^sha256:[a-f0-9]{64}$/) })).max(256),
    resyncRequired: z.boolean(), checksum: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict().parse(JSON.parse(json));
  const parsed: OrdinalEpochReplayV1 = {
    ...decoded,
    ordinalMap: candidateOrdinalMapV1Schema.parse(decoded.ordinalMap),
    head: WorkspaceHeadV1Schema.parse(decoded.head),
    delivered: decoded.delivered.map(d => ({ sequence: z.bigint().parse(d.sequence), checksum: d.checksum })),
  };
  validate(parsed);
  return parsed;
}

export function serializeOrdinalEpochReplayV1(state: OrdinalEpochReplayV1): string {
  validate(state);
  return JSON.stringify(state, (_key, value: unknown) => typeof value === 'bigint' ? value.toString() : value);
}

export function startOrdinalEpochReplayV1(input: {
  ordinalMap: CandidateOrdinalMapV1; head: WorkspaceHeadV1; graphWatermark: string;
  dagEpoch: string; eligibleOrdinals: readonly number[];
}): OrdinalEpochReplayV1 {
  const map = candidateOrdinalMapV1Schema.parse(input.ordinalMap);
  assertCandidateOrdinalMapIntegrityV1(map);
  const head = WorkspaceHeadV1Schema.parse(input.head);
  if (head.workspaceHeadRevision !== deriveWorkspaceHeadRevisionV1(head.baseSnapshotRevision, head.lastEventSequence, head.deltaRootChecksum)) {
    throw new Error('ORDINAL_EPOCH_HEAD_CHECKSUM_MISMATCH');
  }
  if (!input.graphWatermark.trim() || !input.dagEpoch.trim()) throw new Error('ORDINAL_EPOCH_IDENTITY_REQUIRED');
  if (map.workspaceRevision !== head.workspaceHeadRevision) throw new Error('ORDINAL_EPOCH_HEAD_MISMATCH');
  const eligible = [...input.eligibleOrdinals].sort((a, b) => a - b);
  // The existing bitset owner checks range and duplicate ordinals.
  buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: map, selectedOrdinals: eligible });
  if (eligible.some(i => map.candidates[i]!.degradedIdentity || !map.candidates[i]!.sourceRef
    || !/^sha256:[a-f0-9]{64}$/.test(map.candidates[i]!.sourceRevision))) {
    throw new Error('ORDINAL_EPOCH_SOURCE_BINDING_REQUIRED');
  }
  return seal({ schema: 'atlas.ordinal-epoch-replay.v1', ordinalMap: map, head, graphWatermark: input.graphWatermark,
    dagEpoch: input.dagEpoch, retiredOrdinals: [], eligibleOrdinals: eligible, delivered: [], resyncRequired: false });
}

/** Replay one already-admitted workspace event. Gaps, changed epochs and graph
 * changes invalidate the projection until a full qualified snapshot is supplied.
 */
export function replayOrdinalEpochEventV1(state: OrdinalEpochReplayV1, input: {
  event: WorkspaceEventV1; ordinalMapChecksum: string; dagEpoch: string; graphWatermark: string;
}): { status: 'APPLIED' | 'DUPLICATE' | 'RESYNC_REQUIRED'; state: OrdinalEpochReplayV1 } {
  validate(state);
  const event = WorkspaceEventV1Schema.parse(input.event);
  assertWorkspaceEventChecksumV1(event);
  const resync = () => ({ status: 'RESYNC_REQUIRED' as const, state: seal({ ...state, resyncRequired: true }) });
  if (state.resyncRequired || input.ordinalMapChecksum !== state.ordinalMap.ordinalMapChecksum
    || input.dagEpoch !== state.dagEpoch || input.graphWatermark !== state.graphWatermark
    || event.workspaceId !== state.head.workspaceId || event.baseSnapshotRevision !== state.head.baseSnapshotRevision) return resync();
  if (!event.provenance) return resync();
  if (event.sequence <= state.head.lastEventSequence) {
    const prior = state.delivered.find(d => d.sequence === event.sequence);
    return prior?.checksum === event.eventChecksum ? { status: 'DUPLICATE', state } : resync();
  }
  let head: WorkspaceHeadV1;
  try { head = appendWorkspaceEventV1(state.head, event); } catch { return resync(); }
  // New or changed membership/representations need a newly qualified map.
  if (['GRAPH_EDGE_CHANGED', 'SOURCE_CREATED', 'PACKET_ADMITTED', 'CHUNK_CHANGED',
    'REPRESENTATION_UPDATED', 'CLASSIFIER_EVIDENCE_UPDATED', 'SOURCE_RENAMED'].includes(event.eventType)) return resync();
  if (['SOURCE_UPDATED', 'SOURCE_DELETED'].includes(event.eventType)
    && !event.participants.some(p => p.role === 'SOURCE' && p.relation === 'SUBJECT')) return resync();
  const retired = new Set(state.retiredOrdinals);
  const targets = event.participants.filter(p => p.relation === 'INVALIDATES'
    || (p.role === 'SOURCE' && p.relation === 'SUBJECT'
      && ['SOURCE_UPDATED', 'SOURCE_DELETED', 'SOURCE_RENAMED'].includes(event.eventType)));
  for (const target of targets) {
    const matches = state.ordinalMap.candidates.filter(c =>
      target.role === 'SOURCE' ? c.sourceRef === target.canonicalId
        : target.role === 'PACKET' ? c.packetKey === target.canonicalId
        : target.role === 'CHUNK' || target.role === 'GRAPH_NODE' || target.role === 'FEATURE' || target.role === 'REPRESENTATION'
          ? c.canonicalId === target.canonicalId : false);
    // Unknown invalidation scope cannot safely be mapped to a dense ordinal.
    if (!matches.length) return resync();
    if (!target.revision || matches.some(c => target.role === 'SOURCE'
      ? c.sourceRevision !== target.revision
      : target.role === 'PACKET' || target.role === 'CHUNK'
        ? c.sourceRevision !== target.revision
        : true)) return resync();
    for (const c of matches) retired.add(c.candidateOrdinal);
  }
  const retiredOrdinals = [...retired].sort((a, b) => a - b);
  const eligibleOrdinals = state.eligibleOrdinals.filter(i => !retired.has(i));
  // Bound duplicate history. Older deliveries require snapshot recovery.
  const delivered = [...state.delivered, { sequence: event.sequence, checksum: event.eventChecksum }].slice(-256);
  return { status: 'APPLIED', state: seal({ ...state, head, retiredOrdinals, eligibleOrdinals, delivered }) };
}

/** Compile only against the independently observed current head and watermark.
 * A stale or incomplete projection cannot yield an admitted retrieval gate.
 */
export function compileOrdinalEpochGateV1(state: OrdinalEpochReplayV1, current: {
  workspaceId: string; workspaceHeadRevision: string; graphWatermark: string; dagEpoch: string; ordinalMapChecksum: string;
}) {
  validate(state);
  if (state.resyncRequired || current.workspaceId !== state.head.workspaceId
    || current.workspaceHeadRevision !== state.head.workspaceHeadRevision
    || current.graphWatermark !== state.graphWatermark || current.dagEpoch !== state.dagEpoch
    || current.ordinalMapChecksum !== state.ordinalMap.ordinalMapChecksum) throw new Error('ORDINAL_EPOCH_STALE');
  return compileCandidateOrdinalBitsetGateV1({ ordinalMap: state.ordinalMap,
    selection: buildCandidateOrdinalBitsetSelectionV1({ ordinalMap: state.ordinalMap, selectedOrdinals: state.eligibleOrdinals }) });
}

/** Build a graph gate from a freshly read authority head for each dispatch. */
export function createOrdinalEpochGraphEligibilityProviderV1(input: {
  readState: (scope: { workspaceRevision: string; graphRevision: string; signal: AbortSignal }) => Promise<{
    state: OrdinalEpochReplayV1;
    current: Parameters<typeof compileOrdinalEpochGateV1>[1];
    repoId: string;
  }>;
}) {
  return async (scope: { workspaceRevision: string; graphRevision: string; signal: AbortSignal }) => {
    const { state, current, repoId } = await input.readState(scope);
    if (!repoId?.trim() || scope.signal.aborted || state.ordinalMap.workspaceRevision !== scope.workspaceRevision ||
        state.graphWatermark !== scope.graphRevision) throw new Error('ORDINAL_GRAPH_SCOPE_MISMATCH');
    const gate = compileOrdinalEpochGateV1(state, current);
    return { gate, index: buildCandidateReverseIndexV1(state.ordinalMap), repoId };
  };
}

/** Recheck the authority head at each scoring boundary. The caller supplies a
 * fresh readback from its existing authority adapter, never a cached gate.
 */
export function scoreOrdinalEpochTileCpuV1(input: {
  state: OrdinalEpochReplayV1;
  readCurrent: () => Parameters<typeof compileOrdinalEpochGateV1>[1];
  tile: Omit<Parameters<typeof scoreCompactKnnTileWithOrdinalGateCpuV1>[0], 'gate'>;
}) {
  const gate = compileOrdinalEpochGateV1(input.state, input.readCurrent());
  return scoreCompactKnnTileWithOrdinalGateCpuV1({ ...input.tile, gate });
}

