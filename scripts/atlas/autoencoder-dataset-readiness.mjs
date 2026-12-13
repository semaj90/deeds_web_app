#!/usr/bin/env node

/**
 * Review-only EG2 Candidate Inventory for Autoencoder / QLoRA Readiness
 *
 * Inspects candidate packet/chunk records for later review. Exports are explicitly
 * training-ineligible until source admission, labels, and leakage-safe splits are proven.
 * Candidate fields include:
 *   - Input embeddings (768-dim from the pinned EG2 representation)
 *   - Domain/ontology labels (from domain_class + feature_id)
 *   - Topology coordinates (from SOM + KMeans + PageRank)
 *   - Canonical feature vectors (from ast_symbols + lexical_features + entities)
 *
 * NOT for training:
 *   - qdrant_point_id (retrieval bridge only)
 *   - packet_key (identity, not feature)
 *   - mmap offsets (runtime cache, not data)
 *
 * Output:
 *   - .ndjson files (one JSON object per line for streaming)
 *   - .parquet for arrow compatibility
 *   - metadata.json with schema + coverage stats
 *
 * Usage:
 *   node scripts/atlas/autoencoder-dataset-readiness.mjs --dry-run --analyze
 *   node scripts/atlas/autoencoder-dataset-readiness.mjs --prepare --limit=10000 --format=ndjson
 *   node scripts/atlas/autoencoder-dataset-readiness.mjs --export --format=parquet --destination=/path/to/export
 */

import pg from 'pg';
import { config } from 'dotenv';
import { resolve } from 'path';
import { writeFileSync, mkdirSync, appendFileSync } from 'fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { classifyFeatureEligibility } from './lib/feature-eligibility-v1.mjs';
import { classifyEg2Fp32Reference, EG2_FP32_COLUMN } from './lib/eg2-fp32-reference-contract-v1.mjs';

config({ path: resolve('.', '.env') });

const env = loadRepoEnv(process.env);
const POSTGRES_URL = resolveDatabaseUrl(env);
const pgPool = new pg.Pool({ connectionString: POSTGRES_URL });
const EG2_REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';

const ANALYZE = process.argv.includes('--analyze');
const PREPARE = process.argv.includes('--prepare');
const EXPORT = process.argv.includes('--export');
const DRY_RUN = process.argv.includes('--dry-run') || (!PREPARE && !EXPORT);
const LIMIT = parseInt(process.argv.find(arg => arg.startsWith('--limit='))?.split('=')[1] || '58365');
const FORMAT = process.argv.find(arg => arg.startsWith('--format='))?.split('=')[1] || 'ndjson';
const DESTINATION = process.argv.find(arg => arg.startsWith('--destination='))?.split('=')[1] || resolve('.', 'scripts', 'atlas', 'export');

console.log('╔════════════════════════════════════════════════════════════════╗');
console.log('║  Autoencoder Dataset Readiness + QLoRA Export                 ║');
console.log('║  Prepare training data for 768→256→128→64 AE + adapter tuning ║');
console.log(`║  Mode: ${DRY_RUN ? 'ANALYZE'.padEnd(54) : (PREPARE ? 'PREPARE' : 'EXPORT').padEnd(54)}║`);
console.log(`║  Limit: ${LIMIT.toString().padEnd(58)}║`);
console.log('╚════════════════════════════════════════════════════════════════╝\n');

