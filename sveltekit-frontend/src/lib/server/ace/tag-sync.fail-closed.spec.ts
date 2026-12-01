// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stores = vi.hoisted(() => ({ execute: vi.fn(), upsert: vi.fn(), get: vi.fn(), put: vi.fn() }));
const run = vi.hoisted(() => (...args: unknown[]) => (args[args.length - 1] as () => unknown)());

vi.mock('$lib/server/db/client', () => ({ db: { execute: stores.execute }, pgRows: vi.fn() }));
vi.mock('$lib/server/vector/qdrant-manager.js', () => ({ qdrant: { upsert: stores.upsert } }));
vi.mock('$lib/server/services/couchdb-client.js', () => ({ couchdb: { get: stores.get, put: stores.put } }));
vi.mock('$lib/server/observability/langfuse.js', () => ({ traceDB: run, traceCouchDB: run, traceVectorSearch: run }));

import { mirrorTags } from './tag-sync.js';

const tag = { label: 'contract', category: 'topic', confidence: 0.9, source: 'regex' } as never;
const real = Array.from({ length: 768 }, (_, i) => Math.cos(i + 1));
const writes = () => [stores.execute, stores.upsert, stores.put].map((fn) => fn.mock.calls.length);

describe('mirrorTags fails closed', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		stores.get.mockResolvedValue({ tags: [] });
	});

	it.each([
		['missing', new Map<string, number[]>()],
		['all zeros', new Map([['contract', new Array(768).fill(0)]])],
		['the wrong size', new Map([['contract', real.slice(0, 384)]])],
		['non-finite', new Map([['contract', [Number.POSITIVE_INFINITY, ...real.slice(1)]]])],
	])('writes to no store when the embedding is %s', async (_name, embeddings) => {
		await expect(mirrorTags([tag], 'doc-1', embeddings)).resolves.toEqual({ mirrored: 0, failed: 1 });
		expect(writes()).toEqual([0, 0, 0]);
		expect(stores.get).not.toHaveBeenCalled();
	});

	it('writes a usable embedding to all three stores and still handles the other tags', async () => {
		const missing = { label: 'tort', category: 'topic', confidence: 0.5, source: 'regex' } as never;
		await expect(mirrorTags([missing, tag], 'doc-1', new Map([['contract', real]]))).resolves.toEqual({ mirrored: 1, failed: 1 });
		expect(writes()).toEqual([1, 1, 1]);
	});
});
