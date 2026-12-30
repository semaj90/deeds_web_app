import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	MAX_VECTOR_RESULTS,
	STATUTE_EMBEDDING_RECIPE_V1,
	STATUTE_TEXT_SQL,
	STATUTE_VECTOR_SQL,
	classifyCorpusType,
	opinionCorpusLimitation,
	searchStatuteChunks,
	searchStatuteChunksEg2,
	searchStatuteChunksText,
	STATUTE_EG2_VECTOR_SQL,
	toOrWebSearchQuery,
	validateQueryEmbedding,
	type StatuteQueryable,
} from './statute-search-v1';
import { EG2_CODEBASE_REPRESENTATION_ID, EG2_STORED_MODEL_REVISION } from '$lib/server/retrieval/eg2-codebase-query-v1';

const vec = (n = 768, fill = 0.1) => Array.from({ length: n }, () => fill);
const row = (o: Record<string, unknown> = {}) => ({
	chunk_id: 'c1', chunk_index: 0, content: 'Cal. Civ. Code § 3395\nWhenever an obligation…', similarity: 0.55,
	node_id: 'n1', doc_id: 'd1', node_heading: 'h', citation: 'Cal. Civ. Code § 3395',
	doc_title: 'Civil Code', corpus_type: 'statute', source_confidence: 'high', jurisdiction: 'CA', ...o,
});
const fakeDb = (rows: Record<string, unknown>[]): StatuteQueryable & { query: ReturnType<typeof vi.fn> } => ({ query: vi.fn(async () => ({ rows })) });

describe('embedding recipe contract (REC-15)', () => {
	it('pins the stored-vector recipe and marks embeddinggemma2 incompatible', () => {
		expect(STATUTE_EMBEDDING_RECIPE_V1.model).toBe('embeddinggemma:latest');
		expect(STATUTE_EMBEDDING_RECIPE_V1.dimensions).toBe(768);
		expect(STATUTE_EMBEDDING_RECIPE_V1.incompatible).toContain('embeddinggemma2:q8_0');
		expect(STATUTE_EMBEDDING_RECIPE_V1.metric).toBe('cosine');
	});
	it('accepts a 768-d finite non-zero vector', () => {
		expect(validateQueryEmbedding(vec()).ok).toBe(true);
	});
	it.each([
		['not an array', 'x', 'NOT_AN_ARRAY'],
		['wrong dimensions (384)', vec(384), 'WRONG_DIMENSIONS'],
		['NaN', [...vec(767), Number.NaN], 'NON_FINITE'],
		['zero vector', vec(768, 0), 'ZERO_NORM'],
	])('rejects %s', (_n, v, reason) => {
		const r = validateQueryEmbedding(v);
		expect(r.ok).toBe(false);
		if (r.ok === false) expect(r.reason).toBe(reason);
	});
});

describe('EG2 sidecar search', () => {
	it('pins the same representation and document revision as the EG2 query side', () => {
		expect(STATUTE_EG2_VECTOR_SQL).toContain(`e.representation_id = '${EG2_CODEBASE_REPRESENTATION_ID}'`);
		expect(STATUTE_EG2_VECTOR_SQL).toContain(`e.model_revision = '${EG2_STORED_MODEL_REVISION}'`);
	});
	it('leaves out private uploads, truncated vectors and vectors of changed text', () => {
		expect(STATUTE_EG2_VECTOR_SQL).toContain('d.uploaded_by IS NULL');
		expect(STATUTE_EG2_VECTOR_SQL).toContain('e.input_truncated IS FALSE');
		expect(STATUTE_EG2_VECTOR_SQL).toContain('nn.content_hash = encode(sha256(');
		expect(STATUTE_EG2_VECTOR_SQL).not.toContain('lc.embedding');
	});
	it('takes index candidates before the hash filter so the vector index is used', () => {
		const [candidates, filtered] = STATUTE_EG2_VECTOR_SQL.split('top AS (');
		expect(candidates).toContain('AS MATERIALIZED');
		expect(candidates).toContain(`ORDER BY e.embedding <=> $1::halfvec(768) LIMIT ${MAX_VECTOR_RESULTS})`);
		expect(candidates).not.toContain('sha256(convert_to');
		expect(filtered).toContain('ORDER BY nn.distance LIMIT $2');
	});
	it('clamps the limit and returns cosine hits', async () => {
		const db = fakeDb([row()]);
		const hits = await searchStatuteChunksEg2(db, vec(), 500);
		expect(db.query).toHaveBeenCalledWith(STATUTE_EG2_VECTOR_SQL, [expect.any(String), MAX_VECTOR_RESULTS]);
		expect(hits[0]).toMatchObject({ chunkId: 'c1', scoreKind: 'cosine', sourceType: 'statute' });
	});
	it('refuses a bad query vector before touching the database', async () => {
		const db = fakeDb([]);
		await expect(searchStatuteChunksEg2(db, vec(384), 5)).rejects.toThrow('EG2_QUERY_VECTOR_WRONG_DIMENSIONS');
		expect(db.query).not.toHaveBeenCalled();
	});
});

