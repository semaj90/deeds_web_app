import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis:5000, statement_timeout:60000 });
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
try {
  await db.connect(); await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const tables = ['atlas_observation_feature_rows','atlas_feature_snapshots','retrieval_provenance',
    'packet_binary_registry','atlas_packet_identity_registry_v1','atlas_packet_chunk_lineage',
    'atlas_packets','codebase_chunk_index','atlas_workspace_source_bindings'];
  const cols = (await db.query(`SELECT table_name,column_name,udt_name,is_nullable,column_default
    FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[])
    ORDER BY table_name,ordinal_position`,[tables])).rows;
  const indexes = (await db.query(`SELECT tablename,indexname,indexdef FROM pg_indexes
    WHERE schemaname='public' AND tablename=ANY($1::text[]) ORDER BY tablename,indexname`,[tables])).rows;
  const indexUsage = (await db.query(`SELECT s.relname AS table_name,s.indexrelname AS index_name,
    s.idx_scan::text,s.idx_tup_read::text,s.idx_tup_fetch::text,i.indisvalid,i.indisready
    FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid=s.indexrelid
    WHERE s.schemaname='public' AND s.relname=ANY($1::text[])
    ORDER BY s.relname,s.indexrelname`, [tables])).rows;
  const constraints = (await db.query(`SELECT c.relname AS table_name,k.conname,pg_get_constraintdef(k.oid) AS definition
    FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,k.conname`,[tables])).rows;
  const plan = (await db.query(`EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
    SELECT * FROM public.atlas_observation_feature_rows WHERE packet_key=$1 LIMIT 1`,['__atlas_nonexistent_probe__'])).rows;
  const wanted = ['query_sha256','query_vector_sha256','feature_abi_revision','feature_mask_u16','ordinal_epoch',
    'ordinal_map_sha256','feature_values','feature_provenance'];
  const present = new Set(cols.filter(c=>c.table_name==='atlas_observation_feature_rows').map(c=>c.column_name));
  const featureCoverage = (await db.query(`SELECT count(*)::text AS total,
    count(*) FILTER (WHERE query_sha256 IS NOT NULL)::text AS query_bound,
    count(*) FILTER (WHERE feature_mask_u16 IS NOT NULL)::text AS masked
    FROM public.atlas_observation_feature_rows`)).rows[0];
  // A logical manifest field may already be stored in the existing JSONB owner.
  // Measure that before recommending duplicate scalar columns. The status is
  // intentionally not treated as admission: the current span producer marks
  // these observations BYTE_MATCH_NOT_ADMITTED / sourceAuthority NOT_VERIFIED.
  const structuralJsonbCoverage = (await db.query(`SELECT count(*)::text AS total,
    count(*) FILTER (WHERE jsonb_typeof(metadata->'source_span')='object')::text AS source_span_objects,
    count(*) FILTER (WHERE jsonb_typeof(metadata->'source_span'->'startByte')='number'
      AND jsonb_typeof(metadata->'source_span'->'endByte')='number')::text AS numeric_span_pairs,
    count(*) FILTER (WHERE jsonb_typeof(metadata->'source_span'->'startByte')='number'
      AND jsonb_typeof(metadata->'source_span'->'endByte')='number'
      AND (metadata->'source_span'->>'startByte')::numeric >= 0
      AND (metadata->'source_span'->>'endByte')::numeric > (metadata->'source_span'->>'startByte')::numeric)::text AS ordered_span_pairs,
    count(*) FILTER (WHERE jsonb_typeof(metadata->'source_span'->'startByte')='number'
      AND jsonb_typeof(metadata->'source_span'->'endByte')='number'
      AND (metadata->'source_span'->>'endByte')::numeric - (metadata->'source_span'->>'startByte')::numeric = octet_length(content))::text AS span_length_matches_content,
    count(*) FILTER (WHERE metadata->'source_span'->>'sourceSpanDigest' ~ '^sha256:[0-9a-f]{64}$')::text AS span_digest_well_formed,
    count(*) FILTER (WHERE metadata->'source_span'->>'sourceRef'=source_ref)::text AS source_ref_matches,
    count(*) FILTER (WHERE metadata->'source_span'->>'sourceRevision'=source_revision)::text AS source_revision_matches,
    count(*) FILTER (WHERE metadata->'source_span'->>'method' IN ('EXACT_PRODUCER_BYTE_RANGE','UNIQUE_EXACT_CONTENT_MATCH'))::text AS exact_method_claims,
    count(*) FILTER (WHERE metadata->'source_span'->>'status'='BYTE_MATCH_NOT_ADMITTED'
      AND metadata->'source_span'->>'sourceAuthority'='NOT_VERIFIED'
      AND metadata->'source_span'->'evidenceAdmitted'='false'::jsonb)::text AS explicitly_unadmitted,
    count(*) FILTER (WHERE metadata ? 'tokenizer_revision' OR metadata ? 'tokenizerRevision'
      OR metadata->'source_span' ? 'tokenizerRevision')::text AS tokenizer_revision_keys,
    count(*) FILTER (WHERE metadata ? 'extraction_recipe_revision' OR metadata ? 'extractionRecipeRevision'
      OR metadata->'source_span' ? 'extractionRecipeRevision')::text AS extraction_recipe_revision_keys
    FROM public.codebase_chunk_index`)).rows[0];
  const migrationPath = 'sveltekit-frontend/drizzle/manual/20261222_atlas_observation_query_features_v1.sql';
  const migration = { path: migrationPath, sha256: sha(readFileSync(migrationPath)),
    catalogColumnsPresent: wanted.every(name => present.has(name)),
    catalogConstraintPresent: constraints.some(c => c.table_name === 'atlas_observation_feature_rows'
      && c.conname === 'atlas_observation_query_features_v1_check'),
    exactMigrationExecutionProven: false };
  const paths = ['.tmp/review/wave35-feature-observations-proposed-up.sql','.tmp/review/wave35-feature-observations-proposed-down.sql'];
  console.log(JSON.stringify({schema:'atlas.wave35-schema-gaps.v1', mode:'READ_ONLY', columns:cols,indexes,constraints,
    indexUsage, featureCoverage, structuralJsonbCoverage, migration, queryFeatureOwner:'atlas_observation_feature_rows',missingColumns:wanted.filter(x=>!present.has(x)),
    explain:plan, proposals:paths.map(path=>({path,sha256:sha(readFileSync(path))})),
    limitations:['Query-scoped rows need a distinct feature_revision and verified producer contract before use.',
      'Catalog inspection does not apply migrations or establish feature availability.'],
    writesPerformed:false,productionAdmission:false},null,2));
  await db.query('ROLLBACK');
} finally { await db.end(); }
