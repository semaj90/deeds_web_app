/**
 * JSON-RPC 2.0 endpoint for Gemma4 agent tool calls.
 *
 * Supported methods:
 * - tools/list
 * - tools/call
 * - tools/diagnostics (debug endpoint)
 * - legacy direct tool method names
 *
 * The gateway is read-only and bounded. It exposes a small manifest of tools
 * plus normalized results for OpenCode / Gemma4 planning layers.
 *
 * Routing:
 * - Registered tools (tool-registry.ts) → in-process dispatch
 * - MCP tools (trace.*) → proxy to :8788
 * - Gemma4 agent tools → future: proxy to agent service
 */

import type { RequestHandler } from './$types';
import { z } from 'zod';
import '$lib/agent/register-tools';
import {
  buildToolGatewayManifest,
  handleToolGatewayRequest,
  type JsonRpcRequest,
} from '$lib/agent/tool-gateway';
import { getToolNames } from '$lib/agent/tool-registry';
import { requiredA2aToolPermission } from '$lib/agent/tool-permissions';
import { derivePermissionGrant, hasPermission } from '$lib/server/auth/tool-authorization';
import { isAdminRole } from '$lib/server/auth-utils.js';
import { ToolDiagnostics } from '$lib/agent/tool-diagnostic';
import { recordAgentTrace } from '$lib/server/observability/agent-trace-recorder';
import { ENV } from '$lib/server/env.server';
import { createHash } from 'crypto';

// Minimal JSON-RPC 2.0 envelope validation. `params` shape is intentionally
// left open (dynamic per registered tool) — the gateway's own dispatch layer
// validates per-tool parameters.
const agentRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
});

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`;
}

const rpcDenied = (status: 401 | 403, message: string, id: string | number | null) =>
  Response.json({ jsonrpc: '2.0', id, error: { code: status === 401 ? -32001 : -32003, message } }, { status });

/**
 * Handle POST requests: tools/list, tools/call, or direct tool method names
 */
export const POST: RequestHandler = async (event) => {
  const { request, locals } = event;
  // The global API guard also requires a user; this keeps the route closed if that list changes.
  if (!locals.user) return rpcDenied(401, 'Authentication required', null);

  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return Response.json(
      {
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Parse error' },
        id: null,
      },
      { status: 400 }
    );
  }

  const parsed = agentRpcRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const version = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>).jsonrpc
      : undefined;
    const invalidVersion = version !== '2.0';
    return Response.json(
      {
        jsonrpc: '2.0',
        error: {
          code: invalidVersion ? -32600 : -32602,
          message: invalidVersion ? 'Invalid Request' : 'Invalid params',
          data: parsed.error.issues,
        },
        id: (rawBody as { id?: string | number | null })?.id ?? null,
      },
      { status: 400 }
    );
  }

  const body = parsed.data;
  const method = String(body.method ?? '');
  const params = (body.params as Record<string, unknown> | undefined) ?? {};

  // Diagnostics expose and can erase other callers' request logs.
  if (method === 'tools/diagnostics' && !isAdminRole(locals.user.role)) {
    return rpcDenied(403, 'Admin access required', body.id ?? null);
  }
  // Checked for any request that would execute a registered tool, however it is addressed.
  const toolName = method === 'tools/call' ? String(params.name ?? '').trim() : method;
  if (getToolNames().includes(toolName)) {
    const required = requiredA2aToolPermission(toolName);
    if (!hasPermission(derivePermissionGrant(event), required)) {
      return rpcDenied(403, `Permission denied: '${required}' is required for tool '${toolName}'`, body.id ?? null);
    }
  }

  // Log incoming request for diagnostics
  ToolDiagnostics.logRequest(method, params);

  // Handle diagnostics endpoint
  if (method === 'tools/diagnostics') {
    const diagnostic = params.type ? String(params.type) : 'summary';

    if (diagnostic === 'log') {
      const toolName = params.tool ? String(params.tool) : undefined;
      const phase = params.phase ? String(params.phase) : undefined;
      return Response.json({
        jsonrpc: '2.0',
        id: body.id ?? null,
        result: ToolDiagnostics.getLog(toolName, phase as any, 100),
      });
    }

    if (diagnostic === 'summary') {
      return Response.json({
        jsonrpc: '2.0',
        id: body.id ?? null,
        result: ToolDiagnostics.getSummary(),
      });
    }

    if (diagnostic === 'report') {
      return Response.json({
        jsonrpc: '2.0',
        id: body.id ?? null,
        result: ToolDiagnostics.exportReport(),
      });
    }

    if (diagnostic === 'clear') {
      ToolDiagnostics.clear();
      return Response.json({
        jsonrpc: '2.0',
        id: body.id ?? null,
        result: { ok: true, message: 'Diagnostics log cleared' },
      });
    }
  }

  const response = await handleToolGatewayRequest({
    jsonrpc: typeof body.jsonrpc === 'string' ? body.jsonrpc : undefined,
    method,
    params,
    id: (body.id as string | number | null | undefined) ?? null,
  } as JsonRpcRequest);

  // Log result for diagnostics
  if (response.error) {
    ToolDiagnostics.logDispatch(method, 'tool-gateway', params, response.error.message);
  } else {
    ToolDiagnostics.logResult(method, response.result, response.result);
  }

  if (locals.user && ENV.AGENT_TRACE_ENABLED !== 'false' && response.result && !response.error) {
    const ok = Boolean((response.result as { ok?: boolean })?.ok ?? true);
    const taskId = `rpc:${method}:${createHash('sha1')
      .update(stableStringify(params))
      .digest('hex')
      .slice(0, 12)}`;

    recordAgentTrace({
      query: method,
      retrievalStrategy: 'structural',
      selectedConcepts: ['rpc-tool', `tool:${method}`],
      selectedPackets: [],
      toolsCalled: [method],
      outcome: ok ? 'success' : 'failure',
      reward: ok ? 1.0 : 0.0,
      taskId,
      traceSource: 'gemma4',
    }).catch((err) => console.error('Failed to record agent trace:', err));
  }

  return Response.json(response);
};

/**
 * Handle GET requests: return tools/list manifest or diagnostics
 */
export const GET: RequestHandler = async ({ url, locals }) => {
  if (!locals.user) return rpcDenied(401, 'Authentication required', null);
  const diagnostic = url.searchParams.get('diagnostic');
  if (diagnostic && !isAdminRole(locals.user.role)) return rpcDenied(403, 'Admin access required', null);

  // Diagnostic endpoints
  if (diagnostic === 'summary') {
    return Response.json({
      diagnostics: ToolDiagnostics.getSummary(),
    });
  }

  if (diagnostic === 'report') {
    return Response.json(ToolDiagnostics.exportReport());
  }

  if (diagnostic === 'log') {
    const toolName = url.searchParams.get('tool') ?? undefined;
    const phase = url.searchParams.get('phase') ?? undefined;
    return Response.json({
      log: ToolDiagnostics.getLog(toolName, phase as any),
    });
  }

  // Default: return tools manifest
  const manifest = buildToolGatewayManifest();
  return Response.json({
    ...manifest,
    method: 'tools/list',
  });
};