describe('in-force filter on vector search', () => {
	const rows = [
		row({ chunk_id: 'ended', history: 'Repealed as of January 1, 2020, by its own provisions.' }),
		row({ chunk_id: 'later', history: 'Section operative January 1, 2030.' }),
		row({ chunk_id: 'now1', history: 'Amended by Stats. 2019.' }),
		row({ chunk_id: 'now2' }),
		row({ chunk_id: 'now3' }),
	];
	const asOf = '2026-12-29';
	const ids = (hits: { chunkId: string }[]) => hits.map((h) => h.chunkId);

	it('fetches the whole candidate window, drops text not in force, then applies the limit', async () => {
		const db = fakeDb(rows);
		const hits = await searchStatuteChunksEg2(db, vec(), 2, { inForceOnly: true, asOf });
		expect(db.query).toHaveBeenCalledWith(STATUTE_EG2_VECTOR_SQL, [expect.any(String), MAX_VECTOR_RESULTS]);
		expect(ids(hits)).toEqual(['now1', 'now2']);
		const legacy = await searchStatuteChunks(fakeDb(rows), vec(), 10, { inForceOnly: true, asOf });
		expect(legacy.status === 'OK' && ids(legacy.hits)).toEqual(['now1', 'now2', 'now3']);
	});
	it('leaves callers that did not ask for it unchanged', async () => {
		const db = fakeDb(rows);
		const res = await searchStatuteChunks(db, vec(), 10);
		expect(db.query.mock.calls[0][1][1]).toBe(10);
		expect(res.status === 'OK' && res.hits).toHaveLength(5);
	});
	it('filters keyword search only when asked', async () => {
		const db = fakeDb(rows);
		const filtered = await searchStatuteChunksText(db, 'hearsay exception', 2, { inForceOnly: true, asOf });
		expect(db.query.mock.calls[0][1][1]).toBe(8);
		expect(filtered.status === 'OK' && ids(filtered.hits)).toEqual(['now1', 'now2']);
		const plain = await searchStatuteChunksText(fakeDb(rows), 'hearsay exception', 10);
		expect(plain.status === 'OK' && plain.hits).toHaveLength(5);
	});
	it('reads the history note in every query it filters', () => {
		for (const sql of [STATUTE_VECTOR_SQL, STATUTE_EG2_VECTOR_SQL, STATUTE_TEXT_SQL]) {
			expect(sql).toContain("ln.tags_json->>'history' AS history");
			expect(sql).toContain("ln.tags_json->>'effective_date' AS effective_date");
		}
	});
});

describe('MCP tool legal.search_statutes', () => {
	let workerUp = true;
	afterEach(() => {
		vi.doUnmock('pg');
		vi.doUnmock('$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js');
	});

	type Handler = (args: { query: string; limit: number }) => Promise<{ content: { text: string }[] }>;
	async function callTool(embeddingUp: boolean) {
		workerUp = embeddingUp;
		const db = fakeDb([
			row({ chunk_id: 'ended', history: 'Repealed as of January 1, 2020, by its own provisions.' }),
			row({ chunk_id: 'now1' }),
		]);
		vi.doMock('pg', () => {
			const Pool = class {
				query = db.query;
				end = async () => {};
			};
			return { Pool, default: { Pool } };
		});
		vi.doMock('$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js', () => ({
			EG2_VERIFIED_8094_MANIFEST_SHA256: 'test',
			createEmbeddingGemma2Onnx8094ExecutorV1: () => ({
				embedNative768: async () => {
					if (!workerUp) throw new Error('worker offline');
					return { vector: Float32Array.from(vec()) };
				},
			}),
		}));
		const handlers = new Map<string, Handler>();
		const { registerLegalSkillsTools } = await import('../../../mcp/tools/legal-skills.tool');
		registerLegalSkillsTools({ registerTool: (name: string, _config: unknown, handler: Handler) => handlers.set(name, handler) } as never);
		const out = await handlers.get('legal.search_statutes')!({ query: 'security deposit return', limit: 5 });
		return { sql: String(db.query.mock.calls[0][0]), ...(JSON.parse(out.content[0].text) as { source: string; hits: { chunkId: string }[] }) };
	}

	it.each([
		['EG2 vector', true, 'postgres_pgvector_eg2', STATUTE_EG2_VECTOR_SQL],
		['keyword', false, 'postgres_fts', STATUTE_TEXT_SQL],
	])('leaves out text not in force on the %s path', async (_path, embeddingUp, source, sql) => {
		const res = await callTool(embeddingUp);
		expect(res.source).toBe(source);
		expect(res.sql).toBe(sql);
		expect(res.hits.map((h) => h.chunkId)).toEqual(['now1']);
	});
});

