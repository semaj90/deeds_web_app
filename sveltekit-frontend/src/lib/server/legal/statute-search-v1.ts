/**
 * Statute / legal-chunk retrieval over PostgreSQL (canonical truth): `legal_chunks` (768-d pgvector HNSW + tsv)
 * joined to `legal_nodes` (citation) and, optionally, `library_documents` (corpus type).
 *
 * Single owner for this SQL: used by POST /api/statutes/search and the TRACE `legal.search_statutes` tool.
 * Read-only: every statement here is a SELECT/WITH. No Qdrant, no writes.
 *
 * Source typing (REC-16): the corpus is California statutory text (library_documents.corpus_type in
 * {statute, treatise}). Nothing here may be presented as a judicial opinion; opinion tools must return
 * `opinionCorpusLimitation()` when no verified opinion corpus exists.
 */

/** Embedding recipe of the stored `legal_chunks.embedding` vectors, measured 2026-10-29 (REC-15). */
export const STATUTE_EMBEDDING_RECIPE_V1 = Object.freeze({
	schema: 'atlas.legal-chunk-embedding-recipe.v1',
	model: 'embeddinggemma:latest',
	modelDigestPrefix: '82f094e4c0e19bc4', // Ollama /api/tags digest observed 2026-10-29; re-pin if the model is re-pulled
	dimensions: 768,
	queryInput: 'raw query text, no task prefix',
	documentInput: 'raw chunk_text (citation_label + newline + body), no task prefix',
	metric: 'cosine',
	pgOperator: '<=>',
	evidence: 'REC-15: 20/20 sampled chunks re-embed to cosine 1.0000 vs stored vectors',
	compatibleTwins: ['embeddinggemma-cpu:latest'],
	incompatible: ['embeddinggemma2:q8_0'], // mean cosine -0.03 vs stored vectors: a different vector space
});

/** pgvector HNSW returns at most hnsw.ef_search (default 40) candidates unless iterative scan is enabled. */
export const MAX_VECTOR_RESULTS = 40;

/** Case-scoped lexical discovery. Passage text is resolved by the library citation verifier. */
export async function searchCaseLinkedAuthorityChunksV1(
	db: StatuteQueryable, input: { caseId: string; actorId: number; jurisdiction: string; question: string },
): Promise<Array<{ chunkId: string; score: number }>> {
	const { rows } = await db.query(
		`WITH q AS (SELECT websearch_to_tsquery('english', $1) AS tsq)
		SELECT lc.id::text AS chunk_id, ts_rank_cd(lc.tsv, q.tsq, 32) AS score
		FROM legal_chunks lc
		JOIN legal_nodes ln ON ln.id = lc.legal_node_id
		JOIN library_documents ld ON ld.id = ln.document_id
		JOIN library_document_versions ldv
		  ON ldv.id = ln.version_id AND ldv.document_id = ld.id
		 AND ldv.source_hash = ld.source_hash AND ldv.is_current IS TRUE
		JOIN jurisdictions j ON j.id = ld.jurisdiction_id
		CROSS JOIN q
		WHERE lc.tsv @@ q.tsq AND j.code = $2 AND ld.is_official IS TRUE
		  AND ld.corpus_type IN ('statute', 'case', 'constitution', 'regulation')
		  AND lc.parser_revision IS NOT NULL AND lc.char_offset_unit = 'utf16_code_units'
		  AND ld.source_hash ~ '^[a-fA-F0-9]{64}$'
		  AND (ld.uploaded_by IS NULL OR ld.uploaded_by = $3::integer)
		  AND EXISTS (SELECT 1 FROM case_library_links cl WHERE cl.document_id = ld.id AND cl.case_id = $4::uuid
			AND (cl.node_id IS NULL OR cl.node_id = ln.id))
		ORDER BY score DESC, lc.id
		LIMIT 24`,
		[toOrWebSearchQuery(input.question), input.jurisdiction, input.actorId, input.caseId],
	);
	return rows.map((row) => ({ chunkId: String(row.chunk_id), score: Number(row.score) }));
}

