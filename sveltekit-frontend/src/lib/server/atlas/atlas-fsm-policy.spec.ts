import { describe, expect, it } from 'vitest';
import { estimateExecutionState, isTransitionAllowed } from './atlas-fsm-policy.js';
import { AtlasState, type RuntimeObservation } from './atlas-runtime-context.js';

const observation: RuntimeObservation = {
  lastTool: 'atlas.validate_change', lastToolSucceeded: true, retrievalConfidence: 0.9,
  evidenceCount: 2, validationStatus: 'PASS', authFailure: false, revisionMismatch: false,
  tokenPressure: 0.2, iterationNumber: 1,
};
const authority = { authority: { mutationAllowed: true, postgresCanonical: true } };

describe('Atlas FSM mutation admission', () => {
  it('requires an authorized successful validation for both transition interfaces', () => {
    expect(estimateExecutionState(AtlasState.VALIDATE, observation, authority))
      .toMatchObject({ state: AtlasState.MUTATE, allowMutation: true });
    expect(isTransitionAllowed(AtlasState.VALIDATE, AtlasState.MUTATE, observation, authority)).toBe(true);
    expect(isTransitionAllowed(AtlasState.VALIDATE, AtlasState.MUTATE, observation)).toBe(false);
  });

  it('rejects stale, unauthorized, failed and fabricated validation observations', () => {
    for (const obs of [
      { ...observation, revisionMismatch: true }, { ...observation, authFailure: true },
      { ...observation, lastToolSucceeded: false }, { ...observation, lastTool: 'atlas.build_context' },
      { ...observation, validationStatus: 'FAIL' as const },
    ]) {
      expect(estimateExecutionState(AtlasState.VALIDATE, obs, authority).allowMutation).toBe(false);
      expect(isTransitionAllowed(AtlasState.VALIDATE, AtlasState.MUTATE, obs, authority)).toBe(false);
    }
    expect(estimateExecutionState(AtlasState.VALIDATE, observation).allowMutation).toBe(false);
    expect(isTransitionAllowed(AtlasState.VALIDATE, AtlasState.MUTATE, observation,
      { authority: { mutationAllowed: false, postgresCanonical: true } })).toBe(false);
  });

  it('applies target preconditions to ordinary transitions', () => {
    expect(isTransitionAllowed(AtlasState.DISCOVER, AtlasState.RETRIEVE,
      { ...observation, revisionMismatch: true })).toBe(false);
  });

  it('completes read-only validation only after successful validation', () => {
    expect(estimateExecutionState(AtlasState.VALIDATE, observation).state).toBe(AtlasState.COMPLETE);
    const unverified = { ...observation, lastTool: 'atlas.build_context' };
    expect(estimateExecutionState(AtlasState.VALIDATE, unverified).state).toBe(AtlasState.VALIDATE);
    expect(isTransitionAllowed(AtlasState.VALIDATE, AtlasState.COMPLETE, unverified)).toBe(false);
  });
});
