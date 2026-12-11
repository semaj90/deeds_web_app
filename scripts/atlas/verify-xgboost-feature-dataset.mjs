#!/usr/bin/env node
/**
 * Smoke test 5: XGBoost feature coverage diagnostics
 *
 * Verifies that atlas_packets has the stable features XGBoost needs:
 *   bm25_score, cosine_score / qdrant_point_id, pagerank,
 *   som_index, domain_class (domain_confidence), summary length (quality proxy)
 *
 * Outputs feature coverage stats and sample diagnostics only.
 * It does not export training rows, assign labels, or train XGBoost.
 *
 * Usage:
 *   node scripts/atlas/verify-xgboost-feature-dataset.mjs
 *   node scripts/atlas/verify-xgboost-feature-dataset.mjs --export features.jsonl # intentionally refused
 */

import pg from 'pg';
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve('.', '.env') });
config({ path: resolve('.', 'sveltekit-frontend/.env.local'), override: false });

if (!process.env.DATABASE_URL?.trim()) {
  console.error('DATABASE_URL_REQUIRED: configure the intended read-only Parent Atlas profile before running this diagnostic.');
  process.exit(2);
}
if (process.argv.includes('--export')) {
  console.error('XGBOOST_DIAGNOSTIC_EXPORT_DISABLED: this script has no qualified feature/label export contract.');
  process.exit(2);
}

const pgPool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

let exitCode = 0;

function check(label, coverage, total, threshold = 0.01) {
  const pct = total > 0 ? coverage / total : 0;
  const ok = pct >= threshold;
  const icon = ok ? '✅' : (threshold < 0.5 ? '⚠️ ' : '❌');
  console.log(`  ${icon} ${label}: ${coverage}/${total} (${(pct * 100).toFixed(1)}%)`);
  if (!ok && threshold >= 0.5) exitCode = 1;
}

async function main() {
  console.log('\n╔══════════════════════════════════════════════════════════════════╗');
  console.log('║  Smoke Test 5: XGBoost Feature Coverage Diagnostics             ║');
  console.log('╚══════════════════════════════════════════════════════════════════╝\n');

  let client;
  try {
    client = await pgPool.connect();

    const res = await client.query(`
      SELECT
        COUNT(*)                                                           AS total,
        COUNT(bm25_score)                                                  AS with_bm25,
        COUNT(qdrant_point_id)                                             AS with_qdrant_id,
        COUNT(som_index)                                                   AS with_som_index,
        COUNT(pagerank)                                                    AS with_pagerank,
        COUNT(domain_class)                                                AS with_domain,
        COUNT(community_id)                                                AS with_community,
        COUNT(CASE WHEN summary IS NOT NULL AND length(summary) > 30
                   THEN 1 END)                                             AS with_good_summary,
        -- Rows with enough features to train on (need at least bm25 + domain)
        COUNT(CASE WHEN bm25_score IS NOT NULL AND domain_class IS NOT NULL
                   THEN 1 END)                                             AS trainable_rows
      FROM atlas_packets
      WHERE packet_key IS NOT NULL
    `);

    const r = res.rows[0];
    const total = Number(r.total);

    console.log(`  Total addressable packets: ${total}\n`);
    console.log('  Feature coverage:');
    check('bm25_score', Number(r.with_bm25), total, 0.01);
    check('qdrant_point_id (cosine proxy)', Number(r.with_qdrant_id), total, 0.01);
    check('som_index', Number(r.with_som_index), total, 0.01);
    check('pagerank', Number(r.with_pagerank), total, 0.01);
    check('domain_class (required)', Number(r.with_domain), total, 0.50);
    check('community_id', Number(r.with_community), total, 0.01);
    check('summary quality (len > 30)', Number(r.with_good_summary), total, 0.01);

    const trainable = Number(r.trainable_rows);
    console.log(`\n  Trainable rows (bm25 + domain): ${trainable} (${(trainable / total * 100).toFixed(1)}%)`);
    if (trainable < 100) {
      console.log('  ⚠️  Too few trainable rows — complete bm25_score backfill first');
      console.log('     node scripts/atlas/phase-b5-bm25-indexing.mjs --dry-run');
      console.log('     After review: node scripts/atlas/phase-b5-bm25-indexing.mjs --apply');
    }

    // Sample feature row
    const sample = await client.query(`
      SELECT
        source_ref,
        bm25_score::float                            AS bm25_score,
        NULL::float                                  AS cosine_score,
        pagerank::float                              AS pagerank,
        som_index::int                               AS som_index,
        community_confidence::float                  AS domain_confidence,
        CASE WHEN summary IS NOT NULL AND length(summary) > 30
             THEN LEAST(length(summary)::float / 500.0, 1.0)
             ELSE NULL END                           AS summary_quality_proxy
      FROM atlas_packets
      WHERE packet_key IS NOT NULL
        AND bm25_score IS NOT NULL
        AND domain_class IS NOT NULL
      LIMIT 5
    `);

    if (sample.rows.length > 0) {
      console.log('\n  Sample diagnostic rows (not a training dataset):');
      for (const row of sample.rows) {
        console.log(`    ${JSON.stringify(row, null, 0)}`);
      }
    }

    console.log('\n  Diagnostic only; this script does not prepare training data:');
    if (Number(r.with_pagerank) === 0) {
      console.log('    Parent Atlas V2 authority promotion is intentionally blocked pending persisted live parity.');
    }
    if (Number(r.with_som_index) === 0) {
      console.log('    node scripts/atlas/backfill-som-coordinates.mjs --apply');
    }
    console.log('    The diagnostic values above are not model features or reviewed relevance labels.');
    console.log('    The legacy launcher is disabled; use the governed trainer only after a reviewed dataset and ABI mapping exist.');

  } catch (err) {
    console.error(`\n❌ Error: ${err.message}`);
    exitCode = 1;
  } finally {
    client?.release();
    await pgPool.end();
  }

  console.log(`\n  Result: ${exitCode === 0 ? '✅ PASS' : '❌ FAIL'}\n`);
  process.exit(exitCode);
}

main();
