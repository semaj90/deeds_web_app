import { describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from './$types.js';

const dbMocks = vi.hoisted(() => ({ query: vi.fn() }));
const queueMocks = vi.hoisted(() => ({ publishQLoRADistill: vi.fn() }));

vi.mock('$lib/server/db/client', () => ({ pool: { query: dbMocks.query } }));
vi.mock('$lib/server/queue/rabbitmq-manager-fixed.js', () => ({ rabbitmq: queueMocks }));
vi.mock('$lib/server/indexer/cluster-summary.js', () => ({ generateClusterSummary: vi.fn() }));
vi.mock('$lib/server/llm/runtime-contract.js', () => ({ LLM_MODEL_ID: 'test-model' }));
vi.mock('$lib/server/config/couchdb-config.js', () => ({ resolveCouchDbConfigV1: vi.fn() }));

import { GET, POST } from './+server.js';

describe('POST /api/analytics/qlora-dataset validation receipt gate', () => {
  it('refuses durable writes and background distillation until persisted receipts exist', async () => {
    const response = await POST({
      request: new Request('http://localhost/api/analytics/qlora-dataset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          representationId: 'semantic_768',
          modelRevision: null,
          background: true,
        }),
      }),
      locals: { user: { id: '7' } },
    } as unknown as RequestEvent);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED',
      writesPerformed: false,
    });
    expect(dbMocks.query).not.toHaveBeenCalled();
    expect(queueMocks.publishQLoRADistill).not.toHaveBeenCalled();
  });

  it('refuses JSONL training export until persisted receipts exist', async () => {
    const response = await GET({
      url: new URL('http://localhost/api/analytics/qlora-dataset?export=jsonl&representationId=semantic_768'),
      locals: { user: { id: '7' } },
    } as unknown as RequestEvent);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      error: 'QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED',
      writesPerformed: false,
    });
    expect(dbMocks.query).not.toHaveBeenCalled();
  });
});