export async function listCaseAuthorityJurisdictionsV1(db: StatuteQueryable, caseId: string, actorId: number) {
	const { rows } = await db.query(
		`SELECT DISTINCT j.code, j.name
		FROM case_library_links cl
		JOIN library_documents ld ON ld.id = cl.document_id
		JOIN jurisdictions j ON j.id = ld.jurisdiction_id
		WHERE cl.case_id = $1::uuid AND ld.is_official IS TRUE
		  AND ld.corpus_type IN ('statute', 'case', 'constitution', 'regulation')
		  AND (ld.uploaded_by IS NULL OR ld.uploaded_by = $2::integer)
		ORDER BY j.code LIMIT 100`, [caseId, actorId],
	);
	return rows.map((row) => ({ code: String(row.code), name: String(row.name) }));
}

/** Return case-linked excerpts that contain the citation text of an indexed inbound edge. */
export async function searchCaseLinkedCitingChunksV1(
	db: StatuteQueryable, input: { caseId: string; actorId: number; jurisdiction: string; targetChunkId: string; targetRevision: string },
): Promise<Array<{ chunkId: string; score: number; citationText: string }>> {
	const { rows } = await db.query(
		`SELECT citing.id::text AS chunk_id, max(coalesce(edge.confidence, 0)) AS score,
		   min(trim(edge.citation_text)) AS citation_text
		 FROM legal_chunks target
		 JOIN legal_nodes target_node ON target_node.id = target.legal_node_id AND target_node.version_id = $2::uuid
		 JOIN legal_citations edge ON edge.to_node_id = target_node.id
		 JOIN legal_nodes ln ON ln.id = edge.from_node_id AND ln.id <> target_node.id
		 JOIN legal_chunks citing ON citing.legal_node_id = ln.id
		 JOIN library_documents ld ON ld.id = ln.document_id
		 JOIN library_document_versions ldv ON ldv.id = ln.version_id AND ldv.document_id = ld.id
		  AND ldv.source_hash = ld.source_hash AND ldv.is_current IS TRUE
		 JOIN jurisdictions j ON j.id = ld.jurisdiction_id
		 WHERE target.id = $1::uuid AND j.code = $3 AND ld.is_official IS TRUE
		  AND ld.corpus_type IN ('statute', 'case', 'constitution', 'regulation')
		  AND citing.parser_revision IS NOT NULL AND citing.char_offset_unit = 'utf16_code_units'
		  AND (ld.uploaded_by IS NULL OR ld.uploaded_by = $4::integer)
		  AND EXISTS (SELECT 1 FROM case_library_links cl WHERE cl.document_id = ld.id AND cl.case_id = $5::uuid
		   AND (cl.node_id IS NULL OR cl.node_id = ln.id))
		  AND position(lower(nullif(trim(edge.citation_text), '')) in lower(citing.chunk_text)) > 0
		 GROUP BY citing.id ORDER BY score DESC, citing.id LIMIT 24`,
		[input.targetChunkId, input.targetRevision, input.jurisdiction, input.actorId, input.caseId],
	);
	return rows.map((row) => ({ chunkId: String(row.chunk_id), score: Number(row.score), citationText: String(row.citation_text) }));
}

export type CorpusSourceType = 'statute' | 'constitution' | 'treatise' | 'unregistered' | 'unknown';
export type LegalSourceType = CorpusSourceType | 'case' | 'judicial_opinion';

export function classifyCorpusType(corpusType: string | null | undefined): CorpusSourceType {
	if (corpusType == null || corpusType === '') return 'unregistered';
	if (corpusType === 'statute') return 'statute';
	if (corpusType === 'constitution') return 'constitution';
	if (corpusType === 'treatise') return 'treatise';
	return 'unknown';
}

export type EmbeddingCheck = { ok: true; vector: number[] } | { ok: false; reason: 'NOT_AN_ARRAY' | 'WRONG_DIMENSIONS' | 'NON_FINITE' | 'ZERO_NORM'; got?: number };

/** Reject vectors that cannot be in the stored 768-d space (wrong size, NaN, zero). Does not prove the model. */
export function validateQueryEmbedding(v: unknown): EmbeddingCheck {
	if (!Array.isArray(v)) return { ok: false, reason: 'NOT_AN_ARRAY' };
	if (v.length !== STATUTE_EMBEDDING_RECIPE_V1.dimensions) return { ok: false, reason: 'WRONG_DIMENSIONS', got: v.length };
	let norm = 0;
	for (const x of v) {
		if (typeof x !== 'number' || !Number.isFinite(x)) return { ok: false, reason: 'NON_FINITE' };
		norm += x * x;
	}
	if (norm === 0) return { ok: false, reason: 'ZERO_NORM' };
	return { ok: true, vector: v as number[] };
}

