-- EG2 TRT-RTX: what halfvec storage costs. Exact top-10 on halfvec `embedding` vs exact top-10 on
-- `embedding_fp32`, same rows, 100 stored document vectors as queries (md5 order), self excluded. Read-only.
-- Run: docker exec -i legal-ai-postgres psql -U legal_admin -d legal_ai_db -X -v ON_ERROR_STOP=1 < this-file
-- Tie-aware: a halfvec result is a hit when its FP32 distance <= the FP32 10th distance + 1e-6.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '900s';
SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
DO $$
DECLARE
  nq constant int := 100;
  ids uuid[]; hq halfvec(768)[]; fq vector(768)[]; top uuid[]; kth float8; hits int;
  rec float8[] := '{}'; i int; rows_n bigint;
BEGIN
  SELECT count(*) INTO rows_n FROM public.codebase_chunk_eg2_embeddings
    WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND embedding_fp32 IS NOT NULL;
  SELECT array_agg(source_id ORDER BY o), array_agg(embedding ORDER BY o), array_agg(embedding_fp32 ORDER BY o)
    INTO ids, hq, fq FROM (
      SELECT source_id, embedding, embedding_fp32, md5(source_id::text) AS o
      FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND embedding_fp32 IS NOT NULL
      ORDER BY md5(source_id::text) LIMIT nq) s;
  FOR i IN 1..nq LOOP
    SELECT (array_agg(x.d ORDER BY x.d))[10] INTO kth FROM (
      SELECT embedding_fp32 <=> fq[i] AS d FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND embedding_fp32 IS NOT NULL AND source_id <> ids[i]
      ORDER BY d LIMIT 10) x;
    SELECT array_agg(x.source_id) INTO top FROM (
      SELECT source_id FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND embedding_fp32 IS NOT NULL AND source_id <> ids[i]
      ORDER BY embedding <=> hq[i] LIMIT 10) x;
    SELECT count(*) INTO hits FROM public.codebase_chunk_eg2_embeddings
      WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND source_id = ANY(top)
        AND embedding_fp32 <=> fq[i] <= kth + 1e-6;
    rec := rec || (hits::float8 / 10);
  END LOOP;
  RAISE NOTICE 'rows=% queries=% halfvec_vs_fp32_recall@10=% min=% queries_below_1=%', rows_n, nq,
    (SELECT round(avg(v)::numeric, 4) FROM unnest(rec) v),
    (SELECT round(min(v)::numeric, 2) FROM unnest(rec) v),
    (SELECT count(*) FROM unnest(rec) v WHERE v < 1);
END $$;
ROLLBACK;
