import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSelect, mockRequireAdmin } = vi.hoisted(() => ({
	mockSelect: vi.fn(),
	mockRequireAdmin: vi.fn(),
}));

vi.mock('$lib/server/auth-utils.js', () => ({ requireAdmin: mockRequireAdmin }));
vi.mock('$lib/server/db/client.js', () => ({
	db: { select: mockSelect },
}));

import { GET, POST } from './+server.js';

describe('/api/admin/atlas/registry/search (AST-BIND-07 honest signal labeling)', () => {
	beforeEach(() => {
		mockSelect.mockReset();
		mockRequireAdmin.mockReset();
	});

	it('marks unqueried bm25/qdrant_semantic/turbovec_rerank as null instead of fake constants', async () => {
		const row = {
			feature_id: 'feat:1',
			source_ref: 'src/a.ts',
			symbol: 'foo',
			kind: 'function',
			domain_class: 'retrieval',
			static_tags: ['tag1'],
			page_rank_score: 0.4,
			summary: 'demo',
			created_at: new Date(),
		};
		mockSelect
			.mockReturnValueOnce({
				from: () => ({
					where: () => Promise.resolve([{ count: 1 }]),
				}),
			})
			.mockReturnValueOnce({
				from: () => ({
					where: () => ({
						orderBy: () => ({
							limit: () => ({
								offset: () => Promise.resolve([row]),
							}),
						}),
					}),
				}),
			});

		const res = await GET({
			url: new URL('http://localhost/api/admin/atlas/registry/search?q=foo&limit=5&offset=0'),
			locals: { user: { id: 'admin', role: 'admin' } },
		} as any);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.ranking_mode).toBe('postgres_ilike_pagerank_only');
		expect(body.canonical_authority).toBe(false);
		expect(body.ranking).toEqual({
			bm25: 0,
			qdrant_semantic: 0,
			turbovec_rerank: 0,
			page_rank: 0.5,
			ast_static_tags: 0.3,
			freshness: 0.2,
		});
		expect(body.signals_available).toEqual({
			bm25: false,
			qdrant_semantic: false,
			turbovec_rerank: false,
			page_rank: true,
			ast_static_tags: true,
			freshness: true,
		});
		expect(body.results).toHaveLength(1);
		expect(body.results[0].signal_values.bm25).toBeNull();
		expect(body.results[0].signal_values.qdrant_semantic).toBeNull();
		expect(body.results[0].signal_values.turbovec_rerank).toBeNull();
		expect(body.results[0].signal_values.page_rank).toBe(0.4);
	});

	it('rejects invalid POST payloads with 400', async () => {
		const res = await POST({
			request: new Request('http://localhost/api/admin/atlas/registry/search', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ query: '' }),
			}),
			locals: { user: { id: 'admin', role: 'admin' } },
		} as any);
		expect(res.status).toBe(400);
	});
});