/** "a or b or c" for websearch_to_tsquery: OR semantics instead of plainto_tsquery's AND of every word. */
export function toOrWebSearchQuery(text: string, maxTerms = 12): string {
	const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were', 'has', 'have', 'not']);
	const seen = new Set<string>();
	for (const m of text.toLowerCase().matchAll(/[a-z0-9]{3,}/g)) {
		if (!stop.has(m[0])) seen.add(m[0]);
		if (seen.size >= maxTerms) break;
	}
	return [...seen].join(' or ');
}

/** True only for models that produce vectors in the stored `legal_chunks.embedding` space. */
export function isStatuteEmbeddingModel(model: string | null | undefined): boolean {
	return model === STATUTE_EMBEDDING_RECIPE_V1.model
		|| STATUTE_EMBEDDING_RECIPE_V1.compatibleTwins.some((twin) => twin === model);
}

/** Query vector from an embedding-client result, or null when its model or shape does not match the stored vectors. */
export function statuteQueryVectorOrNull(result: { model: string; vectors: number[][] } | null | undefined): number[] | null {
	if (!result || !isStatuteEmbeddingModel(result.model)) return null;
	const check = validateQueryEmbedding(result.vectors[0]);
	return check.ok ? check.vector : null;
}

const MAX_BM25_TERMS = 12;

const BM25_COMMON_WORDS = new Set(
	('an and are as at be but by can could do does for from had has have how if in into is it its me my not of on or our ' +
		'should so some someone than that the their them then there these they this to was we were what when where which who ' +
		'why will with without would you your').split(' '),
);

/**
 * Safe ParadeDB term query against idx_legal_chunks_pgsearch_bm25 (strips operators and quotes).
 * A chunk matches any of the words, not all of them; BM25 ranks chunks with more and rarer words higher.
 * Common words are dropped unless the query has nothing else.
 */
export function buildLegalChunkBm25Query(raw: string): string | null {
	const terms = [...new Set(String(raw ?? '').toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length >= 2))];
	const meaningful = terms.filter((t) => !BM25_COMMON_WORDS.has(t));
	const used = (meaningful.length > 0 ? meaningful : terms).slice(0, MAX_BM25_TERMS);
	return used.length > 0 ? used.map((t) => `chunk_text:${t}`).join(' OR ') : null;
}

export interface StatuteHit {
	sourceType: CorpusSourceType;
	chunkId: string;
	nodeId: string;
	documentId: string | null;
	documentTitle: string | null;
	heading: string | null;
	citationLabel: string | null;
	jurisdiction: string | null;
	sourceConfidence: string | null;
	chunkIndex: number;
	snippet: string;
	score: number;
	scoreKind: 'cosine' | 'ts_rank';
}