// Read-only. Same contract as python/train_latent_autoencoder.py: a qualified FP32 reference
// column is required; the halfvec `embedding` column is never accepted as FP32 provenance.
async function probeFp32Reference() {
  const db = (await pgPool.query('SELECT current_database() AS db')).rows[0].db;
  const columns = (await pgPool.query(
    `SELECT a.attname AS column_name,
            format_type(a.atttypid, a.atttypmod) AS format_type,
            pg_get_expr(d.adbin, d.adrelid) AS column_default,
            CASE WHEN a.attgenerated <> '' THEN pg_get_expr(d.adbin, d.adrelid) END AS generation_expression
       FROM pg_attribute a
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = 'public.codebase_chunk_eg2_embeddings'::regclass
        AND a.attnum > 0 AND NOT a.attisdropped`,
  )).rows;
  const registryRow = (await pgPool.query(
    'SELECT upstream_revision FROM atlas_representations WHERE representation_id = $1',
    [EG2_REPRESENTATION_ID],
  )).rows[0] ?? null;

  let rowStats = null;
  if (columns.some((c) => c.column_name === EG2_FP32_COLUMN)) {
    const r = (await pgPool.query(
      `SELECT COUNT(*)::int AS representation_rows,
              COUNT(e.${EG2_FP32_COLUMN})::int AS fp32_non_null,
              COALESCE(array_agg(DISTINCT e.model_revision), '{}') AS revisions,
              COUNT(*) FILTER (WHERE NOT (c.source_ref <> ''
                AND c.source_revision ~ '^sha256:[a-f0-9]{64}$'
                AND c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
                AND e.content_hash IS NOT DISTINCT FROM c.content_hash))::int AS stale
         FROM codebase_chunk_eg2_embeddings e
         LEFT JOIN codebase_chunk_index c ON c.id = e.source_id
        WHERE e.representation_id = $1`,
      [EG2_REPRESENTATION_ID],
    )).rows[0];
    rowStats = {
      representationRows: r.representation_rows,
      fp32NonNull: r.fp32_non_null,
      distinctModelRevisions: r.revisions,
      staleBindingRows: r.stale,
    };
  }
  return { database: db, ...classifyEg2Fp32Reference({ database: db, columns, rowStats, registryRow }) };
}

