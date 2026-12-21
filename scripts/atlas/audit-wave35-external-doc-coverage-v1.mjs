import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 15000 });
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  const counts = (await db.query(`SELECT count(*)::text AS chunks,
    count(*) FILTER (WHERE content_embedding IS NULL)::text AS null_embeddings,
    count(*) FILTER (WHERE coalesce(cardinality(symbols),0)=0)::text AS empty_symbols,
    count(*) FILTER (WHERE coalesce(cardinality(api_signatures),0)=0)::text AS empty_api_signatures,
    count(*) FILTER (WHERE coalesce(cardinality(concept_ids),0)=0)::text AS empty_concepts,
    count(*) FILTER (WHERE coalesce(cardinality(domain_tags),0)=0)::text AS empty_domain_tags,
    count(*) FILTER (WHERE start_byte IS NULL OR end_byte IS NULL OR end_byte<=start_byte)::text AS invalid_spans
    FROM public.atlas_external_doc_chunks`)).rows[0];
  await db.query('ROLLBACK');
  console.log(JSON.stringify({ schema: 'atlas.wave35.external-doc-coverage.v1', readOnly: true, counts,
    note: 'Array presence does not verify symbol, entity or ontology correctness. Entity coverage requires a separate owner join.',
    writesPerformed: false, productionAdmission: false }, null, 2));
} finally { await db.end(); }
