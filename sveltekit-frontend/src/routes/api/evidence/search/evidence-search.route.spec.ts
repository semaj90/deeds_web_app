// @vitest-environment node
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	execute: vi.fn(),
	embed: vi.fn(),
	lane: vi.fn(),
	authorizedCase: vi.fn(),
	grpc: vi.fn(),
	http: vi.fn(),
	qdrantSearch: vi.fn(),
	strictEmbed: vi.fn(),
}));

vi.mock('$lib/server/db/client', () => ({ db: { execute: mocks.execute } }));
vi.mock('$lib/server/env.server.js', () => ({
	ENV: { OLLAMA_BASE_URL: 'http://127.0.0.1:11434', ATLAS_EMBEDDINGGEMMA2_ONNX_MODEL_DIR: '/model' },
}));
vi.mock('$lib/server/evidence/process-evidence-document-v1.js', () => ({ resolveEvidenceTextEmbeddingLaneV1: mocks.lane }));
vi.mock('$lib/server/evidence/eg2-onnx-worker-client.js', () => ({ embedEvidenceTextViaEg2WorkerV1: mocks.embed }));
vi.mock('$lib/server/evidence/evidence-embedding-producer.js', () => ({ createEvidenceEmbeddingProducer: () => mocks.strictEmbed }));
vi.mock('$lib/server/case-access.js', () => ({ getAuthorizedCase: mocks.authorizedCase }));
vi.mock('$lib/server/grpc/retrieval-client.js', () => ({
	searchEvidenceViaGrpc: mocks.grpc,
	searchEvidenceViaHttp: mocks.http,
}));
vi.mock('$lib/server/vector/qdrant-manager.js', () => ({
	qdrant: { hybridSearch: mocks.qdrantSearch, sectionFilteredSearch: mocks.qdrantSearch },
}));
vi.mock('$lib/server/vector-cache.js', () => ({
	getVectorCache: vi.fn(async () => ({ entry: null, source: null })),
	setVectorCache: vi.fn(async () => undefined),
}));
vi.mock('$lib/server/observability/langfuse.js', () => ({
	traceEmbedding: (_t: string, _m: string, run: () => Promise<number[]>) => run(),
}));
vi.mock('$lib/server/analytics/search-analytics.js', () => ({ recordSearchQuery: vi.fn(), recordChunkHits: vi.fn() }));
vi.mock('$lib/server/production-logger.js', () => ({ productionLogger: {} }));

import { POST } from './+server';

const CASE_ID = '11111111-1111-4111-8111-111111111111';
const vector = Array.from({ length: 768 }, () => 0.01);

function call(body: Record<string, unknown>, userId: string | null = '7') {
	return POST({
		request: new Request('http://localhost/api/evidence/search', { method: 'POST', body: JSON.stringify(body) }),
		locals: userId ? { user: { id: userId } } : {},
	} as never) as Promise<Response>;
}

const statements = () => mocks.execute.mock.calls.map(([q]) => new PgDialect().sqlToQuery(q));
const vectorStatement = () => statements().find((s) => s.sql.includes('evidence_multimodal_vectors'));

beforeEach(() => {
	vi.clearAllMocks();
	mocks.lane.mockReturnValue('embeddinggemma2_onnx');
	mocks.authorizedCase.mockResolvedValue({ id: CASE_ID });
	mocks.embed.mockResolvedValue({
		embedding: vector,
		model: 'eg2@rev:q8',
		preprocessingRevision: 'atlas.embeddinggemma2.text-search-query-q8.v1',
	});
	mocks.execute.mockImplementation(async (q) => {
		const { sql } = new PgDialect().sqlToQuery(q);
		if (!sql.includes('evidence_multimodal_vectors')) return [];
		return [{
			evidence_id: 'ev-1',
			source_locator: { chunkIndex: 2 },
			source_revision: 'sha256:abc',
			metadata: { content: 'blue bicycle', fileName: 'a.txt' },
			score: '0.8',
		}];
	});
});

