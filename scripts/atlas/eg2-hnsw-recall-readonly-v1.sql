-- EG2 TRT-RTX: HNSW recall@10 against exact cosine on rows that have source_revision. Read-only.
-- Run: docker exec -i legal-ai-postgres psql -U legal_admin -d legal_ai_db -X -v ON_ERROR_STOP=1 < this-file
-- Queries are 200 stored DOCUMENT vectors (md5 order, deterministic), self-hit excluded: index recall only,
-- not query-side retrieval quality. Truth is exact cosine on the stored halfvec, not embedding_fp32.
-- Tie-aware: a returned row is a hit when its distance <= the exact 10th distance + 1e-6.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '900s';
DO $$
DECLARE
  nq constant int := 200;
  k constant int := 10;
  -- the representation literal must stay in the text so the partial index can match
  q text := 'SELECT e.source_id, (e.embedding <=> $1) AS d
             FROM public.codebase_chunk_eg2_embeddings e
             JOIN public.codebase_chunk_index c ON c.id = e.source_id
             WHERE e.representation_id = ''semantic_768_eg2_trt_rtx_v1''
               AND c.source_revision IS NOT NULL AND e.source_id <> $2
             ORDER BY e.embedding <=> $1 LIMIT 10';
  arms text[] := ARRAY['40:off','100:off','200:off','100:relaxed_order'];
  arm text; ids uuid[]; vecs halfvec(768)[]; kth float8[] := '{}';
  i int; j int; t0 timestamptz; ms float8; lat float8[]; rec float8[]; short int;
  d float8[]; plan json; eligible bigint;
BEGIN
  SELECT count(*) INTO eligible FROM public.codebase_chunk_eg2_embeddings e
    JOIN public.codebase_chunk_index c ON c.id = e.source_id
    WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND c.source_revision IS NOT NULL;
  SELECT array_agg(s.source_id ORDER BY s.o), array_agg(s.embedding ORDER BY s.o) INTO ids, vecs FROM (
    SELECT e.source_id, e.embedding, md5(e.source_id::text) AS o
    FROM public.codebase_chunk_eg2_embeddings e
    JOIN public.codebase_chunk_index c ON c.id = e.source_id
    WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND c.source_revision IS NOT NULL
    ORDER BY md5(e.source_id::text) LIMIT nq) s;

  -- exact arm: no index access
  PERFORM set_config('enable_indexscan', 'off', true);
  PERFORM set_config('enable_bitmapscan', 'off', true);
  lat := '{}';
  FOR i IN 1..nq LOOP
    t0 := clock_timestamp();
    EXECUTE 'SELECT array_agg(x.d ORDER BY x.d) FROM (' || q || ') x' INTO d USING vecs[i], ids[i];
    lat := lat || (extract(epoch FROM clock_timestamp() - t0) * 1000)::float8;
    kth := kth || d[k];
  END LOOP;
  RAISE NOTICE 'eligible=% queries=% k=%', eligible, nq, k;
  RAISE NOTICE 'exact p50_ms=% p95_ms=%',
    (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY v)::numeric, 1) FROM unnest(lat) v),
    (SELECT round(percentile_cont(0.95) WITHIN GROUP (ORDER BY v)::numeric, 1) FROM unnest(lat) v);

  -- HNSW arms: forbid the sequential and sort paths, then verify the index is really in the plan
  PERFORM set_config('enable_indexscan', 'on', true);
  PERFORM set_config('enable_seqscan', 'off', true);
  PERFORM set_config('enable_sort', 'off', true);
  FOREACH arm IN ARRAY arms LOOP
    PERFORM set_config('hnsw.ef_search', split_part(arm, ':', 1), true);
    PERFORM set_config('hnsw.iterative_scan', split_part(arm, ':', 2), true);
    EXECUTE 'EXPLAIN (FORMAT JSON) ' || q INTO plan USING vecs[1], ids[1];
    IF position('codebase_chunk_eg2_trt_rtx_v1_hnsw' IN plan::text) = 0 THEN
      RAISE EXCEPTION 'HNSW index not used for arm %: %', arm, plan::text;
    END IF;
    lat := '{}'; rec := '{}'; short := 0;
    FOR i IN 1..nq LOOP
      t0 := clock_timestamp();
      EXECUTE 'SELECT coalesce(array_agg(x.d), ''{}'') FROM (' || q || ') x' INTO d USING vecs[i], ids[i];
      ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
      lat := lat || ms;
      IF cardinality(d) < k THEN short := short + 1; END IF;
      j := (SELECT count(*) FROM unnest(d) v WHERE v <= kth[i] + 1e-6);
      rec := rec || (least(j, k)::float8 / k);
    END LOOP;
    RAISE NOTICE 'hnsw ef=% iterative=% recall@10=% min=% queries_below_1=% short_results=% p50_ms=% p95_ms=%',
      split_part(arm, ':', 1), split_part(arm, ':', 2),
      (SELECT round(avg(v)::numeric, 4) FROM unnest(rec) v),
      (SELECT round(min(v)::numeric, 2) FROM unnest(rec) v),
      (SELECT count(*) FROM unnest(rec) v WHERE v < 1),
      short,
      (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY v)::numeric, 1) FROM unnest(lat) v),
      (SELECT round(percentile_cont(0.95) WITHIN GROUP (ORDER BY v)::numeric, 1) FROM unnest(lat) v);
  END LOOP;
END $$;
ROLLBACK;