export interface StatuteQueryable {
	query(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const JOIN_COLUMNS = `ln.id AS node_id, ln.document_id AS doc_id, ln.heading AS node_heading, ln.citation_label AS citation,
       ld.title AS doc_title, ld.corpus_type AS corpus_type, ld.source_confidence AS source_confidence, j.code AS jurisdiction`;
// LEFT JOIN library_documents: 9,628 chunks (Cal. Penal Code) have no library_documents row and an INNER JOIN hid them all.
const JOINS = `JOIN legal_nodes ln ON ln.id = top.legal_node_id
       LEFT JOIN library_documents ld ON ld.id = ln.document_id
       LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id`;

export const STATUTE_VECTOR_SQL = `WITH top AS (
  SELECT lc.id, lc.legal_node_id, lc.chunk_index, lc.chunk_text, 1 - (lc.embedding <=> $1::vector) AS similarity
  FROM legal_chunks lc WHERE lc.embedding IS NOT NULL
  ORDER BY lc.embedding <=> $1::vector LIMIT $2)
SELECT top.id AS chunk_id, top.chunk_index, top.chunk_text AS content, top.similarity, ${JOIN_COLUMNS},
       ln.tags_json->>'history' AS history, ln.tags_json->>'effective_date' AS effective_date
FROM top ${JOINS} ORDER BY top.similarity DESC`;

export const STATUTE_TEXT_SQL = `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS tsq),
top AS (
  SELECT lc.id, lc.legal_node_id, lc.chunk_index, lc.chunk_text, ts_rank(lc.tsv, q.tsq) AS similarity
  FROM legal_chunks lc CROSS JOIN q
  JOIN legal_nodes n ON n.id = lc.legal_node_id
  LEFT JOIN library_documents d ON d.id = n.document_id
  WHERE lc.tsv @@ q.tsq AND d.uploaded_by IS NULL AND btrim(n.citation_label) <> ''
  ORDER BY similarity DESC LIMIT $2)
SELECT top.id AS chunk_id, top.chunk_index, top.chunk_text AS content, top.similarity, ${JOIN_COLUMNS},
       ln.tags_json->>'history' AS history, ln.tags_json->>'effective_date' AS effective_date
FROM top ${JOINS} ORDER BY top.similarity DESC`;

function toHit(r: Record<string, unknown>, scoreKind: StatuteHit['scoreKind']): StatuteHit {
	const s = (x: unknown) => (x == null ? null : String(x));
	return {
		sourceType: classifyCorpusType(s(r.corpus_type)),
		chunkId: String(r.chunk_id),
		nodeId: String(r.node_id),
		documentId: s(r.doc_id),
		documentTitle: s(r.doc_title),
		heading: s(r.node_heading),
		citationLabel: s(r.citation),
		jurisdiction: s(r.jurisdiction),
		sourceConfidence: s(r.source_confidence),
		chunkIndex: Number(r.chunk_index),
		snippet: String(r.content ?? ''),
		score: Number(r.similarity ?? 0),
		scoreKind,
	};
}

export type StatuteSearchResult =
	| { status: 'OK'; mode: 'vector' | 'text'; hits: StatuteHit[]; recipe: typeof STATUTE_EMBEDDING_RECIPE_V1 }
	| { status: 'EMBEDDING_INCOMPATIBLE'; reason: string; hits: [] };

/** `inForceOnly` leaves out text that is not in force on `asOf` (default: today in California). */
export interface StatuteSearchOptions {
	inForceOnly?: boolean;
	asOf?: string;
}

function inForceRows(rows: Record<string, unknown>[], asOf: string): Record<string, unknown>[] {
	const s = (x: unknown) => (x == null ? null : String(x));
	return rows.filter((r) => statuteTextStatus(s(r.history), s(r.effective_date), asOf) === 'IN_FORCE');
}

/** When filtering, the whole candidate window is fetched so dropped rows can be replaced by the next nearest. */
async function vectorHits(db: StatuteQueryable, sql: string, vector: number[], limit: number, options: StatuteSearchOptions): Promise<StatuteHit[]> {
	const wanted = Math.max(1, Math.min(MAX_VECTOR_RESULTS, Math.trunc(limit)));
	const res = await db.query(sql, [`[${vector.join(',')}]`, options.inForceOnly ? MAX_VECTOR_RESULTS : wanted]);
	const rows = options.inForceOnly ? inForceRows(res.rows, options.asOf ?? californiaToday()) : res.rows;
	return rows.slice(0, wanted).map((r) => toHit(r, 'cosine'));
}

export async function searchStatuteChunks(
	db: StatuteQueryable, embedding: unknown, limit: number, options: StatuteSearchOptions = {},
): Promise<StatuteSearchResult> {
	const check = validateQueryEmbedding(embedding);
	if (check.ok === false) return { status: 'EMBEDDING_INCOMPATIBLE', reason: check.reason, hits: [] };
	const hits = await vectorHits(db, STATUTE_VECTOR_SQL, check.vector, limit, options);
	return { status: 'OK', mode: 'vector', hits, recipe: STATUTE_EMBEDDING_RECIPE_V1 };
}

export async function searchStatuteChunksText(
	db: StatuteQueryable, text: string, limit: number, options: StatuteSearchOptions = {},
): Promise<StatuteSearchResult> {
	const q = toOrWebSearchQuery(text);
	if (!q) return { status: 'OK', mode: 'text', hits: [], recipe: STATUTE_EMBEDDING_RECIPE_V1 };
	const wanted = Math.max(1, Math.min(100, Math.trunc(limit)));
	const res = await db.query(STATUTE_TEXT_SQL, [q, options.inForceOnly ? wanted * IN_FORCE_OVERFETCH : wanted]);
	const rows = options.inForceOnly ? inForceRows(res.rows, options.asOf ?? californiaToday()) : res.rows;
	return { status: 'OK', mode: 'text', hits: rows.slice(0, wanted).map((r) => toHit(r, 'ts_rank')), recipe: STATUTE_EMBEDDING_RECIPE_V1 };
}

export const STATUTE_EG2_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

/** EG2 query vector from the :8094 worker whose identity was checked against the stored vectors, or null. */
export async function embedStatuteQueryEg2V1(query: string): Promise<number[] | null> {
	try {
		const { EG2_VERIFIED_8094_MANIFEST_SHA256, createEmbeddingGemma2Onnx8094ExecutorV1 } = await import(
			'$lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.js'
		);
		const { encodeRetrievalQuery } = await import('$lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js');
		const signal = AbortSignal.timeout(8000);
		const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
			artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
			fetchImpl: (url, init) => fetch(url, { ...init, signal }),
		});
		const embedded = await executor.embedNative768(encodeRetrievalQuery(query).formattedText);
		return Array.from(embedded.vector);
	} catch (err) {
		console.warn('[statute-search] EG2 query embedding failed:', err);
		return null;
	}
}

