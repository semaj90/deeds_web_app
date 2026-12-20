import {
  ACTION_LEDGER_STATES, ACTION_OUTCOMES, temporalActionChecksum,
  verifyActionEventSequenceV1, recommendationOutcomeReceiptSchema, nextActionRecommendationSchema,
} from './temporal-action-ledger.js';

// Ordered observation schema for the existing offline policy challenger.
// Outcome labels and training authorization are deliberately absent.
export const TEMPORAL_EVENT_FEATURE_NAMES_V1 = [
  ...ACTION_LEDGER_STATES.map(s => `state_${s.toLowerCase()}`),
  ...ACTION_OUTCOMES.map(s => `outcome_${s.toLowerCase()}`),
  'latency_ms', 'gpu_bytes', 'tokens', 'tool_calls',
  'workspace_revision_proven', 'source_revision_proven', 'graph_revision_proven',
  'evidence_ref_count', 'artifact_ref_count', 'result_ref_present', 'error_code_present',
] as const;

export function compileTemporalEventFeaturesV1(input: readonly unknown[], predictionCutoffSequence: number) {
  const events = verifyActionEventSequenceV1(input);
  if (!Number.isSafeInteger(predictionCutoffSequence) || predictionCutoffSequence < 1
    || events.some(e => e.ledger_sequence > predictionCutoffSequence)) {
    throw new Error('TEMPORAL_FEATURE_PREDICTION_CUTOFF_INVALID');
  }
  const observations = events.map(event => {
    const applicability = event.descriptor.applicability;
    const values = [
      ...ACTION_LEDGER_STATES.map(s => Number(event.state === s)),
      ...ACTION_OUTCOMES.map(s => event.outcome === null ? null : Number(event.outcome === s)),
      event.cost.latency_ms, event.cost.gpu_bytes, event.cost.tokens, event.cost.tool_calls,
      ...[applicability.workspace_revision, applicability.source_revision, applicability.graph_revision]
        .map(c => c.authority === 'NOT_APPLICABLE' ? null : Number(c.authority === 'PROVEN')),
      event.evidence_refs.length, event.artifact_refs.length,
      Number(event.result_ref !== null), Number(event.error_code !== null),
    ];
    return {
      eventId: event.event_id, ledgerSequence: event.ledger_sequence, eventChecksum: event.event_checksum,
      features: Object.fromEntries(TEMPORAL_EVENT_FEATURE_NAMES_V1.map((name, i) => [name, values[i]])),
      presence: values.map(v => Number(v !== null)),
    };
  });
  const body = {
    schema: 'atlas.temporal-event-features.v1' as const,
    featureNames: TEMPORAL_EVENT_FEATURE_NAMES_V1,
    featureRevision: temporalActionChecksum(TEMPORAL_EVENT_FEATURE_NAMES_V1),
    executionKey: events[0].execution_key,
    predictionCutoffSequence,
    workflowAction: events[0].workflow_action,
    observations, trainingEligible: false as const,
  };
  return { ...body, checksum: temporalActionChecksum(body) };
}

/** Compile only information available before an outcome prediction.
 * The full ledger can contain later events; they are excluded from the feature
 * snapshot and its checksum. Terminal or invalidated prefix events are refused.
 */
export function compileTemporalPredictionPrefixV1(input: readonly unknown[], predictionCutoffSequence: number) {
  if (!Number.isSafeInteger(predictionCutoffSequence) || predictionCutoffSequence < 1)
    throw new Error('TEMPORAL_FEATURE_PREDICTION_CUTOFF_INVALID');
  const events = verifyActionEventSequenceV1(input);
  const prefix = events.filter(e => e.ledger_sequence <= predictionCutoffSequence);
  if (!prefix.length || prefix.some(e => !['SCHEDULED', 'STARTED', 'PROGRESS'].includes(e.state) || e.outcome !== null))
    throw new Error('TEMPORAL_PREDICTION_PREFIX_CONTAINS_OUTCOME_OR_INVALID_STATE');
  return compileTemporalEventFeaturesV1(prefix, predictionCutoffSequence);
}

/** Assemble an offline proposal using an explicitly supplied downstream receipt.
 * Receipt structure and execution binding are checked here. Independent evidence
 * verification and permission to train remain the host admission owner's work.
 */
