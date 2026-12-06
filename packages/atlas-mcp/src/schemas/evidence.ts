import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';

export const ForwardWorkflowStateSchema = z.enum([
  'REPORTED',
  'PARSE_FAILURE_REPRODUCED',
  'SOURCE_CONTEXT_VERIFIED',
  'ROOT_CAUSE_IDENTIFIED',
  'PATCH_PROPOSED',
  'PATCH_APPLIED',
  'SYNTAX_CHECK_PASS',
  'SMOKE_RUNTIME_PASS',
  'DOWNSTREAM_VALIDATION_PASS',
]);

export type ForwardWorkflowState = z.infer<typeof ForwardWorkflowStateSchema>;

export const FailureWorkflowStateSchema = z.enum([
  'PARSE_FAILURE_NOT_REPRODUCED',
  'READ_RESULT_INVALID',
  'SEARCH_SCOPE_INVALID',
  'ROOT_CAUSE_UNPROVEN',
  'PATCH_REJECTED',
  'PATCH_APPLY_FAILED',
  'SYNTAX_CHECK_FAILED',
  'SMOKE_RUNTIME_FAILED',
  'DOWNSTREAM_PIPELINE_NOT_RUN',
  'EVIDENCE_CONTRADICTION',
  'SERVICE_UNAVAILABLE',
]);

export type FailureWorkflowState = z.infer<typeof FailureWorkflowStateSchema>;

export const WorkflowStateSchema = z.union([
  ForwardWorkflowStateSchema,
  FailureWorkflowStateSchema,
]);

export type WorkflowState = z.infer<typeof WorkflowStateSchema>;

export const LineIntervalSchema = z.object({
  start: z.number().int().min(1),
  end: z.number().int().min(1),
});

export type LineInterval = z.infer<typeof LineIntervalSchema>;

export const AtlasEvidenceSchema = z.object({
  evidence_id: z.string().uuid(),
  run_id: z.string().min(1),
  tool_name: z.string().min(1),
  timestamp: z.string().datetime(),
  target_path: z.string().nullable(),
  content_hash: z.string().nullable(),
  command: z.string().nullable(),
  exit_code: z.number().int().nullable(),
  stdout_excerpt: z.string().nullable(),
  stderr_excerpt: z.string().nullable(),
  line_interval: LineIntervalSchema.nullable(),
  verified: z.boolean(),
  failure_state: FailureWorkflowStateSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type AtlasEvidence = z.infer<typeof AtlasEvidenceSchema>;

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

export function createEvidence(params: {
  runId: string;
  toolName: string;
  targetPath?: string | null;
  contentHash?: string | null;
  command?: string | null;
  exitCode?: number | null;
  stdoutExcerpt?: string | null;
  stderrExcerpt?: string | null;
  lineInterval?: LineInterval | null;
  verified: boolean;
  failureState?: FailureWorkflowState | null;
  metadata?: Record<string, unknown>;
}): AtlasEvidence {
  return {
    evidence_id: randomUUID(),
    run_id: params.runId,
    tool_name: params.toolName,
    timestamp: new Date().toISOString(),
    target_path: params.targetPath ?? null,
    content_hash: params.contentHash ?? null,
    command: params.command ?? null,
    exit_code: params.exitCode ?? null,
    stdout_excerpt: params.stdoutExcerpt ?? null,
    stderr_excerpt: params.stderrExcerpt ?? null,
    line_interval: params.lineInterval ?? null,
    verified: params.verified,
    failure_state: params.failureState ?? null,
    metadata: params.metadata ?? {},
  };
}
