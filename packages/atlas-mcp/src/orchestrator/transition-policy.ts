import {
  type AtlasEvidence,
  type FailureWorkflowState,
  type ForwardWorkflowState,
  type WorkflowState,
} from '../schemas/evidence.js';

export const FORWARD_TRANSITION_ORDER: readonly ForwardWorkflowState[] = [
  'REPORTED',
  'PARSE_FAILURE_REPRODUCED',
  'SOURCE_CONTEXT_VERIFIED',
  'ROOT_CAUSE_IDENTIFIED',
  'PATCH_PROPOSED',
  'PATCH_APPLIED',
  'SYNTAX_CHECK_PASS',
  'SMOKE_RUNTIME_PASS',
  'DOWNSTREAM_VALIDATION_PASS',
] as const;

export interface TransitionCheckResult {
  allowed: boolean;
  reason: string;
  failureState?: FailureWorkflowState;
}

export function validateForwardTransition(
  currentState: WorkflowState,
  targetState: ForwardWorkflowState,
  evidence: AtlasEvidence,
  context?: { expectedTargetHash?: string }
): TransitionCheckResult {
  const currentIndex = FORWARD_TRANSITION_ORDER.indexOf(currentState as ForwardWorkflowState);
  const targetIndex = FORWARD_TRANSITION_ORDER.indexOf(targetState);

  if (currentIndex === -1) {
    return {
      allowed: false,
      reason: `Cannot transition forward from failure state ${currentState} to ${targetState} without resetting or resolving the failure.`,
      failureState: 'EVIDENCE_CONTRADICTION',
    };
  }

  if (targetIndex !== currentIndex + 1) {
    return {
      allowed: false,
      reason: `Illegal state jump from ${currentState} to ${targetState}. Next valid state is ${FORWARD_TRANSITION_ORDER[currentIndex + 1] ?? 'NONE'}.`,
      failureState: 'EVIDENCE_CONTRADICTION',
    };
  }

  switch (targetState) {
    case 'PARSE_FAILURE_REPRODUCED': {
      if (!evidence.command || !evidence.command.includes('--check')) {
        return {
          allowed: false,
          reason: 'PARSE_FAILURE_REPRODUCED requires a syntax check command (e.g. node --check).',
          failureState: 'PARSE_FAILURE_NOT_REPRODUCED',
        };
      }
      if (evidence.exit_code === null || evidence.exit_code === 0) {
        return {
          allowed: false,
          reason: 'PARSE_FAILURE_REPRODUCED requires a non-zero exit code.',
          failureState: 'PARSE_FAILURE_NOT_REPRODUCED',
        };
      }
      if (!evidence.stderr_excerpt || evidence.stderr_excerpt.trim().length === 0) {
        return {
          allowed: false,
          reason: 'PARSE_FAILURE_REPRODUCED requires non-empty parser stderr.',
          failureState: 'PARSE_FAILURE_NOT_REPRODUCED',
        };
      }
      if (!evidence.content_hash) {
        return {
          allowed: false,
          reason: 'PARSE_FAILURE_REPRODUCED requires target content_hash.',
          failureState: 'PARSE_FAILURE_NOT_REPRODUCED',
        };
      }
      return { allowed: true, reason: 'Syntax failure reproduced with command, stderr, and hash.' };
    }

    case 'SOURCE_CONTEXT_VERIFIED': {
      if (!evidence.verified || !evidence.target_path || !evidence.content_hash || !evidence.line_interval) {
        return {
          allowed: false,
          reason: 'SOURCE_CONTEXT_VERIFIED requires verified=true, target_path, content_hash, and line_interval.',
          failureState: 'READ_RESULT_INVALID',
        };
      }
      if (context?.expectedTargetHash && evidence.content_hash !== context.expectedTargetHash) {
        return {
          allowed: false,
          reason: 'Target content hash mismatch against reproduced parse failure hash.',
          failureState: 'EVIDENCE_CONTRADICTION',
        };
      }
      if (evidence.metadata.has_compaction_markers === true) {
        return {
          allowed: false,
          reason: 'Read result contains compaction or session summary markers.',
          failureState: 'READ_RESULT_INVALID',
        };
      }
      if (evidence.metadata.is_source_code !== true) {
        return {
          allowed: false,
          reason: 'Read result is not classified as source code.',
          failureState: 'READ_RESULT_INVALID',
        };
      }
      return { allowed: true, reason: 'Source window verified with matching hash and clean source.' };
    }

    case 'ROOT_CAUSE_IDENTIFIED': {
      const confidence = typeof evidence.metadata.confidence === 'number' ? evidence.metadata.confidence : 0;
      const ranges = Array.isArray(evidence.metadata.source_ranges) ? evidence.metadata.source_ranges : [];
      const rootCause = typeof evidence.metadata.root_cause === 'string' ? evidence.metadata.root_cause.trim() : '';
      if (!rootCause || ranges.length === 0 || confidence < 0.95) {
        return {
          allowed: false,
          reason: 'ROOT_CAUSE_IDENTIFIED requires root_cause, non-empty source_ranges, and confidence >= 0.95.',
          failureState: 'ROOT_CAUSE_UNPROVEN',
        };
      }
      return { allowed: true, reason: 'Root cause proven with source ranges and high confidence.' };
    }

    case 'PATCH_PROPOSED': {
      const diff = typeof evidence.metadata.unified_diff === 'string' ? evidence.metadata.unified_diff.trim() : '';
      const commands = Array.isArray(evidence.metadata.validation_commands)
        ? evidence.metadata.validation_commands
        : [];
      if (!diff || commands.length === 0) {
        return {
          allowed: false,
          reason: 'PATCH_PROPOSED requires unified_diff and predicted validation_commands.',
          failureState: 'PATCH_REJECTED',
        };
      }
      return { allowed: true, reason: 'Patch proposed with unified diff and validation plan.' };
    }

    case 'PATCH_APPLIED': {
      const beforeHash = typeof evidence.metadata.before_hash === 'string' ? evidence.metadata.before_hash : '';
      const afterHash = typeof evidence.metadata.after_hash === 'string' ? evidence.metadata.after_hash : '';
      const exactDiff = typeof evidence.metadata.exact_diff === 'string' ? evidence.metadata.exact_diff : '';
      if (!evidence.verified || !beforeHash || !afterHash || beforeHash === afterHash || !exactDiff) {
        return {
          allowed: false,
          reason: 'PATCH_APPLIED requires verified=true, distinct before_hash/after_hash, and exact_diff.',
          failureState: 'PATCH_APPLY_FAILED',
        };
      }
      return { allowed: true, reason: 'Patch applied atomically with verified before/after hashes.' };
    }

    case 'SYNTAX_CHECK_PASS': {
      if (!evidence.verified || evidence.exit_code !== 0 || !evidence.content_hash) {
        return {
          allowed: false,
          reason: 'SYNTAX_CHECK_PASS requires exit_code=0 and content_hash of patched target.',
          failureState: 'SYNTAX_CHECK_FAILED',
        };
      }
      if (context?.expectedTargetHash && evidence.content_hash !== context.expectedTargetHash) {
        return {
          allowed: false,
          reason: 'Syntax check ran against a stale content hash.',
          failureState: 'EVIDENCE_CONTRADICTION',
        };
      }
      return { allowed: true, reason: 'Syntax check passed against current patched content hash.' };
    }

    case 'SMOKE_RUNTIME_PASS': {
      if (!evidence.verified || evidence.exit_code !== 0 || evidence.stdout_excerpt === null) {
        return {
          allowed: false,
          reason: 'SMOKE_RUNTIME_PASS requires exit_code=0 and captured stdout_excerpt.',
          failureState: 'SMOKE_RUNTIME_FAILED',
        };
      }
      return { allowed: true, reason: 'Smoke runtime check passed with captured output.' };
    }

    case 'DOWNSTREAM_VALIDATION_PASS': {
      const laneResults = Array.isArray(evidence.metadata.lane_results) ? evidence.metadata.lane_results : [];
      if (!evidence.verified || evidence.exit_code !== 0 || laneResults.length === 0) {
        return {
          allowed: false,
          reason: 'DOWNSTREAM_VALIDATION_PASS requires exit_code=0 and per-lane validation results.',
          failureState: 'DOWNSTREAM_PIPELINE_NOT_RUN',
        };
      }
      return { allowed: true, reason: 'Downstream validation passed.' };
    }

    default:
      return { allowed: false, reason: `Unsupported target state: ${targetState}` };
  }
}