describe('POST /api/evidence/search, EmbeddingGemma 2 lane', () => {
	it('returns the uploaded chunk, scoped to the actor and to live rows of the same model and recipe', async () => {
		const res = await call({ query: 'bicycle' });
		const body = await res.json();

		expect(res.status).toBe(200);
		expect(body.results[0]).toMatchObject({ evidenceId: 'ev-1', chunkIndex: 2, content: 'blue bicycle' });
		expect(mocks.embed).toHaveBeenCalledWith({ text: 'bicycle', kind: 'query', modelDir: '/model' });
		const statement = vectorStatement()!;
		expect(statement.sql).toContain('e.deleted_at IS NULL');
		expect(statement.sql).toContain('c.assigned_attorney');
		expect(statement.sql).toContain('e.uploaded_by');
		expect(statement.params).toEqual(expect.arrayContaining([
			7, 'eg2@rev:q8', 'evidence_multimodal_semantic_768', 'atlas.embeddinggemma2.text-document-title-none-q8.v1',
		]));
		expect(mocks.qdrantSearch).not.toHaveBeenCalled();
		expect(mocks.strictEmbed).not.toHaveBeenCalled();
	});

	it('carries a token-cap revision suffix over to the document recipe', async () => {
		mocks.embed.mockResolvedValue({
			embedding: vector,
			model: 'eg2@rev:q8',
			preprocessingRevision: 'atlas.embeddinggemma2.text-search-query-q8.v1.t1024',
		});
		await call({ query: 'bicycle' });
		expect(vectorStatement()!.params).toContain('atlas.embeddinggemma2.text-document-title-none-q8.v1.t1024');
	});

	it('limits a case search to that case and never delegates to the external retrieval services', async () => {
		await call({ query: 'bicycle', caseId: CASE_ID });
		const statement = vectorStatement()!;
		expect(statement.sql).toContain('e.case_id = $');
		expect(statement.params).toContain(CASE_ID);
		expect(mocks.grpc).not.toHaveBeenCalled();
		expect(mocks.http).not.toHaveBeenCalled();
		expect(mocks.qdrantSearch).not.toHaveBeenCalled();
	});

	it('denies another actor before embedding or reading anything', async () => {
		mocks.authorizedCase.mockResolvedValue(null);
		const res = await call({ query: 'bicycle', caseId: CASE_ID }, '8');
		expect(res.status).toBe(404);
		expect(mocks.authorizedCase).toHaveBeenCalledWith(CASE_ID, 8);
		expect(mocks.embed).not.toHaveBeenCalled();
		expect(mocks.execute).not.toHaveBeenCalled();
	});

	it('requires a signed-in actor', async () => {
		const res = await call({ query: 'bicycle' }, null);
		expect(res.status).toBe(401);
		expect(mocks.execute).not.toHaveBeenCalled();
	});

	it('returns no evidence data when the query cannot be embedded', async () => {
		mocks.embed.mockRejectedValue(new Error('model missing'));
		const res = await call({ query: 'bicycle' });
		expect(res.status).toBe(500);
		expect(await res.json()).toEqual({ error: 'Failed to generate query embedding' });
		expect(mocks.execute).not.toHaveBeenCalled();
		expect(mocks.strictEmbed).not.toHaveBeenCalled();
	});

	it('keeps the strict lane on evidence_vectors and never queries it with an EG2 vector', async () => {
		mocks.lane.mockReturnValue('semantic_768_v1');
		mocks.strictEmbed.mockResolvedValue({ vector });
		await call({ query: 'bicycle' });
		expect(statements().some((s) => s.sql.includes('FROM evidence_vectors'))).toBe(true);
		expect(vectorStatement()).toBeUndefined();
		expect(mocks.embed).not.toHaveBeenCalled();
	});

	it('gives one semantic vote to a chunk that both pgvector and Qdrant return', async () => {
		mocks.lane.mockReturnValue('semantic_768_v1');
		mocks.strictEmbed.mockResolvedValue({ vector });
		mocks.execute.mockImplementation(async (q) => {
			const { sql } = new PgDialect().sqlToQuery(q);
			if (!sql.includes('FROM evidence_vectors')) return [];
			return [{ evidence_id: 'ev-1', chunk_index: 2, content: 'blue bicycle', metadata: {}, score: '0.8' }];
		});
		mocks.qdrantSearch.mockResolvedValue({
			results: [{ score: 0.8, payload: { evidence_id: 'ev-1', chunk_index: 2, content_preview: 'blue bicycle' } }],
		});

		const body = await (await call({ query: 'bicycle', caseId: CASE_ID })).json();

		expect(mocks.qdrantSearch).toHaveBeenCalledTimes(1);
		expect(body.results).toHaveLength(1);
		expect(body.results[0].metadata.rrfScore).toBeCloseTo(1 / 61, 10);
	});
});
