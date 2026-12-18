import {
  candidateOrdinalMapChecksum, type OrdinalUniverseMapV1,
} from '../features/canonical-candidate-v1.js';
import { createHash } from 'node:crypto';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import {
  buildContextManifestV2, computeOrderedSelectionChecksumV1, computeSelectedOrdinalSetChecksumV1,
  type ContextManifestV2IdentityInput,
} from '../graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../graph/graph-runtime-contracts.js';
import {
  fuseCrossCorpusUniverseSelectionsV1, verifySearchRuntimeUniverseSelectedCandidateSetV1, type CrossCorpusFusionResultV1,
  type SearchRuntimeUniverseSelectedCandidateSetV1,
} from './search-runtime-selected-candidate-set-v1.js';

/** Build a read-only context identity from verified, separately scoped universes.
 * Ordinals here address the ordered fusion snapshot, never an individual parent map.
 * Caller must independently qualify source readback and any task binding.
 */
export function buildCrossCorpusContextManifestV1(input: {
  query: string;
  requestId: string;
  tokenBudget: number;
  lanes: readonly { selection: SearchRuntimeUniverseSelectedCandidateSetV1; universe: OrdinalUniverseMapV1 }[];
  fusion: CrossCorpusFusionResultV1;
  retrievalPolicyRevision: string;
  acePlaybookRevision: string;
  taskBinding?: NonNullable<ContextManifestV2IdentityInput['taskBinding']>;
}) {
  const { fusion } = input;
  const { fusionChecksum, ...fusionBody } = fusion;
  if (fusion.requestId !== input.requestId || candidateOrdinalMapChecksum(fusionBody) !== fusionChecksum
    || !fusion.fused.length || !input.lanes.length) throw new Error('CROSS_CONTEXT_FUSION_INVALID');
  const replayFusion = fuseCrossCorpusUniverseSelectionsV1({
    requestId: input.requestId, lanes: input.lanes.map(lane => lane.selection), rrfK: fusion.rrfK,
  });
  if (replayFusion.fusionChecksum !== fusionChecksum) throw new Error('CROSS_CONTEXT_FUSION_REPLAY_MISMATCH');
  const queryDigest = createHash('sha256').update(input.query).digest('hex');
  const identities = new Map<string, { ordinal: number; sourceRef: string; sourceRevision: string; evidence: readonly string[] }>();
  for (const { selection, universe } of input.lanes) {
    verifySearchRuntimeUniverseSelectedCandidateSetV1(selection, universe);
    if (selection.selection.requestId !== input.requestId || selection.selection.queryDigest !== queryDigest
      || selection.selection.retrievalPolicyRevision !== input.retrievalPolicyRevision) {
      throw new Error('CROSS_CONTEXT_REQUEST_BINDING_MISMATCH');
    }
    if (selection.universeKind !== 'PACKET_CANDIDATE' && selection.universeKind !== 'EXTERNAL_DOC_CHUNK' && selection.universeKind !== 'OPENSPEC_TASKCARD') {
      throw new Error('CROSS_CONTEXT_UNSUPPORTED_SOURCE_READBACK');
    }
    for (const row of selection.selection.selectedCandidates) {
      const doc = 'chunkId' in row;
      const packet = 'packetKey' in row;
      const key = selection.universeKind + ':' + (doc ? row.chunkId : packet ? row.canonicalId : row.taskStableKey);
      if (identities.has(key)) throw new Error('CROSS_CONTEXT_DUPLICATE_IDENTITY');
      const parent = universe.ordinalMap.candidates[row.candidateOrdinal];
      if (!parent) throw new Error('CROSS_CONTEXT_PARENT_MISSING');
      identities.set(key, {
        ordinal: row.candidateOrdinal,
        sourceRef: doc && 'url' in parent ? parent.url : packet ? row.sourceRef : 'sourcePath' in row ? row.sourcePath : '',
        sourceRevision: doc || packet ? row.sourceRevision : 'sourceFileRevision' in row ? row.sourceFileRevision : '',
        evidence: row.evidenceRefs,
      });
    }
  }
  const keys: string[] = [];
  const refs: string[] = [];
  const bindings = new Map<string, string>();
  const seen = new Set<string>();
  for (const row of fusion.fused) {
    const identity = identities.get(row.universeKey);
    if (!identity || seen.has(row.universeKey) || identity.ordinal !== row.candidateOrdinal
      || row.evidenceRefs.some(ref => !identity.evidence.includes(ref)) || !identity.sourceRef) {
      throw new Error('CROSS_CONTEXT_IDENTITY_MISMATCH');
    }
    seen.add(row.universeKey);
    const previous = bindings.get(identity.sourceRef);
    if (previous && previous !== identity.sourceRevision) throw new Error('CROSS_CONTEXT_SOURCE_REVISION_CONFLICT');
    bindings.set(identity.sourceRef, identity.sourceRevision);
    keys.push(row.universeKey);
    refs.push(...row.evidenceRefs);
  }
  if (seen.size !== identities.size) throw new Error('CROSS_CONTEXT_SELECTION_INCOMPLETE');
  if (input.taskBinding && !input.lanes.some(({ selection }) =>
    selection.universeKind === 'OPENSPEC_TASKCARD' && selection.selection.selectedCandidates.some(row =>
      row.taskStableKey === input.taskBinding!.logicalTaskKey && row.taskRevision === input.taskBinding!.taskRevision
      && row.sourceFileRevision === input.taskBinding!.sourceFileSha256
      && selection.universeKind === 'OPENSPEC_TASKCARD'
      && input.taskBinding!.sourceRef === row.sourcePath + '#L' + universeTaskLine(selection, row.candidateOrdinal, input.lanes)))) {
    throw new Error('CROSS_CONTEXT_TASK_BINDING_MISMATCH');
  }
  const orderedBindings = [...bindings].sort(([a], [b]) => a.localeCompare(b))
    .map(([sourceRef, sourceRevision]) => ({ sourceRef, sourceRevision }));
  const sourceRevisionBindingsChecksum = canonicalSha256V1({
    schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings: orderedBindings,
  });
  const ordinals = keys.map((_, i) => i);
  const snapshotId = fusionChecksum;
  return buildContextManifestV2({
    schema: 'atlas.context-manifest.v1', requestId: input.requestId, snapshotId, graphRevision: null,
    query: input.query, candidateBucket: chooseCandidateBucket(keys.length), candidateCount: keys.length,
    tokenBudget: input.tokenBudget, selectedNodeKeys: keys, evidenceRefs: refs,
    producerRevision: 'atlas.cross-corpus-context-manifest.v1',
  }, {
    ordinalMapChecksum: fusionChecksum,
    selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({
      snapshotId, ordinalMapChecksum: fusionChecksum, selectedOrdinals: ordinals,
    }),
    orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals, selectedNodeKeys: keys, evidenceRefs: refs }),
    evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision: null,
      ontologyRevision: null, modelRevision: null, promptTemplateRevision: null },
    sourceRevisionBindings: orderedBindings, sourceRevisionBindingsChecksum,
    retrievalPolicyRevision: input.retrievalPolicyRevision, acePlaybookRevision: input.acePlaybookRevision,
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
  });
}

function universeTaskLine(
  selection: Extract<SearchRuntimeUniverseSelectedCandidateSetV1, { universeKind: 'OPENSPEC_TASKCARD' }>,
  ordinal: number,
  lanes: readonly { selection: SearchRuntimeUniverseSelectedCandidateSetV1; universe: OrdinalUniverseMapV1 }[],
): number | undefined {
  const lane = lanes.find(item => item.selection.selection.selectionChecksum === selection.selection.selectionChecksum);
  return lane?.universe.universeKind === 'OPENSPEC_TASKCARD'
    ? lane.universe.ordinalMap.candidates[ordinal]?.sourceLine : undefined;
}
