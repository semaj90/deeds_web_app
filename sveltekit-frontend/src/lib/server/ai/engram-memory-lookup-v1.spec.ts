import { describe, expect, it, vi } from 'vitest';
import { hashQuery, lookupEngramHistoricalMemoryV1 } from './engram-memory.js';

describe('ACEPKT-21 Engram historical memory lookup', () => {
	it('reports exact hit and semantic near hits separately and never authorizes execution', async () => {
		const q = 'PostgreSQL 18 GIN index array containment';
		const qh = hashQuery(q);
		const neighborHash = hashQuery('PostgreSQL 18 jsonb indexing');

		const kv = new Map<string, string>([
			[`ace:engram:query:${qh}`, q],
			[`ace:engram:workflow:hot:${qh}`, JSON.stringify([{ summary: 'prior GIN hint' }])],
			[`ace:engram:query:${neighborHash}`, 'PostgreSQL 18 jsonb indexing'],
		]);

		const fakeRedis = {
			get: vi.fn(async (key: string) => kv.get(key) ?? null),
			zrevrange: vi.fn(async (key: string) =>
				key === `ace:engram:bigram:${qh}` ? [neighborHash, '4'] : []
			),
		};

		const res = await lookupEngramHistoricalMemoryV1(fakeRedis, {
			query: q,
			semanticNearCandidates: [{ queryText: 'PostgreSQL 18 GiST index', cosine: 0.87 }],
		});

		expect(res.schema).toBe('atlas.engram-historical-lookup.v1');
		expect(res.exactHit.matched).toBe(true);
		expect(res.exactHit.matchedQueryText).toBe(q);
		expect(res.exactHit.workflowMemoryCount).toBe(1);
		expect(res.exactHit.authorizesExecution).toBe(false);

		expect(res.semanticNearHits).toHaveLength(2);
		expect(res.semanticNearHits[0]).toMatchObject({
			queryText: 'PostgreSQL 18 jsonb indexing',
			source: 'engram_bigram_or_bmu',
			authorizesExecution: false,
			trust: 'low_hint',
			admission: 'HINT_ONLY',
		});
		expect(res.semanticNearHits[1]).toMatchObject({
			queryText: 'PostgreSQL 18 GiST index',
			source: 'semantic_near_candidate',
			score: 0.87,
			authorizesExecution: false,
		});
		expect(res.nearHitAuthorizesExecution).toBe(false);
		expect(res.authorizesExecution).toBe(false);
		expect(res.canonicalAuthority).toBe(false);
		expect(res.writesPerformed).toBe(false);
	});

	it('fails safe with exactHit.matched=false when Redis is unavailable and still keeps near hits non-authorizing', async () => {
		const res = await lookupEngramHistoricalMemoryV1(null, {
			query: 'unseen task query',
			semanticNearCandidates: [{ queryText: 'similar historical query', cosine: 0.92 }],
		});
		expect(res.exactHit.matched).toBe(false);
		expect(res.semanticNearHits).toHaveLength(1);
		expect(res.nearHitAuthorizesExecution).toBe(false);
		expect(res.authorizesExecution).toBe(false);
	});
});
