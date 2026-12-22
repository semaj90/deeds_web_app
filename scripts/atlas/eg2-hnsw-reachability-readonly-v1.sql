-- EG2-ALIGN-03: for the queries that still miss at ef_search 200, can HNSW find each missed row
-- when searched with that row's own vector (ef_search 1000)? Read-only.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '600s';
DO $$
DECLARE
  q text := 'SELECT e.source_id, (e.embedding <=> $1) AS d
             FROM public.codebase_chunk_eg2_embeddings e
             JOIN public.codebase_chunk_index c ON c.id = e.source_id
             WHERE e.representation_id = ''semantic_768_eg2_trt_rtx_v1''
               AND c.source_revision IS NOT NULL AND e.source_id <> $2
             ORDER BY e.embedding <=> $1 LIMIT 10';
  w text; ids uuid[]; vecs halfvec(768)[]; eids uuid[]; hids uuid[]; own uuid[]; v halfvec(768);
  i int; m uuid; missed int; self_found int; total int := 0; total_found int := 0;
BEGIN
  w := 'SELECT array_agg(x.source_id) FROM (' || q || ') x';
  SELECT array_agg(s.source_id ORDER BY s.o), array_agg(s.embedding ORDER BY s.o) INTO ids, vecs FROM (
    SELECT e.source_id, e.embedding, md5(e.source_id::text) AS o
    FROM public.codebase_chunk_eg2_embeddings e
    JOIN public.codebase_chunk_index c ON c.id = e.source_id
    WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND c.source_revision IS NOT NULL
    ORDER BY md5(e.source_id::text) LIMIT 200) s;
  PERFORM set_config('hnsw.iterative_scan','off',true);
  FOREACH i IN ARRAY ARRAY[7,9,12,22,24,44,80,86,133,138,175,178] LOOP
    PERFORM set_config('enable_indexscan','off',true), set_config('enable_bitmapscan','off',true),
            set_config('enable_seqscan','on',true), set_config('enable_sort','on',true);
    EXECUTE w INTO eids USING vecs[i], ids[i];
    PERFORM set_config('enable_indexscan','on',true), set_config('enable_seqscan','off',true),
            set_config('enable_sort','off',true), set_config('hnsw.ef_search','200',true);
    EXECUTE w INTO hids USING vecs[i], ids[i];
    missed := 0; self_found := 0;
    PERFORM set_config('hnsw.ef_search','1000',true);
    FOREACH m IN ARRAY eids LOOP
      CONTINUE WHEN m = ANY(hids);
      missed := missed + 1;
      SELECT e.embedding INTO v FROM public.codebase_chunk_eg2_embeddings e
        WHERE e.representation_id = 'semantic_768_eg2_trt_rtx_v1' AND e.source_id = m;
      EXECUTE w INTO own USING v, '00000000-0000-0000-0000-000000000000'::uuid;
      IF m = ANY(own) THEN self_found := self_found + 1; END IF;
    END LOOP;
    total := total + missed; total_found := total_found + self_found;
    RAISE NOTICE 'q=% missed=% found_by_own_vector=%', i, missed, self_found;
  END LOOP;
  RAISE NOTICE 'total missed=% found_by_own_vector=%', total, total_found;
END $$;
ROLLBACK;