/**
 * Vector search over the EmbeddingGemma 2 sidecar. A different vector space from `legal_chunks.embedding`:
 * pass only an EG2 `task: search result | query:` vector. Representation and revision are literals so the
 * partial HNSW index can be used. Privately uploaded documents and vectors whose source text changed are left out.
 *
 * Two steps on purpose: with the text-hash filter in the same step as the ordering, PostgreSQL scanned the whole
 * table. `nn` takes the 40 nearest from the index (40 = MAX_VECTOR_RESULTS and pgvector's default ef_search),
 * then filtering happens, so a request near 40 can return fewer rows if any candidate is filtered out.
 */
export const STATUTE_EG2_VECTOR_SQL = `WITH nn AS MATERIALIZED (
  SELECT e.chunk_id, e.content_hash, e.embedding <=> $1::halfvec(768) AS distance
  FROM legal_chunks_eg2_embeddings e
  WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1'
    AND e.model_revision = 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd'
    AND e.input_truncated IS FALSE
  ORDER BY e.embedding <=> $1::halfvec(768) LIMIT 40),
top AS (
  SELECT lc.id, lc.legal_node_id, lc.chunk_index, lc.chunk_text, 1 - nn.distance AS similarity
  FROM nn
  JOIN legal_chunks lc ON lc.id = nn.chunk_id
  JOIN legal_nodes n ON n.id = lc.legal_node_id
  LEFT JOIN library_documents d ON d.id = n.document_id
  WHERE d.uploaded_by IS NULL
    AND nn.content_hash = encode(sha256(convert_to(btrim(lc.chunk_text, E' \\t\\r\\n'), 'UTF8')), 'hex')
  ORDER BY nn.distance LIMIT $2)
SELECT top.id AS chunk_id, top.chunk_index, top.chunk_text AS content, top.similarity, ${JOIN_COLUMNS},
       ln.tags_json->>'history' AS history, ln.tags_json->>'effective_date' AS effective_date
FROM top ${JOINS} ORDER BY top.similarity DESC`;

export async function searchStatuteChunksEg2(
	db: StatuteQueryable, embedding: unknown, limit: number, options: StatuteSearchOptions = {},
): Promise<StatuteHit[]> {
	const check = validateQueryEmbedding(embedding);
	if (check.ok === false) throw new Error(`EG2_QUERY_VECTOR_${check.reason}`);
	return vectorHits(db, STATUTE_EG2_VECTOR_SQL, check.vector, limit, options);
}

export type StatuteTextStatus = 'IN_FORCE' | 'NOT_YET' | 'ENDED';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const HISTORY_EVENT = /\b(conditionally\s+)?(inoperative|repealed|operative)(?:\s+(?:on|as|of|or|after))*\s+(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})/gi;
const SENTENCE_END = /\.\s+(?=[A-Z])/g;
const PART_SUBJECT = /^\s*(subds?\.|subdivisions?\b|paragraphs?\b)/i;

