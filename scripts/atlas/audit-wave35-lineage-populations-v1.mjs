import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 30000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const counts = (await db.query(`SELECT
    (SELECT count(*)::text FROM public.atlas_packet_chunk_lineage) AS lineage_rows,
    (SELECT count(*)::text FROM public.atlas_packets p WHERE NOT EXISTS
       (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)) AS packets_without_membership,
    (SELECT count(*)::text FROM public.atlas_packets p WHERE p.workspace_revision_key IS NULL) AS packets_without_workspace_key,
    (SELECT count(*)::text FROM public.codebase_chunk_index c WHERE c.source_revision IS NULL) AS chunks_without_source_revision,
    (SELECT count(*)::text FROM public.atlas_symbol_registry WHERE language IS NULL OR btrim(language)='') AS symbols_without_language,
    (SELECT count(*)::text FROM public.atlas_external_doc_chunks WHERE content_embedding IS NULL) AS external_chunks_null_embedding
  `)).rows[0];
  const overlap = (await db.query(`WITH p AS MATERIALIZED (
    SELECT packet_key, source_ref, source_revision, workspace_revision_key,
      NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key) AS no_membership
    FROM public.atlas_packets p
  ) SELECT count(*)::text AS packets,
    count(*) FILTER (WHERE no_membership)::text AS no_membership,
    count(*) FILTER (WHERE workspace_revision_key IS NULL)::text AS no_workspace,
    count(*) FILTER (WHERE no_membership AND workspace_revision_key IS NULL)::text AS intersection
    FROM p`)).rows[0];
  const triggers = (await db.query(`SELECT c.relname AS table_name,t.tgname,
    pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal
    AND c.relname IN ('atlas_packets','atlas_packet_chunk_lineage','codebase_chunk_index','atlas_projection_outbox')
    ORDER BY c.relname,t.tgname`)).rows;
  console.log(JSON.stringify({schema:'atlas.wave35-lineage-populations.v1', mode:'READ_ONLY', counts, overlap, triggers,
    note:'Counts use the stated predicates; missing membership and missing workspace are not equivalent to historical repair cohorts.',
    writesPerformed:false, productionAdmission:false}, null, 2));
  await db.query('ROLLBACK');
} finally { await db.end(); }