describe('source typing', () => {
	it('never maps statute-corpus rows to judicial_opinion', () => {
		expect(classifyCorpusType('statute')).toBe('statute');
		expect(classifyCorpusType('treatise')).toBe('treatise');
		expect(classifyCorpusType(null)).toBe('unregistered');
		expect(classifyCorpusType('opinion')).toBe('unknown');
		for (const t of ['statute', 'treatise', null, 'opinion']) expect(classifyCorpusType(t as string | null)).not.toBe('judicial_opinion');
	});
	it('opinion limitation is typed, empty, and points at the statute tool', () => {
		const l = opinionCorpusLimitation();
		expect(l.sourceType).toBe('judicial_opinion');
		expect(l.status).toBe('NO_VERIFIED_OPINION_CORPUS');
		expect(l.opinions).toEqual([]);
		expect(l.count).toBe(0);
		expect(l.alternativeTool).toBe('legal.search_statutes');
	});
});

describe('searchStatuteChunks (vector)', () => {
	it('returns citation-bearing, source-typed hits ordered by the database', async () => {
		const db = fakeDb([row(), row({ chunk_id: 'c2', node_id: 'n2', similarity: 0.5, citation: 'Cal. Civ. Code § 3392' })]);
		const res = await searchStatuteChunks(db, vec(), 5);
		expect(res.status).toBe('OK');
		if (res.status !== 'OK') return;
		expect(res.hits.map((h) => h.chunkId)).toEqual(['c1', 'c2']);
		expect(res.hits[0]).toMatchObject({ sourceType: 'statute', citationLabel: 'Cal. Civ. Code § 3395', nodeId: 'n1', documentId: 'd1', scoreKind: 'cosine' });
	});
	it('keeps chunks whose document is not in library_documents (unregistered, not dropped)', async () => {
		const res = await searchStatuteChunks(fakeDb([row({ doc_id: 'x', doc_title: null, corpus_type: null, source_confidence: null, jurisdiction: null })]), vec(), 3);
		expect(res.status === 'OK' && res.hits[0].sourceType).toBe('unregistered');
		expect(STATUTE_VECTOR_SQL).toMatch(/LEFT JOIN library_documents/);
		expect(STATUTE_VECTOR_SQL.match(/JOIN library_documents/g)?.length).toBe(1);
	});
	it('refuses incompatible embeddings without touching the database', async () => {
		const db = fakeDb([row()]);
		const res = await searchStatuteChunks(db, vec(384), 5);
		expect(res).toMatchObject({ status: 'EMBEDDING_INCOMPATIBLE', reason: 'WRONG_DIMENSIONS', hits: [] });
		expect(db.query).not.toHaveBeenCalled();
	});
	it('bounds the limit to the HNSW candidate window and binds a vector literal', async () => {
		const db = fakeDb([]);
		await searchStatuteChunks(db, vec(), 500);
		const [, params] = db.query.mock.calls[0];
		expect(params[1]).toBe(MAX_VECTOR_RESULTS);
		expect(String(params[0]).startsWith('[') && String(params[0]).endsWith(']')).toBe(true);
	});
	it('returns an empty OK result when nothing matches', async () => {
		const res = await searchStatuteChunks(fakeDb([]), vec(), 5);
		expect(res).toMatchObject({ status: 'OK', hits: [] });
	});
});

