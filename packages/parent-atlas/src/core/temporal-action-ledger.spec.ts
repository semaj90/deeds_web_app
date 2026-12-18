import { describe, expect, it } from 'vitest';
import { compileTemporalEventFeaturesV1, TEMPORAL_EVENT_FEATURE_NAMES_V1 } from './temporal-event-feature-compiler-v1.js';
import {
  buildActionExecutionKey,
  buildAgentActionEvent,
  decideExecutionReuse,
  projectActionCurrent,
  temporalActionChecksum,
  verifyActionEventSequenceV1,
  type ActionExecutionDescriptorV1,
} from './temporal-action-ledger.js';

const H = temporalActionChecksum;

function descriptor(overrides: Partial<ActionExecutionDescriptorV1> = {}): ActionExecutionDescriptorV1 {
  return {
    schema: 'atlas.action-execution-descriptor.v1',
    opcode: 'RG_SEARCH',
    query_class: 'EXACT_SYMBOL',
    target: { canonical_id: 'symbol:resolveCanonicalCandidateId', resource: null, target_class: 'symbol' },
    input_hash: H('input-v1'),
    implementation_revision: 'rg:v1',
    parameter_revision: 'params:v1',
    context_manifest_hash: null,
    applicability: {
      schema: 'atlas.temporal-applicability.v1',
      observed_at: '2026-08-21T10:00:00.000Z',
      valid_time: { from: null, to: null },
      workspace_revision: { value: 'W123', authority: 'PROVEN', evidence_refs: ['e:workspace'] },
      source_revision: { value: 'S517', authority: 'PROVEN', evidence_refs: ['e:source'] },
      graph_revision: { value: null, authority: 'NOT_APPLICABLE', evidence_refs: [] },
      relevant_dimensions: ['workspace', 'source'],
      evidence_frontier_hash: H('frontier-v1'),
    },
    ...overrides,
  };
}

function finalizedEvent(input: {
  descriptor?: ActionExecutionDescriptorV1;
  outcome: 'SUCCESS_EXACT' | 'TOOL_ERROR' | 'NO_RESULT';
  resultRef?: string | null;
  sequence?: number;
}) {
  const d = input.descriptor ?? descriptor();
  return buildAgentActionEvent({
    event_id: `evt:${input.sequence ?? 1}`,
    ledger_sequence: input.sequence ?? 1,
    workflow_action: { workflow_id: 'wf:1', workflow_revision: 1, action_id: 'A53', sequence: 1 },
    descriptor: d,
    state: 'FINALIZED',
    outcome: input.outcome,
    result_ref: input.resultRef ?? null,
    error_code: input.outcome === 'TOOL_ERROR' ? 'QDRANT_TIMEOUT' : null,
    evidence_refs: [],
    artifact_refs: [],
    cost: { latency_ms: 12, gpu_bytes: null, tokens: 0, tool_calls: 1 },
    observed_at: d.applicability.observed_at,
    producer_revision: 'test:v1',
  });
}

