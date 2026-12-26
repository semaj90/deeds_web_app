import { VERIFIED_TOOL_REGISTRY_V1, type VerifiedToolNameV1 } from '../../atlas/evals/ornith-tool-call-guard-v1.js';
import { BoundedRlmExecutionPlanV1Schema } from './agentic-workflow-roles-v1.js';

/** What the model asked for at one depth: read more evidence through one tool, or stop. */
export type RlmStepV1 = { kind: 'TOOL'; tool: string; args: unknown } | { kind: 'STOP'; output: unknown };

export type BoundedRlmProvidersV1 = {
  /** Must prove the credential cannot write (for example, a refused write probe). A truthy claim is not enough. */
  verifyReadOnlyCredential: (signal: AbortSignal) => Promise<boolean>;
  next: (input: { depth: number; observations: readonly unknown[] }, signal: AbortSignal) => Promise<RlmStepV1>;
  tools: Partial<Record<VerifiedToolNameV1, (args: unknown, signal: AbortSignal) => Promise<unknown>>>;
  now?: () => number;
};

export type BoundedRlmStopReasonV1 =
  | 'PLAN_INVALID' | 'READ_ONLY_CREDENTIAL_NOT_PROVEN' | 'DEPTH_EXCEEDED' | 'TOOL_CALLS_EXCEEDED' | 'WALL_TIME_EXCEEDED'
  | 'WORKING_SET_EXCEEDED' | 'TOOL_NOT_ALLOWED' | 'TOOL_ARGUMENTS_INVALID' | 'PROVIDER_FAILED';

export type BoundedRlmResultV1 = {
  schema: 'atlas.bounded-rlm-execution-result.v1';
  status: 'PROPOSAL_ONLY' | 'BLOCKED';
  reason: BoundedRlmStopReasonV1 | null;
  output: unknown;
  usage: { depth: number; toolCalls: number; wallMs: number; workingSetBytes: number };
  canonicalAuthority: false;
  writesPerformed: false;
};

class BoundExceeded extends Error {
  constructor(readonly reason: BoundedRlmStopReasonV1) { super(reason); }
}

/**
 * Runs an accepted BoundedRlmExecutionPlanV1. Depth is the number of tool results fed back to the model.
 * The working set counted here is the serialized observations and output held by the loop. It is not
 * process RSS: a tool that allocates internally needs its own process limit.
 */
export async function executeBoundedRlmPlanV1(rawPlan: unknown, providers: BoundedRlmProvidersV1): Promise<BoundedRlmResultV1> {
  const now = providers.now ?? (() => performance.now());
  const startedAt = now();
  const usage = { depth: 0, toolCalls: 0, wallMs: 0, workingSetBytes: 0 };
  const result = (status: BoundedRlmResultV1['status'], reason: BoundedRlmStopReasonV1 | null, output: unknown = null): BoundedRlmResultV1 => ({
    schema: 'atlas.bounded-rlm-execution-result.v1', status, reason, output,
    usage: { ...usage, wallMs: Math.max(0, now() - startedAt) }, canonicalAuthority: false, writesPerformed: false,
  });
  const parsed = BoundedRlmExecutionPlanV1Schema.safeParse(rawPlan);
  if (!parsed.success) return result('BLOCKED', 'PLAN_INVALID');
  const plan = parsed.data;

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new BoundExceeded('WALL_TIME_EXCEEDED')); controller.abort(); }, plan.maxWallMs);
  });
  // Racing the deadline means a provider that ignores the signal still cannot extend the run.
  const bounded = async <T>(work: () => Promise<T>): Promise<T> => {
    if (now() - startedAt >= plan.maxWallMs) throw new BoundExceeded('WALL_TIME_EXCEEDED');
    return Promise.race([work(), deadline]);
  };
  const hold = (value: unknown) => {
    usage.workingSetBytes += Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
    if (usage.workingSetBytes > plan.maxWorkingSetBytes) throw new BoundExceeded('WORKING_SET_EXCEEDED');
  };

  try {
    if (await bounded(() => providers.verifyReadOnlyCredential(controller.signal)) !== true) {
      return result('BLOCKED', 'READ_ONLY_CREDENTIAL_NOT_PROVEN');
    }
    const observations: unknown[] = [];
    for (;;) {
      const step = await bounded(() => providers.next({ depth: usage.depth, observations }, controller.signal));
      if (step.kind === 'STOP') {
        hold(step.output);
        return result('PROPOSAL_ONLY', null, step.output);
      }
      if (usage.depth >= plan.maxDepth) throw new BoundExceeded('DEPTH_EXCEEDED');
      if (usage.toolCalls >= plan.maxToolCalls) throw new BoundExceeded('TOOL_CALLS_EXCEEDED');
      const name = step.tool as VerifiedToolNameV1;
      const tool = plan.allowedTools.includes(name) && Object.hasOwn(providers.tools, name) ? providers.tools[name] : undefined;
      if (!tool) throw new BoundExceeded('TOOL_NOT_ALLOWED');
      const args = VERIFIED_TOOL_REGISTRY_V1[name].safeParse(step.args);
      if (!args.success) throw new BoundExceeded('TOOL_ARGUMENTS_INVALID');
      usage.toolCalls += 1;
      const observation = await bounded(() => tool(args.data, controller.signal));
      hold(observation);
      observations.push(observation);
      usage.depth += 1;
    }
  } catch (error) {
    return result('BLOCKED', error instanceof BoundExceeded ? error.reason : 'PROVIDER_FAILED');
  } finally {
    clearTimeout(timer);
    controller.abort();
    deadline.catch(() => undefined);
  }
}