/**
 * Whether a section's stored text is in force on `asOf` (YYYY-MM-DD), read from its history note.
 * Port of `version_status` in scripts/ingest/extract-ca-codes-pubinfo.py; change both together.
 * "Conditionally ..." events and events about one subdivision are ignored.
 */
export function statuteTextStatus(history: string | null | undefined, effectiveDate: string | null | undefined, asOf: string): StatuteTextStatus {
	const note = (history ?? '').split(/\s+/).filter(Boolean).join(' ');
	const starts: string[] = [];
	const ends: string[] = [];
	for (const event of note.matchAll(HISTORY_EVENT)) {
		const before = note.slice(0, event.index);
		const boundary = [...before.matchAll(SENTENCE_END)].at(-1);
		const sentenceStart = boundary ? boundary.index + boundary[0].length : 0;
		const [, conditionally, word, month, day, year] = event;
		if (conditionally || PART_SUBJECT.test(before.slice(sentenceStart))) continue;
		const date = `${year}-${String(MONTHS.indexOf(month.toLowerCase()) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`;
		(word.toLowerCase() === 'operative' ? starts : ends).push(date);
	}
	const effective = effectiveDate?.slice(0, 10) ?? '';
	if (!starts.length) starts.push(effective || '0000-00-00');
	const start = starts.filter((date) => date <= asOf).sort().at(-1);
	if (start === undefined) return 'NOT_YET';
	// An end date stands unless the note states a later operative date.
	const ended = ends.some((date) => date <= asOf && date >= start)
		|| (ends.length > 0 && ends.every((date) => date <= asOf) && start === effective);
	return ended ? 'ENDED' : 'IN_FORCE';
}

/** Today's date in California, as YYYY-MM-DD. */
function californiaToday(): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
}

/** Candidates fetched per returned section, so dropping text that is not in force still leaves enough hits. */
const IN_FORCE_OVERFETCH = 4;

/** Keyword search over documents nobody uploaded privately, one hit per cited section. Needs no query embedding. */
export const PUBLIC_STATUTE_TEXT_SQL = `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS tsq),
best AS (
  SELECT DISTINCT ON (lc.legal_node_id) lc.id, lc.legal_node_id, lc.chunk_index, lc.chunk_text,
         ts_rank_cd(lc.tsv, q.tsq, 32) AS similarity
  FROM legal_chunks lc CROSS JOIN q
  JOIN legal_nodes n ON n.id = lc.legal_node_id
  LEFT JOIN library_documents d ON d.id = n.document_id
  WHERE lc.tsv @@ q.tsq AND d.uploaded_by IS NULL AND btrim(n.citation_label) <> ''
  ORDER BY lc.legal_node_id, similarity DESC),
top AS (SELECT * FROM best ORDER BY similarity DESC, id LIMIT $2)
SELECT top.id AS chunk_id, top.chunk_index, top.chunk_text AS content, top.similarity, ${JOIN_COLUMNS},
       ln.tags_json->>'history' AS history, ln.tags_json->>'effective_date' AS effective_date
FROM top ${JOINS} ORDER BY top.similarity DESC, top.id`;

/** Sections whose stored text is not in force on `asOf` are left out, so fewer than `limit` hits can come back. */
export async function searchPublicStatuteChunksText(
	db: StatuteQueryable, text: string, limit: number, asOf: string = californiaToday(),
): Promise<StatuteHit[]> {
	const q = toOrWebSearchQuery(text);
	if (!q) return [];
	const wanted = Math.max(1, Math.min(24, Math.trunc(limit)));
	const res = await db.query(PUBLIC_STATUTE_TEXT_SQL, [q, wanted * IN_FORCE_OVERFETCH]);
	return inForceRows(res.rows, asOf)
		.slice(0, wanted)
		.map((r) => toHit(r, 'ts_rank'));
}

/** Typed response for opinion tools when no verified judicial-opinion corpus exists. Never substitute statutes. */
export function opinionCorpusLimitation() {
	return {
		sourceType: 'judicial_opinion' as const,
		status: 'NO_VERIFIED_OPINION_CORPUS' as const,
		opinions: [] as unknown[],
		count: 0,
		limitation:
			'No admitted judicial-opinion corpus: legal_precedents is empty and the Qdrant legal_documents collection holds a handful of non-opinion points. California code sections are statutes, not opinions.',
		alternativeTool: 'legal.search_statutes',
	};
}
