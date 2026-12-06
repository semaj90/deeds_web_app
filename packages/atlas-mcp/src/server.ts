#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { EvidenceLedger } from './orchestrator/evidence-ledger.js';
import { RepairStateMachine } from './orchestrator/repair-state-machine.js';
import type { McpToolResponse } from './schemas/tool-results.js';
import {
  applyPatch,
  getEvidenceStatus,
  getServiceHealth,
  gitInspect,
  inspectSourceIntegrity,
  proposePatch,
  readSourceWindow,
  recordDiagnosis,
  runPackageScript,
  runSyntaxCheck,
  scopedSearch,
} from './tools/index.js';

function registerAtlasTool<T extends z.ZodRawShape, R>(
  server: McpServer,
  name: string,
  description: string,
  shape: T,
  handler: (args: z.infer<z.ZodObject<T>>) => Promise<McpToolResponse<R>>
): void {
  const schema = z.object(shape);
  (server as unknown as {
    registerTool: (
      n: string,
      cfg: { description: string; inputSchema: unknown },
      cb: (args: unknown) => Promise<McpToolResponse<R>>
    ) => void;
  }).registerTool(name, { description, inputSchema: shape }, async (rawArgs: unknown) => {
    const parsed = schema.parse(rawArgs);
    return handler(parsed);
  });
}

export function createAtlasMcpServer(options?: {
  workspaceRoot?: string;
  ledgerDir?: string;
}): { server: McpServer; stateMachine: RepairStateMachine } {
  const workspaceRoot = options?.workspaceRoot ?? process.cwd();
  const ledger = new EvidenceLedger(
    options?.ledgerDir ? { ledgerDir: options.ledgerDir } : undefined
  );
  const stateMachine = new RepairStateMachine(ledger);

  const server = new McpServer({
    name: 'atlas-mcp',
    version: '0.1.0',
  });

  registerAtlasTool(
    server,
    'atlas_parse_check',
    'Run node --check on a target file and record SHA-256 content hash and parser diagnostics.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
    },
    async ({ runId, targetPath }) => runSyntaxCheck({ runId, targetPath, workspaceRoot }, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_read_source_window',
    'Read a bounded line window from a workspace source file with compaction-marker and hash verification.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
      startLine: z.number().int().min(1),
      endLine: z.number().int().min(1),
    },
    async ({ runId, targetPath, startLine, endLine }) =>
      readSourceWindow({ runId, targetPath, workspaceRoot, startLine, endLine }, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_scoped_search',
    'Search within an explicit narrow directory or file scope (rejects repo-wide unbounded search).',
    {
      runId: z.string().min(1),
      scopeDir: z.string().min(1),
      query: z.string().min(1),
      maxMatches: z.number().int().min(1).max(50).optional(),
    },
    async ({ runId, scopeDir, query, maxMatches }) =>
      scopedSearch({ runId, workspaceRoot, scopeDir, query, maxMatches })
  );

  registerAtlasTool(
    server,
    'atlas_inspect_source_integrity',
    'Inspect target file for escaped backticks, compaction markers, and SHA-256 hash.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
    },
    async ({ runId, targetPath }) =>
      inspectSourceIntegrity({ runId, workspaceRoot, targetPath })
  );

  registerAtlasTool(
    server,
    'atlas_git_inspect',
    'Inspect git status or diff for a single target file.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
      mode: z.enum(['status', 'diff']).optional(),
    },
    async ({ runId, targetPath, mode }) =>
      gitInspect({ runId, workspaceRoot, targetPath, mode })
  );

  registerAtlasTool(
    server,
    'atlas_diagnose_parse_failure',
    'Record a proven root cause with source line ranges and confidence >= 0.95.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
      rootCause: z.string().min(1),
      sourceRanges: z.array(z.object({ start: z.number().int().min(1), end: z.number().int().min(1) })),
      confidence: z.number().min(0).max(1),
    },
    async (args) => recordDiagnosis(args, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_propose_patch',
    'Propose an exact snippet replacement with unified diff and validation commands.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
      targetSnippet: z.string().min(1),
      replacementSnippet: z.string(),
      validationCommands: z.array(z.string().min(1)).min(1),
    },
    async (args) => proposePatch({ ...args, workspaceRoot }, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_apply_patch',
    'Atomically apply a previously proposed patch after verifying before_hash and state.',
    {
      runId: z.string().min(1),
      targetPath: z.string().min(1),
      expectedBeforeHash: z.string().min(1),
      targetSnippet: z.string().min(1),
      replacementSnippet: z.string(),
    },
    async (args) => applyPatch({ ...args, workspaceRoot }, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_run_package_script',
    'Run an allowlisted npm package script and capture bounded stdout/stderr.',
    {
      runId: z.string().min(1),
      scriptName: z.string().min(1),
      args: z.array(z.string()).optional(),
    },
    async (args) => runPackageScript({ ...args, workspaceRoot }, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_get_evidence_status',
    'Return current repair state machine snapshot and evidence ledger history for a run.',
    {
      runId: z.string().min(1),
    },
    async ({ runId }) => getEvidenceStatus(runId, stateMachine)
  );

  registerAtlasTool(
    server,
    'atlas_service_health',
    'Return Atlas MCP service health and runtime metadata.',
    {
      runId: z.string().min(1),
    },
    async ({ runId }) => getServiceHealth(runId)
  );

  return { server, stateMachine };
}

async function main(): Promise<void> {
  const workspaceRoot = process.env.ATLAS_WORKSPACE_ROOT ?? process.cwd();
  const ledgerDir = process.env.ATLAS_LEDGER_DIR;
  const { server } = createAtlasMcpServer({ workspaceRoot, ledgerDir });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('server.js');

if (isEntrypoint) {
  main().catch((err) => {
    console.error('atlas-mcp fatal error:', err);
    process.exit(1);
  });
}
