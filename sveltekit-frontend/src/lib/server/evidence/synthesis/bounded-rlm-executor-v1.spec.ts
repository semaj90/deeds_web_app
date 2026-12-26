// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { executeBoundedRlmPlanV1, type BoundedRlmProvidersV1, type RlmStepV1 } from './bounded-rlm-executor-v1.js';

const plan = (overrides = {}) => ({
  schema: 'atlas.bounded-rlm-execution-plan.v1', status: 'PLAN_ONLY', maxDepth: 2, maxWallMs: 1_000, maxWorkingSetBytes: 4_096,
  maxToolCalls: 3, allowedTools: ['read_evidence'], credentialScope: 'READ_ONLY_REQUIRED', writesAllowed: false,
  executionStarted: false, resourceMeasurement: 'NOT_MEASURED', canonicalAuthority: false, ...overrides,
});
const read: RlmStepV1 = { kind: 'TOOL', tool: 'read_evidence', args: { evidenceRef: 'evidence:1' } };
const providers = (overrides: Partial<BoundedRlmProvidersV1> = {}): BoundedRlmProvidersV1 => ({
  verifyReadOnlyCredential: async () => true,
  next: async ({ depth }) => depth < 1 ? read : { kind: 'STOP', output: { note: 'done' } },
  tools: { read_evidence: async () => ({ text: 'x' }) },
  ...overrides,
});

describe('executeBoundedRlmPlanV1', () => {
  it('returns a proposal with measured usage inside every bound', async () => {
    const result = await executeBoundedRlmPlanV1(plan(), providers());
    expect(result).toMatchObject({ status: 'PROPOSAL_ONLY', output: { note: 'done' }, usage: { depth: 1, toolCalls: 1 }, writesPerformed: false });
    expect(result.usage.workingSetBytes).toBeGreaterThan(0);
  });

  it.each([
    ['PLAN_INVALID', { maxDepth: 4 }, {}],
    ['DEPTH_EXCEEDED', { maxDepth: 1 }, { next: async () => read }],
    ['TOOL_CALLS_EXCEEDED', { maxDepth: 3, maxToolCalls: 1 }, { next: async () => read }],
    ['WORKING_SET_EXCEEDED', { maxWorkingSetBytes: 8 }, {}],
    ['TOOL_NOT_ALLOWED', {}, { next: async () => ({ kind: 'TOOL', tool: 'query_symbol_facts', args: {} }) }],
    ['TOOL_NOT_ALLOWED', {}, { next: async () => ({ kind: 'TOOL', tool: 'toString', args: {} }) }],
    ['TOOL_ARGUMENTS_INVALID', {}, { next: async () => ({ ...read, args: { evidenceRef: 'a', path: '/etc' } }) }],
    ['PROVIDER_FAILED', {}, { tools: { read_evidence: async () => { throw new Error('boom'); } } }],
  ])('blocks with %s', async (reason, planOverride, providerOverride) => {
    expect(await executeBoundedRlmPlanV1(plan(planOverride), providers(providerOverride as Partial<BoundedRlmProvidersV1>)))
      .toMatchObject({ status: 'BLOCKED', reason, output: null });
  });

  it('never calls the model when the credential is not proven read-only', async () => {
    const next = vi.fn(async () => read);
    const result = await executeBoundedRlmPlanV1(plan(), providers({ verifyReadOnlyCredential: async () => false, next }));
    expect(result.reason).toBe('READ_ONLY_CREDENTIAL_NOT_PROVEN');
    expect(next).not.toHaveBeenCalled();
  });

  it('stops at the wall-time limit even when a tool ignores the abort signal', async () => {
    let seen: AbortSignal | undefined;
    const result = await executeBoundedRlmPlanV1(plan({ maxWallMs: 30 }), providers({
      tools: { read_evidence: (_args, signal) => { seen = signal; return new Promise(() => undefined); } },
    }));
    expect(result.reason).toBe('WALL_TIME_EXCEEDED');
    expect(seen?.aborted).toBe(true);
  });
});
