import { spawnSync } from 'node:child_process';
import { createEvidence } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine } from '../orchestrator/repair-state-machine.js';

export interface RunPackageScriptInput {
  runId: string;
  workspaceRoot: string;
  scriptName: string;
  args?: string[];
  timeoutMs?: number;
}

export interface RunPackageScriptResult {
  scriptName: string;
  exitCode: number;
  passed: boolean;
  stdoutExcerpt: string;
  stderrExcerpt: string;
}

const ALLOWED_SCRIPT_PREFIXES = ['atlas:', 'opencode:', 'test', 'type-check', 'check'];

export function runPackageScript(
  input: RunPackageScriptInput,
  stateMachine?: RepairStateMachine
): McpToolResponse<RunPackageScriptResult> {
  const allowed = ALLOWED_SCRIPT_PREFIXES.some((prefix) => input.scriptName.startsWith(prefix));
  if (!allowed) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_run_package_script',
      command: `npm run ${input.scriptName}`,
      verified: false,
      failureState: 'SMOKE_RUNTIME_FAILED',
      stderrExcerpt: `Script "${input.scriptName}" is not in the allowlisted prefixes.`,
    });
    return buildToolResponse(
      false,
      {
        scriptName: input.scriptName,
        exitCode: 1,
        passed: false,
        stdoutExcerpt: '',
        stderrExcerpt: 'Script not allowlisted.',
      },
      evidence,
      true
    );
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const extraArgs = input.args && input.args.length > 0 ? ['--', ...input.args] : [];
  const proc = spawnSync(npmCmd, ['run', input.scriptName, ...extraArgs], {
    cwd: input.workspaceRoot,
    encoding: 'utf8',
    timeout: input.timeoutMs ?? 30_000,
    shell: process.platform === 'win32',
  });

  const exitCode = proc.status ?? 1;
  const stdoutExcerpt = (proc.stdout ?? '').trim().slice(0, 4000);
  const stderrExcerpt = (proc.stderr ?? '').trim().slice(0, 2000);
  const passed = exitCode === 0;

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_run_package_script',
    command: `npm run ${input.scriptName}`,
    exitCode,
    stdoutExcerpt,
    stderrExcerpt: stderrExcerpt || null,
    verified: passed,
    failureState: passed ? null : 'SMOKE_RUNTIME_FAILED',
  });

  if (stateMachine && stateMachine.getState(input.runId) === 'SYNTAX_CHECK_PASS') {
    stateMachine.attemptTransition(input.runId, 'SMOKE_RUNTIME_PASS', evidence);
  }

  return buildToolResponse(
    passed,
    {
      scriptName: input.scriptName,
      exitCode,
      passed,
      stdoutExcerpt,
      stderrExcerpt,
    },
    evidence,
    !passed
  );
}