async function analyzeDataset() {
  const fp32 = await probeFp32Reference();
  console.log(`FP32 reference: ${fp32.verdict}${fp32.reasons.length ? ` (${fp32.reasons.join('; ')})` : ''}`);
  console.log('  The halfvec `embedding` column below is review-only input, not FP32 provenance.\n');

  console.log('📊 Step 1: Coverage Analysis\n');

  const stats = {};

  // Check canonical identity coverage
  const identityRes = await pgPool.query(`
    SELECT
      COUNT(*) as total,
      COUNT(CASE WHEN packet_key IS NOT NULL THEN 1 END) as has_packet_key,
      COUNT(CASE WHEN feature_id IS NOT NULL THEN 1 END) as has_feature_id,
      COUNT(CASE WHEN domain_class IS NOT NULL THEN 1 END) as has_domain_class,
      COUNT(CASE WHEN tree_node_id IS NOT NULL THEN 1 END) as has_tree_node,
      COUNT(CASE WHEN concept_ids IS NOT NULL AND array_length(concept_ids, 1) > 0 THEN 1 END) as has_concepts
    FROM atlas_packets
  `);
  stats.identity = identityRes.rows[0];

  // Check topology coverage
  const topologyRes = await pgPool.query(`
    SELECT
      COUNT(*) as total,
      COUNT(CASE WHEN som_row IS NOT NULL THEN 1 END) as has_som,
      COUNT(CASE WHEN page_rank_score IS NOT NULL THEN 1 END) as has_pagerank,
      COUNT(CASE WHEN community_id IS NOT NULL THEN 1 END) as has_community,
      COUNT(CASE WHEN k_core IS NOT NULL THEN 1 END) as has_kcore
    FROM atlas_packets
  `);
  stats.topology = topologyRes.rows[0];

  // Check feature coverage
  const featuresRes = await pgPool.query(`
    SELECT
      COUNT(*) as total,
      COUNT(CASE WHEN ast_symbols IS NOT NULL AND array_length(ast_symbols, 1) > 0 THEN 1 END) as has_ast,
      COUNT(CASE WHEN lexical_features IS NOT NULL AND array_length(lexical_features, 1) > 0 THEN 1 END) as has_lexical,
      COUNT(CASE WHEN entities IS NOT NULL AND array_length(entities, 1) > 0 THEN 1 END) as has_entities,
      COUNT(CASE WHEN used_concepts IS NOT NULL AND array_length(used_concepts, 1) > 0 THEN 1 END) as has_used_concepts
    FROM atlas_packet_features
  `);
  stats.features = featuresRes.rows[0];

  // Feature-ELIGIBLE coverage (2026-09-13): the raw `has_ast` ratio above measures
  // ast_symbols against the FULL atlas_packets population, most of which is binary
  // assets, compiler build output, or data dumps that have no AST/symbol concept at
  // all -- see openspec/changes/parent-atlas-neural-prefill-encoder/tasks.md's "80%
  // threshold likely mis-scoped" finding. classifyFeatureEligibility() (canonical,
  // shared with scripts/atlas/backfill-ast-symbols.mjs's extraction dispatch) answers
  // "can this file type meaningfully carry ast_symbols at all?" per source_ref, so
  // the denominator here only counts files that genuinely could/should have symbols.
  const eligibilityRows = await pgPool.query(`
    SELECT ap.source_ref, apf.ast_symbols
    FROM atlas_packets ap
    JOIN atlas_packet_features apf ON apf.packet_key = ap.packet_key
  `);
  let eligibleTotal = 0;
  let eligibleHasAst = 0;
  for (const row of eligibilityRows.rows) {
    const classification = classifyFeatureEligibility(row.source_ref);
    if (!classification.eligible) continue;
    eligibleTotal += 1;
    if (Array.isArray(row.ast_symbols) && row.ast_symbols.length > 0) eligibleHasAst += 1;
  }
  stats.featuresEligible = { total: eligibleTotal, has_ast: eligibleHasAst };

  // Count the target EG2 recipe only. Historical packet/chunk embedding columns belong to
  // separate lanes and must not be labeled as EG2 training inputs.
  const embeddingRes = await pgPool.query(`
    SELECT
      COUNT(c.id)::bigint AS total,
      COUNT(DISTINCT e.source_id)::bigint AS has_embedding,
      COUNT(DISTINCT e.source_id) FILTER (
        WHERE c.source_ref IS NOT NULL AND c.source_ref <> ''
          AND c.source_revision ~ '^sha256:[a-f0-9]{64}$'
          AND c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
          AND e.model_revision IS NOT NULL AND btrim(e.model_revision) <> ''
          AND e.input_sha256 ~ '^[a-f0-9]{64}$'
          AND e.input_truncated IS FALSE
      )::bigint AS lineage_shaped_rows,
      COUNT(DISTINCT e.model_revision)::bigint AS model_revision_count
    FROM codebase_chunk_index c
    LEFT JOIN codebase_chunk_eg2_embeddings e
      ON e.source_id = c.id AND e.representation_id = $1
  `, [EG2_REPRESENTATION_ID]);
  stats.embeddings = embeddingRes.rows[0];

  console.log('Identity Coverage:');
  Object.entries(stats.identity).forEach(([key, val]) => {
    if (key !== 'total') {
      const pct = ((val / stats.identity.total) * 100).toFixed(1);
      console.log(`  ${key}: ${val} (${pct}%)`);
    }
  });
  console.log();

  console.log('Topology Coverage:');
  Object.entries(stats.topology).forEach(([key, val]) => {
    if (key !== 'total') {
      const pct = ((val / stats.topology.total) * 100).toFixed(1);
      console.log(`  ${key}: ${val} (${pct}%)`);
    }
  });
  console.log();

  console.log('Feature Coverage:');
  Object.entries(stats.features).forEach(([key, val]) => {
    if (key !== 'total') {
      const pct = stats.features.total > 0 ? ((val / stats.features.total) * 100).toFixed(1) : '0.0';
      console.log(`  ${key}: ${val} (${pct}%)`);
    }
  });
  console.log();

  console.log('Embedding Coverage:');
  Object.entries(stats.embeddings).forEach(([key, val]) => {
    if (key !== 'total') {
      const pct = ((val / stats.embeddings.total) * 100).toFixed(1);
      console.log(`  ${key}: ${val} (${pct}%)`);
    }
  });
  console.log();

  console.log('Review-only data coverage (not training readiness):\n');
  const featureCoverage = stats.features.has_ast || 0;
  const topologyCoverage = stats.topology.has_som || 0;
  const embeddingCoverage = stats.embeddings.has_embedding || 0;
  const eligibleCoveragePct = stats.featuresEligible.total > 0
    ? ((stats.featuresEligible.has_ast / stats.featuresEligible.total) * 100).toFixed(1)
    : '0.0';

  console.log(`Training remains blocked until source authority and reviewed labels are admitted.
  - Feature coverage ≥ 80% (raw, all packets: ${((featureCoverage / stats.features.total) * 100).toFixed(1)}%)
  - Feature coverage ≥ 80% (eligible packets only -- ${stats.featuresEligible.total}/${stats.features.total} carry a defined symbol concept: ${eligibleCoveragePct}%)
  - Topology coverage ≥ 50% (current: ${((topologyCoverage / stats.topology.total) * 100).toFixed(1)}%)
  - EG2 embedding coverage ≥ 70% (current: ${((embeddingCoverage / stats.embeddings.total) * 100).toFixed(1)}%)
  - Revision/digest-shaped EG2 rows: ${stats.embeddings.lineage_shaped_rows}
`);

  return stats;
}

