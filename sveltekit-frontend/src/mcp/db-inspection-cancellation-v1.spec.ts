import { beforeEach, describe, expect, it, vi } from 'vitest';

const control = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), end: vi.fn() }));
vi.mock('pg', () => ({ Client: class { connect = control.connect; query = control.query; end = control.end; } }));
import { withReadOnlyInspectionTransaction } from './db-inspection-tools.js';
import { DispatcherMiddleware } from './dispatcher-middleware.js';

describe('read-only inspection cancellation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    control.connect.mockResolvedValue(undefined);
    control.query.mockResolvedValue({ rows: [] });
    control.end.mockResolvedValue(undefined);
  });

  it('never checks out a connection for an already cancelled request', async () => {
    const signal = AbortSignal.abort();
    const pool = { connect: vi.fn() };
    await expect(withReadOnlyInspectionTransaction(pool, async () => null, signal)).rejects.toThrow();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it('forwards the MCP signal through the read-only dispatcher', async () => {
    const controller = new AbortController();
    const middleware = new DispatcherMiddleware(null, null, null, false);
    const handler = vi.fn(async (_input: unknown, context: { signal?: AbortSignal }) => {
      expect(context.signal).toBe(controller.signal);
      return { content: [] };
    });
    const wrapped = middleware.wrap(handler, 'db.schema_overview', 'test', 'READ_ONLY');
    await wrapped({}, { signal: controller.signal });
    controller.abort();
    await expect(wrapped({}, { signal: controller.signal })).rejects.toThrow();
    expect(handler).toHaveBeenCalledOnce();
  });

  it('cancels only the checked-out session, rolls back and discards it', async () => {
    const abort = new AbortController();
    let started!: () => void;
    let finish!: (value: unknown) => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const client = {
      processID: 123,
      release: vi.fn(),
      query: vi.fn(async (sql: string) => {
        if (sql === 'SELECT slow') {
          started();
          return await new Promise((resolve) => { finish = resolve; });
        }
        return { rows: [] };
      })
    };
    control.query.mockImplementation(async () => { finish({ rows: [] }); return { rows: [] }; });
    const operation = withReadOnlyInspectionTransaction(
      { connect: async () => client, options: {} }, (c) => c.query('SELECT slow'), abort.signal
    );
    await ready;
    abort.abort();
    await expect(operation).rejects.toThrow();
    expect(control.query).toHaveBeenCalledWith('SELECT pg_cancel_backend($1)', [123]);
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledWith(true);
    expect(control.end).toHaveBeenCalledOnce();
  });
});