describe('temporal action ledger DRY policy', () => {
  it('compiles ordered 32-channel observations with missingness and an explicit prediction cutoff', () => {
    const first = finalizedEvent({ outcome: 'TOOL_ERROR', sequence: 1 });
    const second = finalizedEvent({ outcome: 'SUCCESS_EXACT', resultRef: 'cas:result:1', sequence: 4 });
    const compiled = compileTemporalEventFeaturesV1([second, first, first], 4);
    expect(TEMPORAL_EVENT_FEATURE_NAMES_V1).toHaveLength(32);
    expect(new Set(TEMPORAL_EVENT_FEATURE_NAMES_V1).size).toBe(32);
    expect(compiled.observations).toHaveLength(2);
    expect(compiled.observations[0].features.graph_revision_proven).toBeNull();
    expect(compiled.observations[0].features.outcome_tool_error).toBe(1);
    expect(compiled.trainingEligible).toBe(false);
    expect(() => compileTemporalEventFeaturesV1([second], 1)).toThrow('CUTOFF');
  });
  it('orders immutable deliveries and rejects tampering, mixed scope and sequence collisions', () => {
    const first = finalizedEvent({ outcome: 'TOOL_ERROR', sequence: 1 });
    const second = finalizedEvent({ outcome: 'SUCCESS_EXACT', resultRef: 'cas:result:1', sequence: 4 });
    expect(verifyActionEventSequenceV1([second, first, first]).map(e => e.event_id)).toEqual(['evt:1', 'evt:4']);
    expect(() => verifyActionEventSequenceV1([{ ...first, error_code: 'TAMPERED' }])).toThrow('CHECKSUM');
    const { schema: _schema, execution_key: _key, event_checksum: _checksum, ...seed } = first;
    const collision = buildAgentActionEvent({ ...seed, event_id: 'evt:other' });
    expect(() => verifyActionEventSequenceV1([first, collision])).toThrow('SEQUENCE_DUPLICATE');
    const other = buildAgentActionEvent({ ...seed, event_id: 'evt:other',
      workflow_action: { ...first.workflow_action, workflow_id: 'wf:other' } });
    expect(() => verifyActionEventSequenceV1([first, other])).toThrow('SCOPE_MISMATCH');
  });
  it('reuses an exact successful execution key when all relevant revisions are proven', () => {
    const d = descriptor();
    const event = finalizedEvent({ descriptor: d, outcome: 'SUCCESS_EXACT', resultRef: 'cas:result:1' });
    const current = projectActionCurrent([event]);
    const decision = decideExecutionReuse({
      descriptor: d,
      current,
      retry_policy: { policy_revision: 'retry:v1', allow_transient_retry: false, max_retries: 0, retryable_outcomes: [] },
      producer_revision: 'reuse:v1',
    });

    expect(decision.execution_key).toBe(buildActionExecutionKey(d));
    expect(decision.decision).toBe('HIT');
    expect(decision.hit_kind).toBe('SUCCESS');
    expect(decision.disposition).toBe('REUSE_RESULT');
    expect(decision.reason).toBe('EXACT_SUCCESS_REUSE');
    expect(decision.reused_result_ref).toBe('cas:result:1');
  });

  it('treats an exact finalized failure as a hit and selects an alternative instead of repeating it', () => {
    const d = descriptor();
    const event = finalizedEvent({ descriptor: d, outcome: 'NO_RESULT' });
    const current = projectActionCurrent([event]);
    const decision = decideExecutionReuse({
      descriptor: d,
      current,
      retry_policy: { policy_revision: 'retry:v1', allow_transient_retry: false, max_retries: 0, retryable_outcomes: [] },
      producer_revision: 'reuse:v1',
    });

    expect(decision.decision).toBe('HIT');
    expect(decision.hit_kind).toBe('FAILURE');
    expect(decision.disposition).toBe('SELECT_ALTERNATIVE');
    expect(decision.reason).toBe('EXACT_FAILURE_DO_NOT_REPEAT');
  });

  it('permits bounded retry only for explicitly transient outcomes', () => {
    const d = descriptor();
    const event = finalizedEvent({ descriptor: d, outcome: 'TOOL_ERROR' });
    const current = projectActionCurrent([event]);
    const decision = decideExecutionReuse({
      descriptor: d,
      current,
      retry_policy: {
        policy_revision: 'retry:v1',
        allow_transient_retry: true,
        max_retries: 1,
        retryable_outcomes: ['TOOL_ERROR', 'TIMEOUT'],
      },
      producer_revision: 'reuse:v1',
    });

    expect(decision.decision).toBe('RETRY');
    expect(decision.disposition).toBe('RETRY_PROPOSED');
    expect(decision.reason).toBe('TRANSIENT_RETRY_ALLOWED');
  });

  it('invalidates history when the relevant source revision changes', () => {
    const oldDescriptor = descriptor();
    const event = finalizedEvent({ descriptor: oldDescriptor, outcome: 'SUCCESS_EXACT', resultRef: 'cas:old' });
    const current = projectActionCurrent([event]);
    const newDescriptor = descriptor({
      applicability: {
        ...oldDescriptor.applicability,
        source_revision: { value: 'S518', authority: 'PROVEN', evidence_refs: ['e:source:518'] },
      },
    });
    const decision = decideExecutionReuse({
      descriptor: newDescriptor,
      current,
      retry_policy: { policy_revision: 'retry:v1', allow_transient_retry: false, max_retries: 0, retryable_outcomes: [] },
      producer_revision: 'reuse:v1',
    });

    expect(buildActionExecutionKey(newDescriptor)).not.toBe(buildActionExecutionKey(oldDescriptor));
    expect(decision.decision).toBe('INVALIDATE');
    expect(decision.reason).toBe('EXECUTION_KEY_CHANGED');
  });

  it('invalidates an otherwise exact hit while relevant revision authority is unproven', () => {
    const d = descriptor({
      applicability: {
        ...descriptor().applicability,
        source_revision: { value: null, authority: 'UNPROVEN', evidence_refs: ['revision-owner-proof:red'] },
      },
    });
    const event = finalizedEvent({ descriptor: d, outcome: 'SUCCESS_EXACT', resultRef: 'cas:unsafe' });
    const current = projectActionCurrent([event]);
    const decision = decideExecutionReuse({
      descriptor: d,
      current,
      retry_policy: { policy_revision: 'retry:v1', allow_transient_retry: false, max_retries: 0, retryable_outcomes: [] },
      producer_revision: 'reuse:v1',
    });

    expect(decision.decision).toBe('INVALIDATE');
    expect(decision.world_state_applicable).toBe(false);
    expect(decision.reason).toBe('REVISION_AUTHORITY_UNPROVEN');
    expect(decision.reused_result_ref).toBeNull();
  });

  it('changes the execution key when the evidence frontier changes, blocking repeated failed synthesis on stale evidence', () => {
    const oldDescriptor = descriptor({ opcode: 'SYNTHESIZE' });
    const newDescriptor = descriptor({
      opcode: 'SYNTHESIZE',
      applicability: {
        ...oldDescriptor.applicability,
        evidence_frontier_hash: H('frontier-v2'),
      },
    });
    expect(buildActionExecutionKey(newDescriptor)).not.toBe(buildActionExecutionKey(oldDescriptor));
  });
});
