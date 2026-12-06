import { existsSync, readFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';
import { createEvidence, sha256Hex } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine } from '../orchestrator/repair-state-machine.js';

const COMPACTION_MARKERS = [
  '<CONTEXT_SUMMARY>',
  'Previous Session Summary:',
  'omitted for brevity',
  '[truncated',
];

const SOURCE_EXTENSIONS = new Set([
  '.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.jsonc', '.proto', '.py', '.sql', '.svelte',
]);

export interface SourceReadInput {
  runId: string;
  targetPath: string;
  workspaceRoot: string;
  startLine: number;
  endLine: number;
}

export interface SourceReadResult {
  targetPath: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  contentHash: string;
  lines: Array<{ lineNumber: number; text: string }>;
}

export function readSourceWindow(
  input: SourceReadInput,
  stateMachine?: RepairStateMachine
): McpToolResponse<SourceReadResult> {
  const root = resolve(input.workspaceRoot);
  const fullPath = resolve(root, input.targetPath);
  const rel = relative(root, fullPath);

  if (rel.startsWith('..') || !existsSync(fullPath)) {
    const evidence = createEvidence({
      runId: input.runId,
      toolName: 'atlas_read_source_window',
      targetPath: input.targetPath,
      verified: false,
      failureState: 'READ_RESULT_INVALID',
      stderrExcerpt: 'Target path is outside workspace root or does not exist.',
    });
    return buildToolResponse(
      false,
      {
        targetPath: input.targetPath,
        startLine: input.startLine,
        endLine: input.endLine,
        totalLines: 0,
        contentHash: '',
        lines: [],
      },
      evidence,
      true
    );
  }

  const raw = readFileSync(fullPath, 'utf8');
  const contentHash = sha256Hex(raw);
  const allLines = raw.split(/\r?\n/);
  const clampedStart = Math.max(1, Math.min(input.startLine, allLines.length));
  const clampedEnd = Math.min(allLines.length, Math.max(clampedStart, input.endLine));
  const maxWindow = 160;
  const effectiveEnd = Math.min(clampedEnd, clampedStart + maxWindow - 1);

  const windowSlice = allLines.slice(clampedStart - 1, effectiveEnd);
  const joined = windowSlice.join('\n');
  const hasCompactionMarkers = COMPACTION_MARKERS.some((marker) => joined.includes(marker));
  const isSourceCode = SOURCE_EXTENSIONS.has(extname(fullPath).toLowerCase());

  const lines = windowSlice.map((text, idx) => ({
    lineNumber: clampedStart + idx,
    text,
  }));

  const evidence = createEvidence({
    runId: input.runId,
    toolName: 'atlas_read_source_window',
    targetPath: input.targetPath,
    contentHash,
    lineInterval: { start: clampedStart, end: effectiveEnd },
    verified: !hasCompactionMarkers && isSourceCode,
    failureState: !hasCompactionMarkers && isSourceCode ? null : 'READ_RESULT_INVALID',
    metadata: {
      has_compaction_markers: hasCompactionMarkers,
      is_source_code: isSourceCode,
      total_lines: allLines.length,
    },
  });

  if (stateMachine && stateMachine.getState(input.runId) === 'PARSE_FAILURE_REPRODUCED') {
    stateMachine.attemptTransition(input.runId, 'SOURCE_CONTEXT_VERIFIED', evidence);
  }

  return buildToolResponse(
    evidence.verified,
    {
      targetPath: input.targetPath,
      startLine: clampedStart,
      endLine: effectiveEnd,
      totalLines: allLines.length,
      contentHash,
      lines,
    },
    evidence,
    !evidence.verified
  );
}
