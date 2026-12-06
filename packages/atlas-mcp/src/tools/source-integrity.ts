import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createEvidence, sha256Hex } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';

export interface SourceIntegrityInput {
  runId: string;
  workspaceRoot: string;
  targetPath: string;
}

export interface SourceIntegrityResult {
  targetPath: string;
  contentHash: string;
  escapedBacktickLines: number[];
  hasCompactionMarkers: boolean;
  lineCount: number;
}

export function inspectSourceIntegrity(
  input: SourceIntegrityInput
): McpToolResponse<SourceIntegrityResult> {
  const fullPath = resolve(input.workspaceRoot, input.targetPath);
  if (!existsSync(fullPath)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_inspect_source_integrity',
      targetPath: input.targetPath,
      verified: false,
      failureState: 'READ_RESULT_INVALID',
      stderrExcerpt: `File not found: ${input.targetPath}`,
    });
    return buildToolResponse(
      false,
      {
        targetPath: input.targetPath,
        contentHash: '',
        escapedBacktickLines: [],
        hasCompactionMarkers: false,
        lineCount: 0,
      },
      evidence,
      true
    );
  }

  const content = readFileSync(fullPath, 'utf8');
  const contentHash = sha256Hex(content);
  const lines = content.split(/\r?\n/);
  const escapedBacktickLines: number[] = [];

  lines.forEach((line, idx) => {
    if (/\\`/.test(line) || /\\\$\{/.test(line)) {
      escapedBacktickLines.push(idx + 1);
    }
  });

  const hasCompactionMarkers =
    content.includes('<CONTEXT_SUMMARY>') || content.includes('Previous Session Summary:');

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_inspect_source_integrity',
    targetPath: input.targetPath,
    contentHash,
    verified: true,
    metadata: {
      escaped_backtick_lines: escapedBacktickLines,
      has_compaction_markers: hasCompactionMarkers,
    },
  });

  return buildToolResponse(
    true,
    {
      targetPath: input.targetPath,
      contentHash,
      escapedBacktickLines,
      hasCompactionMarkers,
      lineCount: lines.length,
    },
    evidence,
    false
  );
}