export function proposeTemporalPolicyEpisodeV1(input: {
  events: readonly unknown[]; predictionCutoffSequence: number; outcomeReceipt: unknown; recommendation: unknown;
  sourceFamilyId: string;
}) {
  const events = verifyActionEventSequenceV1(input.events);
  const receipt = recommendationOutcomeReceiptSchema.parse(input.outcomeReceipt);
  const recommendation = nextActionRecommendationSchema.parse(input.recommendation);
  const selected = recommendation.candidates.find(c => c.candidate_action_id === receipt.selected_action_id);
  const terminal = events.filter(e => e.ledger_sequence > input.predictionCutoffSequence && e.state === 'FINALIZED');
  const latestPrefix = events.filter(e => e.ledger_sequence <= input.predictionCutoffSequence).at(-1);
  if (!input.sourceFamilyId?.trim() || terminal.length !== 1 || recommendation.recommendation_id !== receipt.recommendation_id ||
      recommendation.workflow_id !== events[0].workflow_action.workflow_id ||
      recommendation.workflow_revision !== events[0].workflow_action.workflow_revision ||
      !selected || !recommendation.candidates.some(c => c.rank === 1) || selected.execution_key !== receipt.resulting_execution_key ||
      receipt.followed_recommendation !== (recommendation.candidates.find(c => c.rank === 1)?.candidate_action_id === receipt.selected_action_id) || !receipt.resulting_execution_key ||
      receipt.resulting_execution_key !== events[0].execution_key || !receipt.selected_action_id ||
      !receipt.evidence_refs.length || receipt.downstream_success === null || receipt.outcome === null ||
      terminal[0].outcome !== receipt.outcome || Date.parse(receipt.observed_at) < Date.parse(terminal[0].observed_at) ||
      !latestPrefix || Date.parse(recommendation.created_at) > Date.parse(latestPrefix.observed_at))
    throw new Error('TEMPORAL_EPISODE_OUTCOME_BINDING_INVALID');
  const features = compileTemporalPredictionPrefixV1(events, input.predictionCutoffSequence);
  const body = { schema: 'atlas.temporal-policy-episode-proposal.v1' as const,
    sourceFamilyId: input.sourceFamilyId, executionKey: events[0].execution_key,
    featureSnapshot: features, outcomeReceiptChecksum: temporalActionChecksum(receipt),
    terminalEventChecksum: terminal[0].event_checksum, recommendationChecksum: temporalActionChecksum(recommendation),
    downstreamSuccess: receipt.downstream_success, trainingEligible: false as const,
    canonicalAuthority: false as const };
  return { ...body, checksum: temporalActionChecksum(body) };
}

/** Export transport for the offline GRU reader. The host must independently
 * verify source-family and outcome evidence and authorize training before use.
 */
export function exportTemporalPolicyProposalsV1(proposals: readonly ReturnType<typeof proposeTemporalPolicyEpisodeV1>[]) {
  if (!proposals.length) throw new Error('TEMPORAL_EPISODES_REQUIRED');
  const seen = new Set<string>();
  const rows = proposals.map(p => {
    const { checksum, ...body } = p;
    const { checksum: featureChecksum, ...featureBody } = p.featureSnapshot;
    if (p.schema !== 'atlas.temporal-policy-episode-proposal.v1' || p.trainingEligible !== false ||
        p.canonicalAuthority !== false || !p.sourceFamilyId.trim() || typeof p.downstreamSuccess !== 'boolean' ||
        temporalActionChecksum(body) !== checksum || temporalActionChecksum(featureBody) !== featureChecksum ||
        p.featureSnapshot.featureRevision !== temporalActionChecksum(TEMPORAL_EVENT_FEATURE_NAMES_V1) ||
        seen.has(p.executionKey)) throw new Error('TEMPORAL_EPISODE_PROPOSAL_INVALID');
    seen.add(p.executionKey);
    const bucket = Number.parseInt(temporalActionChecksum(p.sourceFamilyId).slice(0, 8), 16) % 100;
    return { episode_id: p.executionKey, source_family_id: p.sourceFamilyId,
      split: bucket < 70 ? 'TRAIN' as const : 'HELD_OUT' as const,
      observations: p.featureSnapshot.observations.map(o => o.features), success_label: Number(p.downstreamSuccess) };
  }).sort((a, b) => a.episode_id.localeCompare(b.episode_id));
  const body = { schema: 'atlas.temporal-policy-export-proposal.v1', featureRevision: temporalActionChecksum(TEMPORAL_EVENT_FEATURE_NAMES_V1),
    featureNames: TEMPORAL_EVENT_FEATURE_NAMES_V1, rows, trainingEligible: false as const, canonicalAuthority: false as const };
  return { ...body, checksum: temporalActionChecksum(body) };
}
