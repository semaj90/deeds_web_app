// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const groupBy = vi.fn();
vi.mock('$lib/server/db/client', () => ({
	db: { select: () => ({ from: () => ({ where: () => ({ groupBy }) }) }) }
}));
vi.mock('$lib/server/env.server.js', () => ({ ENV: { QDRANT_URL: 'http://qdrant.test' } }));
vi.mock('$lib/server/gpu/simdjson-bridge.js', () => ({ fastJsonParse: JSON.parse }));

async function get() {
	const { GET } = await import('./+server.js');
	const scroll = async () =>
		new Response(
			JSON.stringify({
				result: { points: [{ payload: { file_path: 'src/a.ts' } }, { payload: { file_path: 'src/b.ts' } }] }
			})
		);
	const response = await GET({
		url: new URL('http://x/api/codebase-index/graph'),
		fetch: scroll,
		locals: { user: { id: '1' } }
	} as never);
	return response.json();
}

beforeEach(() => groupBy.mockReset());

describe('graph errorCount', () => {
	it('reports counts from error_logs without marking the graph degraded', async () => {
		groupBy.mockResolvedValue([{ filePath: 'src/a.ts', count: 3 }]);
		const body = await get();
		const count = (id: string) => body.nodes.find((n: { id: string }) => n.id === id).errorCount;
		expect(count('file:src/a.ts')).toBe(3);
		expect(count('file:src/b.ts')).toBe(0);
		expect(count('dir:src')).toBeNull();
		expect(body.degraded).toBe(false);
		expect(body.degradedReasons).toEqual([]);
	});

	it('returns null counts and degraded when the error source fails', async () => {
		groupBy.mockRejectedValue(new Error('db down'));
		const body = await get();
		expect(body.nodes.every((n: { errorCount: unknown }) => n.errorCount === null)).toBe(true);
		expect(body.degraded).toBe(true);
		expect(body.degradedReasons).toEqual(['ERROR_SOURCE_UNAVAILABLE']);
	});
});
