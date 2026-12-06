import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEvidence, sha256Hex } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine } from '../orchestrator/repair-state-machine.js';

export interface ApplyPatchInput {
  runId: string;
  workspaceRoot: string;
  targetPath: string;
  expectedBeforeHash: string;
  targetSnippet: string;
  replacementSnippet: string;
}

export interface ApplyPatchResult {
  applied: boolean;
  targetPath: string;
  beforeHash: string;
  afterHash: string;
  currentState: string;
  reason: string;
}

export function applyPatch(
  input: ApplyPatchInput,
  stateMachine?: RepairStateMachine
): McpToolResponse<ApplyPatchResult> {
  if (stateMachine && stateMachine.getState(input.runId) !== 'PATCH_PROPOSED') {
    const currentState = stateMachine.getState(input.runId);
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_apply_patch',
      targetPath: input.targetPath,
      verified: false,
      failureState: 'EVIDENCE_CONTRADICTION',
      stderrExcerpt: `Cannot apply patch from state ${currentState}; must be in PATCH_PROPOSED.`,
    });
    return buildToolResponse(
      false,
      {
        applied: false,
        targetPath: input.targetPath,
        beforeHash: '',
        afterHash: '',
        currentState,
        reason: `Illegal state transition from ${currentState} to PATCH_APPLIED.`,
      },
      evidence,
      true
    );
  }

  const fullPath = resolve(input.workspaceRoot, input.targetPath);
  if (!existsSync(fullPath)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_apply_patch',
      targetPath: input.targetPath,
      verified: false,
      failureState: 'PATCH_APPLY_FAILED',
      stderrExcerpt: `File not found: ${input.targetPath}`,
    });
    return buildToolResponse(
      false,
      {
        applied: false,
        targetPath: input.targetPath,
        beforeHash: '',
        afterHash: '',
        currentState: stateMachine?.getState(input.runId) ?? 'PATCH_APPLY_FAILED',
        reason: 'Target file not found.',
      },
      evidence,
      true
    );
  }

  const beforeContent = readFileSync(fullPath, 'utf8');
  const beforeHash = sha256Hex(beforeContent);

  if (beforeHash !== input.expectedBeforeHash) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_apply_patch',
      targetPath: input.targetPath,
      contentHash: beforeHash,
      verified: false,
      failureState: 'EVIDENCE_CONTRADICTION',
      stderrExcerpt: `Expected hash ${input.expectedBeforeHash} but found ${beforeHash}.`,
    });
    return buildToolResponse(
      false,
      {
        applied: false,
        targetPath: input.targetPath,
        beforeHash,
        afterHash: beforeHash,
        currentState: stateMachine?.getState(input.runId) ?? 'EVIDENCE_CONTRADICTION',
        reason: 'Content hash mismatch before patch apply.',
      },
      evidence,
      true
    );
  }

  if (!beforeContent.includes(input.targetSnippet)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_apply_patch',
      targetPath: input.targetPath,
      contentHash: beforeHash,
      verified: false,
      failureState: 'PATCH_APPLY_FAILED',
      stderrExcerpt: 'Target snippet not found in current file.',
    });
    return buildToolResponse(
      false,
      {
        applied: false,
        targetPath: input.targetPath,
        beforeHash,
        afterHash: beforeHash,
        currentState: stateMachine?.getState(input.runId) ?? 'PATCH_APPLY_FAILED',
        reason: 'Target snippet not found.',
      },
      evidence,
      true
    );
  }

  const afterContent = beforeContent.replace(input.targetSnippet, input.replacementSnippet);
  writeFileSync(fullPath, afterContent, 'utf8');
  const afterHash = sha256Hex(afterContent);

  const exactDiff = [
    `--- a/${input.targetPath}`,
    `+++ b/${input.targetPath}`,
    ...input.targetSnippet.split(/\r?\n/).map((l) => `-${l}`),
    ...input.replacementSnippet.split(/\r?\n/).map((l) => `+${l}`),
  ].join('\n');

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_apply_patch',
    targetPath: input.targetPath,
    contentHash: afterHash,
    verified: true,
    metadata: {
      before_hash: beforeHash,
      after_hash: afterHash,
      exact_diff: exactDiff,
    },
  });

  let currentState = 'PATCH_APPLIED';
  let reason = 'Patch applied cleanly.';
  let ok = true;

  if (stateMachine) {
    const res = stateMachine.attemptTransition(input.runId, 'PATCH_APPLIED', evidence);
    currentState = res.state;
    reason = res.check.reason;
    ok = res.transitioned;
  }

  return buildToolResponse(
    ok,
    {
      applied: ok,
      targetPath: input.targetPath,
      beforeHash,
      afterHash,
      currentState,
      reason,
    },
    evidence,
    !ok
  );
}
