# ParadeDB 0.25.1 + pgvector 0.8.3 Pure-PG18 RRF Cheat Sheet

> **Status:** Reference & Scratch/Read-Only Query Guide (`canonicalAuthority: false`).  
> **Live Verified PG18 Extensions:** `pg_search 0.25.1`, `vector 0.8.3`, `pg_trgm 1.6`.  
> **Authority Rule:** `SearchRuntime` (`FusionCoreV1`) remains the **single cross-lane RRF fusion owner** in production (one logical lane = one vote). Never dedup chunks by `source_ref` alone — join by `source_id` / `packet_key` / `content_hash`.

---

## 1. Pure-PostgreSQL RRF Equation (No Qdrant Required)

For any candidate chunk $d$ appearing in lexical BM25 (`pg_search 0.25.1`) and/or dense vector (`pgvector 0.8.3` `halfvec(768)`) lanes:

$$\text{RRF}(d) = \frac{w_{\text{bm25}}}{k + \text{rank}_{\text{bm25}}(d)} + \frac{w_{\text{vec}}}{k + \text{rank}_{\text{vec}}(d)}$$

- Standard smoothing constant: **$k = 60$**
- Equal-weight baseline: $w_{\text{bm25}} = 1.0$, $w_{\text{vec}} = 1.0$ (boost $w_{\text{bm25}}$ when exact symbols/error codes matter)
- Missing lane score: keep `bm25_score` or `cosine_sim` explicitly **`NULL`** (`m_i = 0`); do **not** impute missing cosine similarity from PageRank or cluster IDs.

---

## 2. Parallel PG18 Hybrid Query Pattern (`pg_search 0.25.1` + `halfvec(768)`)

```sql
-- Run inside a transaction when using SET LOCAL
SET LOCAL hnsw.iterative_scan = 'relaxed_order';

WITH bm25 AS (
  SELECT
    source_id,
    paradedb.score(source_id) AS bm25_score,
    ROW_NUMBER() OVER (ORDER BY paradedb.score(source_id) DESC) AS rrf_rank
  FROM public.codebase_chunk_index
  WHERE content @@@ $1  -- ParadeDB pg_search 0.25.1 query
  LIMIT 50
),
dense AS (
  SELECT
    source_id,
    1.0 - (embedding <=> $2::halfvec(768)) AS cosine_sim,
    ROW_NUMBER() OVER (ORDER BY embedding <=> $2::halfvec(768) ASC) AS rrf_rank
  FROM public.codebase_chunk_eg2_embeddings
  WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
    AND domain IS NOT NULL
  ORDER BY embedding <=> $2::halfvec(768) ASC
  LIMIT 50
)
SELECT
  COALESCE(b.source_id, d.source_id) AS source_id,
  b.bm25_score,
  d.cosine_sim,
  COALESCE(1.0 / (60 + b.rrf_rank), 0.0)
    + COALESCE(1.0 / (60 + d.rrf_rank), 0.0) AS rrf_score
FROM bm25 b
FULL OUTER JOIN dense d USING (source_id)
ORDER BY rrf_score DESC
LIMIT 20;
```

> **Note:** Pass `$2::halfvec(768)` as a bound parameter (not a CTE) so PostgreSQL uses the partial HNSW index `codebase_chunk_eg2_trt_rtx_v1_hnsw` (`0.343 ms` measured with `relaxed_order` vs. `202.945 ms` cold default).

---

## 3. PG18 Corpus Query Master List (Read-Only Diagnostics)

| Check | SQL (`BEGIN READ ONLY`) |
|---|---|
| **Extensions** | `SELECT extname, extversion FROM pg_extension WHERE extname IN ('pg_search','vector','pg_trgm') ORDER BY extname;` |
| **EG2 Row Counts & Truncation** | `SELECT representation_id, model_revision, COUNT(*)::int AS total_rows, COUNT(*) FILTER (WHERE input_truncated IS TRUE)::int AS truncated_rows, COUNT(*) FILTER (WHERE input_sha256 IS NULL)::int AS missing_input_hashes FROM public.codebase_chunk_eg2_embeddings GROUP BY representation_id, model_revision;` |
| **EG2 Indexes** | `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'codebase_chunk_eg2_embeddings' ORDER BY indexname;` |
| **Identity Dedup Check** | Always join/dedup chunks by `(symbol_version_id -> packet_key -> content_hash -> source_id)`, **never** `source_ref` alone (multiple chunks share one `source_ref`). |

---

## 4. `E11` / `RF6` Alignment Notes

- **Canonical PG18 Dense Owner:** `public.codebase_chunk_eg2_embeddings` (`semantic_768_eg2_trt_rtx_v1`, partial HNSW `codebase_chunk_eg2_trt_rtx_v1_hnsw`, `15,404` rows) + `codebase_chunk_index.content_embedding_768`.
- **Unified Orchestrator (`RF6`):** `unified-orchestrator.ts` (`combineRRFLanes`) must delegate to `FusionCoreV1` with revision-qualified canonical identity (`content_hash` / `packet_key`) rather than plain `Map<string, hits>`.
