import {
  ACTION_LEDGER_STATES, ACTION_OUTCOMES, temporalActionChecksum,
  verifyActionEventSequenceV1,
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
