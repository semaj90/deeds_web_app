#!/usr/bin/env node
/**
 * Retired legacy XGBoost launcher.
 *
 * This path exported guessed feature defaults and synthetic reward labels from
 * atlas_packets, then trained/served a second reranker. Keep the entrypoint as
 * a fail-closed compatibility notice so stale instructions cannot start it.
 * Use the governed scripts/atlas trainer only with an independently reviewed,
 * complete dataset and its current feature-schema receipt.
 */

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Legacy XGBoost sidecar disabled.');
  console.log('Use scripts/atlas/train-xgboost-reranker.py --dry-run only after a reviewed dataset is prepared.');
  process.exit(0);
}

console.error('LEGACY_XGBOOST_LAUNCHER_DISABLED');
console.error('This entrypoint previously generated missing feature values and synthetic positive labels.');
console.error('No database connection, feature export, model training, or server startup was attempted.');
console.error('Use the governed trainer only with a reviewed, complete dataset and matching feature ABI.');
process.exitCode = 2;
