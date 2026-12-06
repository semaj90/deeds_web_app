import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEvidence, sha256Hex } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine } from '../orchestrator/repair-state-machine.js';

export interface DiagnoseInput {
  runId: string;
  targetPath: string;
  rootCause: string;
  sourceRanges: Array<{ start: number; end: number }>;
  confidence: number;
}

export interface DiagnoseResult {
  accepted: boolean;
  reason: string;
  currentState: string;
}

export function recordDiagnosis(
  input: DiagnoseInput,
  stateMachine: RepairStateMachine
): McpToolResponse<DiagnoseResult> {
  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_diagnose_parse_failure',
    targetPath: input.targetPath,
    verified: input.confidence >= 0.95 && input.sourceRanges.length > 0,
    metadata: {
      root_cause: input.rootCause,
      source_ranges: input.sourceRanges,
      confidence: input.confidence,
    },
  });

  const res = stateMachine.attemptTransition(input.runId, 'ROOT_CAUSE_IDENTIFIED', evidence);
  return buildToolResponse(
    res.transitioned,
    {
      accepted: res.transitioned,
      reason: res.check.reason,
      currentState: res.state,
    },
    evidence,
    !res.transitioned
  );
}

export interface ProposePatchInput {
  runId: string;
  workspaceRoot: string;
  targetPath: string;
  targetSnippet: string;
  replacementSnippet: string;
  validationCommands: string[];
}

export interface ProposePatchResult {
  proposed: boolean;
  targetPath: string;
  beforeHash: string;
  unifiedDiff: string;
  validationCommands: string[];
  currentState: string;
  reason: string;
}

export function proposePatch(
  input: ProposePatchInput,
  stateMachine?: RepairStateMachine
): McpToolResponse<ProposePatchResult> {
  const fullPath = resolve(input.workspaceRoot, input.targetPath);
  if (!existsSync(fullPath)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_propose_patch',
      targetPath: input.targetPath,
      verified: false,
      failureState: 'PATCH_REJECTED',
      stderrExcerpt: `Target file not found: ${input.targetPath}`,
    });
    return buildToolResponse(
      false,
      {
        proposed: false,
        targetPath: input.targetPath,
        beforeHash: '',
        unifiedDiff: '',
        validationCommands: input.validationCommands,
        currentState: stateMachine?.getState(input.runId) ?? 'REPORTED',
        reason: 'Target file not found.',
      },
      evidence,
      true
    );
  }

  const content = readFileSync(fullPath, 'utf8');
  const beforeHash = sha256Hex(content);
  if (!content.includes(input.targetSnippet)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_propose_patch',
      targetPath: input.targetPath,
      contentHash: beforeHash,
      verified: false,
      failureState: 'PATCH_REJECTED',
      stderrExcerpt: 'Target snippet does not match file contents.',
    });
    return buildToolResponse(
      false,
      {
        proposed: false,
        targetPath: input.targetPath,
        beforeHash,
        unifiedDiff: '',
        validationCommands: input.validationCommands,
        currentState: stateMachine?.getState(input.runId) ?? 'REPORTED',
        reason: 'Target snippet not found in file.',
      },
      evidence,
      true
    );
  }

  const unifiedDiff = [
    `--- a/${input.targetPath}`,
    `+++ b/${input.targetPath}`,
    ...input.targetSnippet.split(/\r?\n/).map((l) => `-${l}`),
    ...input.replacementSnippet.split(/\r?\n/).map((l) => `+${l}`),
  ].join('\n');

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_propose_patch',
    targetPath: input.targetPath,
    contentHash: beforeHash,
    verified: true,
    metadata: {
      before_hash: beforeHash,
      unified_diff: unifiedDiff,
      validation_commands: input.validationCommands,
    },
  });

  let currentState = stateMachine?.getState(input.runId) ?? 'PATCH_PROPOSED';
  let reason = 'Patch proposed.';
  let ok = true;

  if (stateMachine) {
    const res = stateMachine.attemptTransition(input.runId, 'PATCH_PROPOSED', evidence);
    currentState = res.state;
    reason = res.check.reason;
    ok = res.transitioned;
  }

  return buildToolResponse(
    ok,
    {
      proposed: ok,
      targetPath: input.targetPath,
      beforeHash,
      unifiedDiff,
      validationCommands: input.validationCommands,
      currentState,
      reason,
    },
    evidence,
    !ok
  );
}
