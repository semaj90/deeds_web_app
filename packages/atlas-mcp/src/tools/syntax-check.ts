import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEvidence, sha256Hex } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine } from '../orchestrator/repair-state-machine.js';

export interface ParseCheckInput {
  runId: string;
  targetPath: string;
  workspaceRoot: string;
}

export interface ParseCheckResult {
  passed: boolean;
  targetPath: string;
  contentHash: string;
  exitCode: number;
  line: number | null;
  column: number | null;
  errorMessage: string | null;
}

function extractLineAndColumn(stderr: string): { line: number | null; column: number | null } {
  const match = stderr.match(/:(\d+)(?::(\d+))?/);
  if (!match) return { line: null, column: null };
  return {
    line: Number.parseInt(match[1], 10),
    column: match[2] ? Number.parseInt(match[2], 10) : null,
  };
}

export function runSyntaxCheck(
  input: ParseCheckInput,
  stateMachine?: RepairStateMachine
): McpToolResponse<ParseCheckResult> {
  const fullPath = resolve(input.workspaceRoot, input.targetPath);
  if (!existsSync(fullPath)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_parse_check',
      targetPath: input.targetPath,
      command: `node --check ${input.targetPath}`,
      exitCode: 1,
      stderrExcerpt: `File not found: ${fullPath}`,
      verified: false,
      failureState: 'PARSE_FAILURE_NOT_REPRODUCED',
    });
    return buildToolResponse(
      false,
      {
        passed: false,
        targetPath: input.targetPath,
        contentHash: '',
        exitCode: 1,
        line: null,
        column: null,
        errorMessage: `File not found: ${fullPath}`,
      },
      evidence,
      true
    );
  }

  const content = readFileSync(fullPath, 'utf8');
  const contentHash = sha256Hex(content);
  const proc = spawnSync(process.execPath, ['--check', fullPath], {
    encoding: 'utf8',
    timeout: 10_000,
  });

  const exitCode = proc.status ?? 1;
  const stderr = (proc.stderr ?? '').trim();
  const stdout = (proc.stdout ?? '').trim();
  const passed = exitCode === 0;
  const { line, column } = passed ? { line: null, column: null } : extractLineAndColumn(stderr);

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_parse_check',
    targetPath: input.targetPath,
    contentHash,
    command: `node --check ${input.targetPath}`,
    exitCode,
    stdoutExcerpt: stdout ? stdout.slice(0, 1000) : null,
    stderrExcerpt: stderr ? stderr.slice(0, 2000) : null,
    lineInterval: line ? { start: line, end: line } : null,
    verified: true,
    failureState: passed ? null : 'SYNTAX_CHECK_FAILED',
    metadata: { line, column },
  });

  if (stateMachine) {
    const current = stateMachine.getState(input.runId);
    if (!passed && current === 'REPORTED') {
      stateMachine.attemptTransition(input.runId, 'PARSE_FAILURE_REPRODUCED', evidence);
    } else if (passed && current === 'PATCH_APPLIED') {
      stateMachine.attemptTransition(input.runId, 'SYNTAX_CHECK_PASS', evidence);
    }
  }

  return buildToolResponse(
    true,
    {
      passed,
      targetPath: input.targetPath,
      contentHash,
      exitCode,
      line,
      column,
      errorMessage: passed ? null : stderr.split(/\r?\n/)[0] ?? stderr,
    },
    evidence,
    false
  );
}