async function prepareDataset() {
  console.log('💾 Step 1: Fetch training vectors\n');

  const query = `
    SELECT
      ap.packet_key,
      ap.feature_id,
      ap.domain_class,
      ap.tree_node_id,
      ap.concept_ids,
      ap.som_row,
      ap.som_col,
      ap.page_rank_score,
      ap.community_id,
      c.id::text AS source_id,
      c.chunk_id AS canonical_chunk_id,
      c.source_ref,
      c.source_revision,
      c.workspace_revision,
      e.representation_id,
      e.model_revision,
      e.input_sha256,
      e.input_truncated,
      e.embedding AS eg2_embedding,
      apf.ast_symbols,
      apf.lexical_features,
      apf.entities,
      apf.used_concepts
    FROM atlas_packets ap
    JOIN atlas_packet_chunk_lineage l
      ON l.packet_key = ap.packet_key
      AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER')
      AND l.revision_status = 'PROVEN'
    JOIN codebase_chunk_index c
      ON c.id = l.chunk_row_id
      AND c.chunk_id = l.canonical_chunk_id
      AND c.source_ref = l.source_ref
      AND c.source_revision = l.source_revision
    JOIN codebase_chunk_eg2_embeddings e
      ON e.source_id = c.id
      AND e.representation_id = $2
    LEFT JOIN atlas_packet_features apf ON ap.packet_key = apf.packet_key
    WHERE c.source_revision ~ '^sha256:[a-f0-9]{64}$'
      AND c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
      AND e.model_revision IS NOT NULL AND btrim(e.model_revision) <> ''
      AND e.input_sha256 ~ '^[a-f0-9]{64}$'
      AND e.input_truncated IS FALSE
    ORDER BY ap.packet_key, c.id
    LIMIT $1
  `;

  const result = await pgPool.query(query, [LIMIT, EG2_REPRESENTATION_ID]);
  const rows = result.rows;

  const sourceIds = rows.map(row => row.source_id);
  if (new Set(sourceIds).size !== sourceIds.length) {
    throw new Error('DUPLICATE_EG2_CHUNK_ACROSS_PACKET_LINEAGE_REVIEW_REQUIRED');
  }

  mkdirSync(DESTINATION, { recursive: true });

  console.log(`Fetched ${rows.length} training samples\n`);

  console.log('📝 Step 2: Serialize to NDJSON\n');

  const outputFile = resolve(DESTINATION, `qlora-dataset-${FORMAT}-${Date.now()}.ndjson`);
  let serialized = 0;

  for (const row of rows) {
    // PostgreSQL vector values may arrive as an array or bracketed text.
    const embedding = Array.isArray(row.eg2_embedding)
      ? row.eg2_embedding.map(Number)
      : typeof row.eg2_embedding === 'string'
        ? row.eg2_embedding.replace(/^\[/, '').replace(/\]$/, '').split(',').map(Number)
        : null;

    if (!embedding || embedding.length !== 768 || embedding.some(value => !Number.isFinite(value))) {
      console.log(`⚠️  Skipping ${row.packet_key}: invalid embedding`);
      continue;
    }

    const trainingRecord = {
      // Identity (not training features, but for tracking)
      packet_key: row.packet_key,
      feature_id: row.feature_id,
      source_id: row.source_id,
      canonical_chunk_id: row.canonical_chunk_id,
      source_ref: row.source_ref,
      source_revision: row.source_revision,
      workspace_revision: row.workspace_revision,
      representation_id: row.representation_id,
      model_revision: row.model_revision,
      input_sha256: row.input_sha256,
      input_truncated: row.input_truncated,

      // Packet annotations are unreviewed proposals, not accepted supervised labels.
      domain_class: row.domain_class,
      canonical_concepts: row.concept_ids || [],
      used_concepts: row.used_concepts || [],

      // Input: exact-lineage EG2 768D representation
      embedding_768: embedding,
      embedding_dim: 768,

      // Topology (auxiliary labels for clustering)
      topology: {
        som_row: row.som_row || null,
        som_col: row.som_col || null,
        pagerank: row.page_rank_score || null,
        community: row.community_id || null,
      },

      // Feature vector (for auxiliary loss if training multi-task AE)
      features: {
        ast_symbols: row.ast_symbols || [],
        lexical: row.lexical_features || [],
        entities: row.entities || [],
      },

      // Metadata
      has_topology: (row.som_row !== null && row.som_col !== null),
      has_features: !!(row.ast_symbols || row.lexical_features || row.entities),
      valid: true,
      review_status: 'REVIEW_REQUIRED',
      training_eligible: false,
    };

    const line = JSON.stringify(trainingRecord);
    appendFileSync(outputFile, line + '\n');
    serialized++;
  }

  console.log(`✅ Serialized ${serialized} training records to ${outputFile}\n`);

  // Write metadata
  const metadataFile = resolve(DESTINATION, 'qlora-dataset-metadata.json');
  const metadata = {
    version: 1,
    created_at: new Date().toISOString(),
    format: FORMAT,
    total_records: serialized,
    embedding_dim: 768,
    representation_id: EG2_REPRESENTATION_ID,
    embedding_storage_dtype: 'halfvec(768)',
    fp32_reference: await probeFp32Reference(),
    training_eligible: false,
    review_status: 'REVIEW_REQUIRED',
    source_authority: 'NOT_VERIFIED',
    schema: {
      packet_key: 'string (identity, not feature)',
      feature_id: 'string (grouping, not feature)',
      embedding_768: 'number[768] (input)',
      domain_class: 'string (label)',
      canonical_concepts: 'string[] (label)',
      used_concepts: 'string[] (label)',
      topology: {
        som_row: 'uint8|null',
        som_col: 'uint8|null',
        pagerank: 'float32|null',
        community: 'int32|null',
      },
      features: {
        ast_symbols: 'string[]',
        lexical: 'string[]',
        entities: 'string[]',
      },
      has_topology: 'boolean',
      has_features: 'boolean',
      valid: 'boolean (embedding shape check only)',
      training_eligible: 'false (review-only candidate inventory)',
      review_status: 'REVIEW_REQUIRED',
    },
    usage: {
      autoencoder_training: 'Candidate input only; requires separate source admission and training eligibility',
      supervised_labels: 'domain_class, canonical_concepts, used_concepts',
      auxiliary_loss: 'topology coordinates (optional for regularization)',
      filtering: 'Select has_topology=true for cleaner training',
    },
    NOT_for_training: [
      'packet_key and feature_id are identity/context only; do not use as a source-family split substitute',
      'qdrant_point_id (retrieval bridge only)',
      'mmap offsets (runtime cache)',
    ],
  };

  writeFileSync(metadataFile, JSON.stringify(metadata, null, 2));
  console.log(`✅ Metadata: ${metadataFile}\n`);

  console.log('⚠️ Review-only EG2 candidate inventory written; training_eligible=false.');
}

async function main() {
  try {
    if (ANALYZE || DRY_RUN) {
      await analyzeDataset();
    }
    if (PREPARE) {
      await prepareDataset();
    }
    if (EXPORT) {
      console.log('Export format: ${FORMAT}');
      console.log('Destination: ${DESTINATION}');
      console.log('(Parquet export requires arrow/parquet library)');
    }
  } catch (err) {
    console.error('❌ Error:', err.message);
    if (process.argv.includes('--verbose')) console.error(err.stack);
    process.exit(1);
  } finally {
    await pgPool.end();
  }
}

main();
