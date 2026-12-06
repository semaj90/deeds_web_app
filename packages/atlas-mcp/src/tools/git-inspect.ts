import { spawnSync } from 'node:child_process';
import { createEvidence } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';

export interface GitInspectInput {
  runId: string;
  workspaceRoot: string;
  targetPath: string;
  mode?: 'status' | 'diff';
}

export interface GitInspectResult {
  targetPath: string;
  mode: 'status' | 'diff';
  exitCode: number;
  output: string;
}

export function gitInspect(input: GitInspectInput): McpToolResponse<GitInspectResult> {
  const mode = input.mode ?? 'status';
  const args =
    mode === 'diff'
      ? ['diff', '--', input.targetPath]
      : ['status', '--short', '--', input.targetPath];

  const proc = spawnSync('git', args, {
    cwd: input.workspaceRoot,
    encoding: 'utf8',
    timeout: 10_000,
  });

  const exitCode = proc.status ?? 1;
  const stdout = (proc.stdout ?? '').trim().slice(0, 4000);
  const stderr = (proc.stderr ?? '').trim().slice(0, 1000);

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_git_inspect',
    targetPath: input.targetPath,
    command: `git ${args.join(' ')}`,
    exitCode,
    stdoutExcerpt: stdout || null,
    stderrExcerpt: stderr || null,
    verified: exitCode === 0,
  });

  return buildToolResponse(
    exitCode === 0,
    {
      targetPath: input.targetPath,
      mode,
      exitCode,
      output: stdout,
    },
    evidence,
    exitCode !== 0
  );
}
