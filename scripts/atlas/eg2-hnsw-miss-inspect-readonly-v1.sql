-- EG2-ALIGN-03: why some queries miss exact neighbours. Read-only; same 200 queries as eg2-hnsw-recall-readonly-v1.sql.
-- Run: docker exec -i legal-ai-postgres psql -U legal_admin -d legal_ai_db -X -v ON_ERROR_STOP=1 < this-file
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '900s';
DO $$
DECLARE
  q text := 'SELECT e.source_id, (e.embedding <=> $1) AS d
             FROM public.codebase_chunk_eg2_embeddings e
             JOIN public.codebase_chunk_index c ON c.id = e.source_id
             WHERE e.representation_id = ''semantic_768_eg2_trt_rtx_v1''
               AND c.source_revision IS NOT NULL AND e.source_id <> $2
             ORDER BY e.embedding <=> $1 LIMIT 10';
  w text;
  ids uuid[]; vecs halfvec(768)[];
  eids uuid[]; ed float8[]; hids uuid[]; hd float8[]; kth float8;
  i int; m int; hit int; miss uuid[]; v halfvec(768); dups int; maxdup int; qdups int;
  arm text; res text; plan json; h40 int; h200 int;
BEGIN
  w := 'SELECT array_agg(x.source_id ORDER BY x.d), array_agg(x.d ORDER BY x.d) FROM (' || q || ') x';
  SELECT array_agg(s.source_id ORDER BY s.o), array_agg(s.embedding ORDER BY s.o) INTO ids, vecs FROM (
    SELECT e.source_id, e.embedding, md5(e.source_id::text) AS o
    FROM public.codebase_chunk_eg2_embeddings e
    JOIN public.codebase_chunk_index c ON c.id = e.source_id
    WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND c.source_revision IS NOT NULL
    ORDER BY md5(e.source_id::text) LIMIT 200) s;

  FOR i IN 1..200 LOOP
    -- approximate at ef 40 and 200
    PERFORM set_config('enable_indexscan','on',true), set_config('enable_seqscan','off',true),
            set_config('enable_sort','off',true), set_config('hnsw.iterative_scan','off',true);
    IF i = 1 THEN
      EXECUTE 'EXPLAIN (FORMAT JSON) ' || q INTO plan USING vecs[1], ids[1];
      IF position('codebase_chunk_eg2_trt_rtx_v1_hnsw' IN plan::text) = 0 THEN
        RAISE EXCEPTION 'HNSW index not used: %', plan::text; END IF;
    END IF;
    -- exact truth
    PERFORM set_config('enable_indexscan','off',true), set_config('enable_bitmapscan','off',true),
            set_config('enable_seqscan','on',true), set_config('enable_sort','on',true);
    EXECUTE w INTO eids, ed USING vecs[i], ids[i];
    kth := ed[10];
    PERFORM set_config('enable_indexscan','on',true), set_config('enable_seqscan','off',true),
            set_config('enable_sort','off',true);
    PERFORM set_config('hnsw.ef_search','40',true);
    EXECUTE w INTO hids, hd USING vecs[i], ids[i];
    h40 := least(10, (SELECT count(*) FROM unnest(hd) x WHERE x <= kth + 1e-6));
    PERFORM set_config('hnsw.ef_search','200',true);
    EXECUTE w INTO hids, hd USING vecs[i], ids[i];
    h200 := least(10, (SELECT count(*) FROM unnest(hd) x WHERE x <= kth + 1e-6));
    CONTINUE WHEN h200 = 10 AND h40 > 0;

    miss := ARRAY(SELECT u.id FROM unnest(eids, ed) u(id, d)
                  WHERE NOT (u.id = ANY(coalesce(hids,'{}'))));
    res := '';
    FOREACH arm IN ARRAY ARRAY['400:off','1000:off','1000:strict_order'] LOOP
      PERFORM set_config('hnsw.ef_search', split_part(arm,':',1), true),
              set_config('hnsw.iterative_scan', split_part(arm,':',2), true);
      EXECUTE w INTO hids, hd USING vecs[i], ids[i];
      res := res || ' ' || arm || '=' || least(10, (SELECT count(*) FROM unnest(hd) x WHERE x <= kth + 1e-6));
    END LOOP;

    -- exact-duplicate cluster sizes (exact scan) for the query and up to 3 missed neighbours
    PERFORM set_config('enable_indexscan','off',true), set_config('enable_seqscan','on',true),
            set_config('enable_sort','on',true);
    SELECT count(*) INTO qdups FROM public.codebase_chunk_eg2_embeddings e
      WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND (e.embedding <=> vecs[i]) <= 1e-6;
    maxdup := 0;
    FOR m IN 1..least(3, coalesce(cardinality(miss),0)) LOOP
      SELECT e.embedding INTO v FROM public.codebase_chunk_eg2_embeddings e
        WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND e.source_id = miss[m];
      SELECT count(*) INTO dups FROM public.codebase_chunk_eg2_embeddings e
        WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND (e.embedding <=> v) <= 1e-6;
      maxdup := greatest(maxdup, dups);
    END LOOP;
    RAISE NOTICE 'q=% hit40=% hit200=% d1=% d10=% query_copies=% missed_copies_max=% |%',
      i, h40, h200, round(ed[1]::numeric,5), round(kth::numeric,5), qdups, maxdup, res;
  END LOOP;
END $$;
ROLLBACK;