describe('searchStatuteChunksText (OR full text)', () => {
	it('builds OR semantics instead of AND of every word', () => {
		expect(toOrWebSearchQuery('specific performance of the real property obligation')).toBe('specific or performance or real or property or obligation');
		expect(toOrWebSearchQuery('a an of')).toBe('');
	});
	it('skips the database when the query has no usable terms', async () => {
		const db = fakeDb([row()]);
		const res = await searchStatuteChunksText(db, 'a of', 5);
		expect(res).toMatchObject({ status: 'OK', mode: 'text', hits: [] });
		expect(db.query).not.toHaveBeenCalled();
	});
	it('labels text hits as ts_rank, not cosine', async () => {
		const res = await searchStatuteChunksText(fakeDb([row({ similarity: 0.07 })]), 'specific performance', 5);
		expect(res.status === 'OK' && res.hits[0].scoreKind).toBe('ts_rank');
	});
});

describe('read-only and MCP serialization', () => {
	it('contains only SELECT/WITH statements and no write keywords', () => {
		for (const sql of [STATUTE_VECTOR_SQL, STATUTE_TEXT_SQL]) {
			expect(sql.trimStart()).toMatch(/^(WITH|SELECT)\b/);
			expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE)\b/i);
		}
	});
	it('serializes to JSON for an MCP text content block without loss', async () => {
		const res = await searchStatuteChunks(fakeDb([row()]), vec(), 1);
		const parsed = JSON.parse(JSON.stringify({ source: 'postgres_pgvector', ...res }));
		expect(parsed.hits[0].citationLabel).toBe('Cal. Civ. Code § 3395');
		expect(parsed.recipe.dimensions).toBe(768);
	});
});

describe('searchPublicStatuteChunksText', () => {
	it('excludes private uploads and skips the database when no usable term remains', async () => {
		const { searchPublicStatuteChunksText, PUBLIC_STATUTE_TEXT_SQL } = await import('./statute-search-v1');
		const calls: unknown[][] = [];
		const db = { query: async (_: string, params: unknown[]) => (calls.push(params), { rows: [] }) };
		expect(PUBLIC_STATUTE_TEXT_SQL).toContain('d.uploaded_by IS NULL');
		expect(PUBLIC_STATUTE_TEXT_SQL).toContain("btrim(n.citation_label) <> ''");
		await searchPublicStatuteChunksText(db, 'a an of', 6);
		await searchPublicStatuteChunksText(db, 'security deposit return', 999);
		expect(calls).toEqual([['security or deposit or return', 96]]);
	});

	it('drops sections whose text is not in force and still fills the limit from later candidates', async () => {
		const { searchPublicStatuteChunksText } = await import('./statute-search-v1');
		const db = fakeDb([
			row({ chunk_id: 'ended', history: 'Repealed and added by Stats. 1982, Ch. 466, Sec. 11. Inoperative January 1, 1990, by Stats. 1982.' }),
			row({ chunk_id: 'future', effective_date: '2027-01-01 00:00:00', history: 'Added by Stats. 2026, Ch. 1. Effective January 1, 2027.' }),
			row({ chunk_id: 'live', history: 'Enacted 1872.' }),
			row({ chunk_id: 'also-live', history: null }),
			row({ chunk_id: 'over-limit', history: null }),
		]);
		const hits = await searchPublicStatuteChunksText(db, 'security deposit', 2, '2026-12-27');
		expect(hits.map((h) => h.chunkId)).toEqual(['live', 'also-live']);
	});
});

describe('statuteTextStatus (port of the extractor rule)', () => {
	const ends = 'Amended by Stats. 2025, Ch. 271. Effective January 1, 2026. Inoperative July 1, 2026, by its own provisions. Repealed as of January 1, 2027, by its own provisions.';
	it.each([
		['before an end date', ends, '2026-01-01 00:00:00', '2026-06-30', 'IN_FORCE'],
		['on the end date', ends, '2026-01-01 00:00:00', '2026-07-01', 'ENDED'],
		['before a later operative date', 'Effective January 1, 2025. Operative July 1, 2027.', '2025-01-01', '2026-12-27', 'NOT_YET'],
		['operative again after ending', 'Inoperative January 1, 2020. Operative January 1, 2024.', '2019-01-01', '2026-12-27', 'IN_FORCE'],
		['only a subdivision ends', 'Amended by Stats. 2020. Subdivision (b) inoperative January 1, 2022.', '2021-01-01', '2026-12-27', 'IN_FORCE'],
		['conditional event', 'Conditionally repealed as of January 1, 2020, as provided.', null, '2026-12-27', 'IN_FORCE'],
		['no history or date', null, null, '2026-12-27', 'IN_FORCE'],
	])('%s', async (_name, history, effective, asOf, expected) => {
		const { statuteTextStatus } = await import('./statute-search-v1');
		expect(statuteTextStatus(history, effective, asOf)).toBe(expected);
	});
});
