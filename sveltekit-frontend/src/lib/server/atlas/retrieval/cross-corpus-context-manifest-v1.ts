import {
  candidateOrdinalMapChecksum, type OrdinalUniverseMapV1,
} from '../features/canonical-candidate-v1.js';
import { createHash } from 'node:crypto';
import { candidateFeatureSnapshotOrdinalMapBindingErrorV1, buildExternalDocLexicalFeatureSnapshotV1, verifyExternalDocDenseFeatureSnapshotV1, type ExternalDocDenseFeatureSnapshotV1, type ExternalDocCandidateFeatureSnapshotV1, type CandidateFeatureSnapshotV1 } from '../features/candidate-feature-snapshot-v1.js';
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
  lanes: readonly { selection: SearchRuntimeUniverseSelectedCandidateSetV1; universe: OrdinalUniverseMapV1;
    logicalLane?: 'LEXICAL' | 'SEMANTIC' }[];
  fusion: CrossCorpusFusionResultV1;
  /** Optional independently materialized code features, bound to their parent ordinal maps. */
  codeFeatureSnapshots?: readonly CandidateFeatureSnapshotV1[];
  externalDocFeatureSnapshots?: readonly (ExternalDocCandidateFeatureSnapshotV1 | ExternalDocDenseFeatureSnapshotV1)[];
  /** Query-provider readback for dense document lanes, scoped to this request. */
  externalDocQueryBindings?: readonly { ordinalMapChecksum: string; requestId: string; queryDigest: string;
    queryVectorChecksum: string; queryRecipeRevision: string; representationRevision: string }[];
  retrievalPolicyRevision: string;
  acePlaybookRevision: string;
  /** Optional tokenizer-selected subset, in the original fusion order. */
  selectedUniverseKeys?: readonly string[];
  taskBinding?: NonNullable<ContextManifestV2IdentityInput['taskBinding']>;
}) {
  const { fusion } = input;
  const { fusionChecksum, ...fusionBody } = fusion;
  if (fusion.requestId !== input.requestId || candidateOrdinalMapChecksum(fusionBody) !== fusionChecksum
    || !fusion.fused.length || !input.lanes.length) throw new Error('CROSS_CONTEXT_FUSION_INVALID');
  const replayFusion = fuseCrossCorpusUniverseSelectionsV1({
    requestId: input.requestId, lanes: input.lanes.map(lane => lane.selection),
    logicalLanes: input.lanes.map(lane => lane.logicalLane), rrfK: fusion.rrfK,
  });
  if (replayFusion.fusionChecksum !== fusionChecksum) throw new Error('CROSS_CONTEXT_FUSION_REPLAY_MISMATCH');
  const featureBindings = (input.codeFeatureSnapshots ?? []).map(snapshot => {
    const maps = input.lanes.filter(lane => lane.universe.universeKind === 'PACKET_CANDIDATE'
      && lane.universe.ordinalMap.ordinalMapChecksum === snapshot.ordinalMapChecksum);
    if (!maps.length) throw new Error('CROSS_CONTEXT_FEATURE_PARENT_MISSING');
    const error = candidateFeatureSnapshotOrdinalMapBindingErrorV1({ snapshot, ordinalMap: maps[0]!.universe.ordinalMap });
    if (error) throw new Error('CROSS_CONTEXT_FEATURE_BINDING:' + error);
    // The diagnostic BM25 producer binds each measured score to this query.
    if (snapshot.featureRevision === 'mixed-code-bm25-diagnostic-v1') {
      const digest = createHash('sha256').update(input.query).digest('hex');
      for (const row of snapshot.rows) {
        if (row.lexicalRelevance === null) continue;
        const ref = 'rank-projection:' + canonicalSha256V1({
          canonicalId: row.canonicalId, sourceRevision: row.sourceRevision, queryDigest: digest,
          lexical: row.lexicalRelevance, recipe: 'bm25_csr_norm',
        });
        if (!row.evidenceRefs.includes(ref)) throw new Error('CROSS_CONTEXT_CODE_FEATURE_QUERY_MISMATCH');
      }
    }
    return { ordinalMapChecksum: snapshot.ordinalMapChecksum, snapshotChecksum: snapshot.snapshotChecksum,
      featureRevision: snapshot.featureRevision };
  });
  for (const snapshot of input.externalDocFeatureSnapshots ?? []) {
    const lane = input.lanes.find(l => l.universe.universeKind === 'EXTERNAL_DOC_CHUNK'
      && l.universe.ordinalMap.ordinalMapChecksum === snapshot.ordinalMapChecksum
      && (snapshot.schema === 'atlas.external-doc-dense-feature-snapshot.v1'
        ? l.logicalLane === 'SEMANTIC' : l.universe.ordinalMap.schema === 'atlas.external-doc-lexical-ordinal-map.v1'));
    if (!lane || lane.universe.universeKind !== 'EXTERNAL_DOC_CHUNK')
      throw new Error('CROSS_CONTEXT_FEATURE_PARENT_MISSING');
    const map = lane.universe.ordinalMap;
    if (snapshot.schema === 'atlas.external-doc-dense-feature-snapshot.v1') {
      const bindings = (input.externalDocQueryBindings ?? []).filter(binding => binding.ordinalMapChecksum === snapshot.ordinalMapChecksum);
      const binding = bindings[0];
      if (map.schema !== 'atlas.external-doc-candidate-ordinal-map.v1' || lane.logicalLane !== 'SEMANTIC'
        || bindings.length !== 1 || !binding || binding.requestId !== input.requestId || binding.queryDigest !== queryDigestFor(input.query)
        || binding.queryVectorChecksum !== snapshot.queryVectorChecksum || binding.queryRecipeRevision !== snapshot.queryRecipeRevision
        || binding.representationRevision !== snapshot.representationRevision
        || !verifyExternalDocDenseFeatureSnapshotV1({ ordinalMap: map, featureSnapshot: { universeKind: 'EXTERNAL_DOC_CHUNK', snapshot },
          expectedRepresentationRevision: snapshot.representationRevision, expectedProducerRevision: snapshot.producerRevision })
        || lane.selection.universeKind !== 'EXTERNAL_DOC_CHUNK'
        || lane.selection.selection.selectedCandidates.some(row => snapshot.rows[row.candidateOrdinal]?.cosine !== row.score)) {
        throw new Error('CROSS_CONTEXT_DOC_FEATURE_BINDING_MISMATCH');
      }
      featureBindings.push({ ordinalMapChecksum: snapshot.ordinalMapChecksum, snapshotChecksum: snapshot.snapshotChecksum,
        featureRevision: snapshot.featureRevision });
      continue;
    }
    if (map.schema !== 'atlas.external-doc-lexical-ordinal-map.v1'
      || map.queryChecksum !== 'sha256:' + canonicalSha256V1({ schema: 'atlas.external-doc-fts-query.v1', query: input.query.trim().slice(0, 300) }))
      throw new Error('CROSS_CONTEXT_DOC_FEATURE_QUERY_MISMATCH');
    const rebuilt = buildExternalDocLexicalFeatureSnapshotV1({ ordinalMap: map, producerRevision: snapshot.producerRevision });
    if (!rebuilt || canonicalSha256V1(rebuilt.snapshot) !== canonicalSha256V1(snapshot))
      throw new Error('CROSS_CONTEXT_DOC_FEATURE_BINDING_MISMATCH');
    featureBindings.push({ ordinalMapChecksum: snapshot.ordinalMapChecksum, snapshotChecksum: snapshot.snapshotChecksum,
      featureRevision: snapshot.featureRevision });
  }
  if (new Set(featureBindings.map(binding => `${binding.ordinalMapChecksum}:${binding.featureRevision}`)).size !== featureBindings.length)
    throw new Error('CROSS_CONTEXT_FEATURE_PARENT_DUPLICATE');
  const featureRevision = featureBindings.length ? 'sha256:' + canonicalSha256V1({
    schema: 'atlas.cross-corpus-feature-bindings.v1',
    bindings: featureBindings.sort((a, b) => a.ordinalMapChecksum.localeCompare(b.ordinalMapChecksum)),
  }) : null;
  const queryDigest = createHash('sha256').update(input.query).digest('hex');
  const identities = new Map<string, { ordinal: number; parentChecksum: string; sourceRef: string; sourceRevision: string;
    evidence: readonly string[]; logicalLanes: Set<string> }>();
  for (const { selection, universe, logicalLane } of input.lanes) {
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
      const parent = universe.ordinalMap.candidates[row.candidateOrdinal];
      if (!parent) throw new Error('CROSS_CONTEXT_PARENT_MISSING');
      const identity = {
        ordinal: row.candidateOrdinal,
        // Document maps may bind the same verified source coordinates to
        // different lexical and dense query recipes.
        parentChecksum: doc && 'chunkId' in parent ? canonicalSha256V1({ chunkId: parent.chunkId,
          pageId: parent.pageId, sourceRevision: parent.sourceRevision, chunkEvidenceRevision: parent.chunkEvidenceRevision,
          chunkChecksum: parent.chunkChecksum, startByte: parent.startByte, endByte: parent.endByte, url: parent.url })
          : selection.selection.parentOrdinalMapChecksum,
        logicalLanes: new Set(logicalLane ? [logicalLane] : []),
        sourceRef: doc && 'url' in parent ? parent.url : packet ? row.sourceRef : 'sourcePath' in row ? row.sourcePath : '',
        sourceRevision: doc || packet ? row.sourceRevision : 'sourceFileRevision' in row ? row.sourceFileRevision : '',
        evidence: row.evidenceRefs,
      };
      const previous = identities.get(key);
      if (previous) {
        if (!logicalLane || !previous.logicalLanes.size || previous.logicalLanes.has(logicalLane)
          || (!doc && previous.ordinal !== identity.ordinal) || previous.parentChecksum !== identity.parentChecksum
          || previous.sourceRef !== identity.sourceRef || previous.sourceRevision !== identity.sourceRevision) {
          throw new Error('CROSS_CONTEXT_DUPLICATE_IDENTITY');
        }
        previous.logicalLanes.add(logicalLane);
        identities.set(key, { ...previous, evidence: [...new Set([...previous.evidence, ...identity.evidence])] });
      } else identities.set(key, identity);
    }
  }
  // Code and task ordinals are workspace-scoped even when no task binding
  // is requested. External documentation has its own source authority.
  const workspaces = new Set(input.lanes.flatMap(({ universe }) =>
    universe.universeKind === 'EXTERNAL_DOC_CHUNK' ? [] : [universe.ordinalMap.workspaceRevision]));
  if (workspaces.size > 1) throw new Error('CROSS_CONTEXT_WORKSPACE_REVISION_MISMATCH');
  const workspaceRevision = [...workspaces][0];
  if (workspaceRevision !== undefined && !/^sha256:[a-f0-9]{64}$/.test(workspaceRevision)) {
    throw new Error('CROSS_CONTEXT_WORKSPACE_REVISION_UNQUALIFIED');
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
  const requested = input.selectedUniverseKeys;
  if (requested && (!requested.length || new Set(requested).size !== requested.length
    || requested.some(key => !seen.has(key)))) throw new Error('CROSS_CONTEXT_SUBSET_INVALID');
  const selected = requested ? new Set(requested) : seen;
  const selectedRows = fusion.fused.map((row, ordinal) => ({ row, ordinal })).filter(({ row }) => selected.has(row.universeKey));
  if (requested && requested.some((key, i) => key !== selectedRows[i]?.row.universeKey))
    throw new Error('CROSS_CONTEXT_SUBSET_ORDER_INVALID');
  if (requested) {
    keys.length = 0;
    refs.length = 0;
    bindings.clear();
    for (const { row } of selectedRows) {
      const identity = identities.get(row.universeKey)!;
      keys.push(row.universeKey);
      refs.push(...row.evidenceRefs);
      bindings.set(identity.sourceRef, identity.sourceRevision);
    }
  }
  if (input.taskBinding && !input.lanes.some(({ selection }) =>
    selection.universeKind === 'OPENSPEC_TASKCARD' && selection.selection.selectedCandidates.some(row =>
      row.taskStableKey === input.taskBinding!.logicalTaskKey && row.taskRevision === input.taskBinding!.taskRevision
      && row.sourceFileRevision === input.taskBinding!.sourceFileSha256
      && selection.universeKind === 'OPENSPEC_TASKCARD'
      && input.taskBinding!.sourceRef === row.sourcePath + '#L' + universeTaskLine(selection, row.candidateOrdinal, input.lanes)))) {
    throw new Error('CROSS_CONTEXT_TASK_BINDING_MISMATCH');
  }
  if (input.taskBinding && !selectedRows.some(({ row }) => row.universeKind === 'OPENSPEC_TASKCARD'
    && row.canonicalId === input.taskBinding!.logicalTaskKey)) throw new Error('CROSS_CONTEXT_TASK_BINDING_NOT_SELECTED');
  // Bind task prompts to the workspace of the verified parent maps. External
  // documents have their own source revisions and no workspace identity.
  if (input.taskBinding) {
    if (workspaces.size !== 1) throw new Error('CROSS_CONTEXT_WORKSPACE_REVISION_MISMATCH');
  }
  const orderedBindings = [...bindings].sort(([a], [b]) => a.localeCompare(b))
    .map(([sourceRef, sourceRevision]) => ({ sourceRef, sourceRevision }));
  const sourceRevisionBindingsChecksum = canonicalSha256V1({
    schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings: orderedBindings,
  });
  const ordinals = selectedRows.map(({ ordinal }) => ordinal);
  const snapshotId = fusionChecksum;
  return buildContextManifestV2({
    schema: 'atlas.context-manifest.v1', requestId: input.requestId, snapshotId, graphRevision: null,
    query: input.query, candidateBucket: chooseCandidateBucket(keys.length), candidateCount: keys.length,
    tokenBudget: input.tokenBudget, selectedNodeKeys: keys, evidenceRefs: [...new Set(refs)],
    producerRevision: 'atlas.cross-corpus-context-manifest.v1',
  }, {
    ordinalMapChecksum: fusionChecksum,
    selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({
      snapshotId, ordinalMapChecksum: fusionChecksum, selectedOrdinals: ordinals,
    }),
    orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals, selectedNodeKeys: keys, evidenceRefs: [...new Set(refs)] }),
    evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision,
      ontologyRevision: null, modelRevision: null, promptTemplateRevision: null },
    sourceRevisionBindings: orderedBindings, sourceRevisionBindingsChecksum,
    retrievalPolicyRevision: input.retrievalPolicyRevision, acePlaybookRevision: input.acePlaybookRevision,
    ...(workspaceRevision ? { workspaceRevision } : {}),
    ...(input.taskBinding ? { taskBinding: input.taskBinding } : {}),
  });
}

function queryDigestFor(query: string): string {
  return createHash('sha256').update(query).digest('hex');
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
