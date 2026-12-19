import { describe, expect, it } from 'vitest';
import { executeToolCallsInParallel } from './acp-rpc-loop.js';
import type { ToolCall } from './tool-call-parser.js';

function toolCall(id: string, name: string, args: Record<string, unknown> = {}): ToolCall {
  return {
    id,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  } as ToolCall;
}

describe('executeToolCallsInParallel (parent-atlas-ace-bitfrost-cache-correctness T3, MCP tool-call parallelism)', () => {
  it('propagates timeout cancellation to the ACP executor', async () => {
    const calls = [{ id: 'slow', type: 'function' as const, function: { name: 'search_codebase', arguments: '{}' } }];
    let aborted = false;
    const result = await executeToolCallsInParallel(calls, async (_name, _args, signal) =>
      new Promise<string>((resolve) => signal.addEventListener('abort', () => {
        aborted = true;
        resolve('{}');
      }, { once: true })), 5);
    expect(aborted).toBe(true);
    expect(JSON.parse(result[0].content)).toEqual({ error: 'TOOL_TIMEOUT' });
  });
  it('runs known read-only mock tools concurrently, not serially', async () => {
    const delays = [40, 40, 40];
    const names = ['get_time', 'search_codebase', 'list_files'];
    const calls = delays.map((_, index) => toolCall(`call-${index}`, names[index], { index }));

    const start = Date.now();
    await executeToolCallsInParallel(calls, async (_name, args) => {
      const delay = delays[Number(args.index)];
      await new Promise((resolve) => setTimeout(resolve, delay));
      return JSON.stringify({ ok: true });
    });
    const elapsed = Date.now() - start;

    // Serial execution would take >=120ms (3x40ms). Concurrent execution
    // should finish close to the single slowest call (~40ms). Generous
    // threshold to avoid flakiness on a loaded CI box.
    expect(elapsed).toBeLessThan(100);
  });

  it('returns results in the original tool_calls order even when the slowest call is first', async () => {
    const order: string[] = [];
    const calls = [
      toolCall('call-a', 'get_time', { speed: 'slow' }),
      toolCall('call-b', 'list_files', { speed: 'fast' }),
    ];

    const results = await executeToolCallsInParallel(calls, async (_name, args) => {
      const delay = args.speed === 'slow' ? 30 : 5;
      await new Promise((resolve) => setTimeout(resolve, delay));
      order.push(String(args.speed)); // records actual COMPLETION order
      return JSON.stringify({ speed: args.speed });
    });

    // Completion order is fast-then-slow (proves real concurrency happened)...
    expect(order).toEqual(['fast', 'slow']);
    // ...but the RETURNED array must still match input order (call-a, call-b),
    // which is what tool_call_id correlation in messages.push(...) depends on.
    expect(results.map((r) => r.tool_call_id)).toEqual(['call-a', 'call-b']);
  });

  it('isolates a failing tool call to its own tool_call_id without affecting the others', async () => {
    const calls = [toolCall('call-1', 'ok'), toolCall('call-2', 'boom'), toolCall('call-3', 'ok')];

    const results = await executeToolCallsInParallel(calls, async (name) => {
      if (name === 'boom') throw new Error('tool exploded');
      return JSON.stringify({ ok: true });
    });

    expect(results).toHaveLength(3);
    expect(results[0].content).toBe(JSON.stringify({ ok: true }));
    expect(JSON.parse(results[1].content)).toEqual({ error: 'tool exploded' });
    expect(results[2].content).toBe(JSON.stringify({ ok: true }));
  });

  it('every result carries the role "tool" and the matching tool_call_id', async () => {
    const calls = [toolCall('x1', 'a'), toolCall('x2', 'b')];
    const results = await executeToolCallsInParallel(calls, async () => '{}');
    expect(results.every((r) => r.role === 'tool')).toBe(true);
    expect(results.map((r) => r.tool_call_id)).toEqual(['x1', 'x2']);
  });
});
