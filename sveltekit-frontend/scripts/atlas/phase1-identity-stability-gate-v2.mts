/**
 * Phase 1: Identity Stability Gate, v2
 *
 * Read-only check of tree_node_id identity in atlas_packets.
 * v1 is archived at docs/archive/2026-11-30/ (see docs/archive-manifest.json).
 *
 * Changes from v1:
 * - Self-contained: v1 imported a verifier that its import path does not export.
 * - source_hash and corpus_snapshot_id checks removed: the columns do not exist.
 * - feature_id 'feature:' prefix rule removed: no live row used it on 2026-11-30.
 * - Repeated tree_node_id alone no longer fails (docs/PHASE-1-STATUS-CORRECTED.md);
 *   one tree_node_id mapped to several source_ref values does.
 * - v1 checks that were hardcoded to pass are listed under not_checked.
 *
 * PASS covers only the checks listed under `checks`.
 *
 * Usage: npm run atlas:phase1:identity:verify [-- --dry-run | --verbose]
 */

import pg from 'pg';
import { loadRuntimeEnv } from '../../src/lib/server/config/load-runtime-env.js';

const isVerbose = process.argv.includes('--verbose');
const isDryRun = process.argv.includes('--dry-run');

const SQL = `
  SELECT
    COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE tree_node_id IS NULL OR btrim(tree_node_id) = '')::int AS missing_tree_node_id,
    COUNT(*) FILTER (WHERE source_ref IS NULL OR btrim(source_ref) = '')::int AS missing_source_ref,
    COUNT(*) FILTER (WHERE directory_path IS NULL OR btrim(directory_path) = '')::int AS missing_directory_path,
    COUNT(*) FILTER (WHERE feature_id IS NULL OR btrim(feature_id) = '')::int AS missing_feature_id,
    (SELECT COUNT(*)::int FROM (
       SELECT tree_node_id FROM atlas_packets
       WHERE btrim(tree_node_id) <> ''
       GROUP BY tree_node_id
       HAVING COUNT(DISTINCT source_ref) > 1
     ) AS conflicts) AS conflicting_tree_node_ids
  FROM atlas_packets
`;

const NOT_CHECKED = [
  'source_ref resolves to a real file',
  'directory_path is valid',
  'community_id, domain_class and tree_node_id formats',
  'source hash and corpus snapshot lineage',
  'Qdrant, Neo4j and Valkey parity',
];

async function main(): Promise<void> {
  if (isDryRun) {
    console.log('[DRY-RUN] Would run this read-only query:');
    console.log(SQL);
    return;
  }

  loadRuntimeEnv();
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');

  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 60_000,
  });
  await client.connect();

  let counts: Record<string, number>;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    counts = (await client.query(SQL)).rows[0];
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }

  const { total, ...checks } = counts;
  const failureReasons = Object.entries(checks)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name}: ${count}`);
  // An empty table proves nothing, so it fails.
  if (total === 0) failureReasons.push('atlas_packets is empty');
  const passed = failureReasons.length === 0;

  console.log(JSON.stringify({
    gate: 'IDENTITY_STABLE',
    contract_version: '2.0.0',
    status: passed ? 'PASS' : 'FAIL',
    executed_at: new Date().toISOString(),
    total_rows: total,
    checks,
    not_checked: NOT_CHECKED,
    failure_reasons: failureReasons,
    writesPerformed: false,
  }, null, 2));

  process.exitCode = passed ? 0 : 1;
}

main().catch((err) => {
  console.error('[ERROR] IDENTITY_STABLE v2 did not complete:');
  console.error(err instanceof Error ? (isVerbose ? err.stack : err.message) : String(err));
  process.exitCode = 1;
});
