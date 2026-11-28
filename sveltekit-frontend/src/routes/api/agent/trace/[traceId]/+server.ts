import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client.js';
import { agentTraces } from '$lib/server/db/schema/agent-traces.js';
import { requireAdmin } from '$lib/server/auth-utils.js';

// Query params for trace retrieval
const traceQuerySchema = z.object({
  include: z.string().default('decision,execution,recovery'),
  format: z.enum(['json', 'jsonl']).default('json')
});

const traceIdSchema = z.string().uuid();

/**
 * GET /api/agent/trace/[traceId]
 *
 * Admin only: agent_traces has no owner column, so per-user ownership cannot be checked,
 * and a trace holds the full prompt and tool calls.
 *
 * Retrieve complete auditable trace: decision → execution → recovery.
 *
 * A null field means the trace row does not record it (see agent-trace-recorder.ts).
 * Stored columns are returned under `recorded`. In jsonl format that is its own line.
 *
 * Response includes:
 * - Route decision (tool, top-3 candidates, reasoning)
 * - Proposed tool call (schema validation, approval status)
 * - Tool execution result (success, result class, latency)
 * - Recovery plan (if attempted)
 * - Final outcome (success, partial, failed, escalated)
 *
 * Use case: debugging, auditing, training HMM on ground truth.
 */
export const GET: RequestHandler = async (event) => {
  requireAdmin(event);
  const { params, url } = event;
  const id = traceIdSchema.safeParse(params.traceId);
  if (!id.success) return json({ error: 'Invalid traceId' }, { status: 400 });
  const parsedQuery = traceQuerySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsedQuery.success) return json({ error: 'Invalid query' }, { status: 400 });
  const traceId = id.data;
  const query = parsedQuery.data;

  try {

    const [trace] = await db
      .select()
      .from(agentTraces)
      .where(eq(agentTraces.traceId, traceId))
      .limit(1);

    if (!trace) {
      return json({ error: `Trace ${traceId} not found` }, { status: 404 });
    }

    const toolCalls = Array.isArray(trace.toolCalls) ? trace.toolCalls : [];
    const commands = Array.isArray(trace.commands) ? trace.commands : [];
    const retrievedPackets = Array.isArray(trace.retrievedPackets) ? trace.retrievedPackets : [];
    const selectedConcepts = Array.isArray(trace.selectedConcepts) ? trace.selectedConcepts : [];

    const toolName = (call: any): string | null =>
      typeof call?.tool === 'string' ? call.tool : typeof call?.name === 'string' ? call.name : null;
    const firstToolCall = toolCalls[0] ?? null;
    const firstToolName = toolName(firstToolCall) ?? (typeof commands[0] === 'string' ? commands[0] : null);

    // This is an audit surface: a value that is not stored in the row is null, never a default.
    const decision = {
      decisionId: null,
      selectedTool: firstToolName
        ? { name: firstToolName, namespace: null, description: null, readOnly: null, providesSourceRefs: null }
        : null,
      // The row stores tools that were called, not the candidates that were considered.
      candidates: null,
      selectedState: null,
      timestamp: null
    };

    const proposal = {
      proposalId: null,
      toolName: firstToolName,
      arguments: firstToolCall?.input ?? null,
      schemaValid: null,
      validationErrors: null,
      readOnly: null,
      sideEffectClass: null,
      approvalRequired: null,
      createdAt: null
    };

    // No per-tool result is stored; the run-level outcome does not say a tool call succeeded.
    const execution = {
      executionId: null,
      toolName: firstToolName,
      success: null,
      resultClass: null,
      resultCount: null,
      sourceRefCount: null,
      sourceRefs: null,
      durationMs: null,
      executedAt: null,
      completedAt: null
    };

    const outcome = {
      finalState: null,
      finalOutcome: trace.outcome,
      timestamp: null,
      score: trace.score ?? null,
      feedback: null
    };

    const response = {
      traceId,
      queryHash: null,
      query: trace.prompt,
      createdAt: trace.createdAt.toISOString(),
      decision,
      proposal,
      execution,
      recovery: null,
      outcome,
      // Stored columns, as recorded.
      recorded: {
        taskId: trace.taskId,
        traceSource: trace.traceSource,
        retrievalStrategy: trace.retrievalStrategy,
        selectedConcepts,
        retrievedPackets,
        toolCalls,
        commands
      }
    };

    // Format response based on query param
    if (query.format === 'jsonl') {
      // Return line-delimited JSON for streaming
      const lines = [
        JSON.stringify({ type: 'decision', data: response.decision }),
        JSON.stringify({ type: 'proposal', data: response.proposal }),
        JSON.stringify({ type: 'execution', data: response.execution }),
        JSON.stringify({ type: 'outcome', data: response.outcome }),
        JSON.stringify({ type: 'recorded', data: response.recorded })
      ];
      return new Response(lines.join('\n'), {
        headers: { 'Content-Type': 'application/x-ndjson' }
      });
    }

    return json(response);
  } catch (err) {
    // Database errors can include SQL and parameters; log them, do not return them.
    console.error('[agent-trace] read failed:', err instanceof Error ? err.message : err);
    return json({ error: 'Trace lookup failed', status: 'error' }, { status: 500 });
  }
};

/**
 * DELETE /api/agent/trace/[traceId]
 *
 * Archiving is not implemented: agent_traces has no archived_at column. This used to
 * answer "archived" without changing anything, so it now says so with a 501.
 */
export const DELETE: RequestHandler = async (event) => {
  requireAdmin(event);
  if (!traceIdSchema.safeParse(event.params.traceId).success) {
    return json({ error: 'Invalid traceId' }, { status: 400 });
  }
  return json(
    { error: 'Trace archiving is not implemented', code: 'NOT_IMPLEMENTED', status: 'error' },
    { status: 501 }
  );
};
