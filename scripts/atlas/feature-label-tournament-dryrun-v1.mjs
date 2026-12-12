// Read-only dry run of the feature_label tournament over an exported TSV sample.
// Usage: node scripts/atlas/feature-label-tournament-dryrun-v1.mjs <sample.tsv> <receipt.json>
// Columns: packet_key, source_ref, feature_label, domain_class, domain_confidence,
//          pagerank_score, kmeans_cluster_id, lexical_keywords ('|'-joined).
// Writes only the receipt path given. No database, network or canonical writes.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pickFeatureLabelV1, isFilenameLikeV1, proposeFunctionalLabelsV1 } from './lib/feature-label-candidate-v1.mjs';
import { readFeatureLabelRegistryV1, FEATURE_LABEL_REGISTRY_PATH } from './lib/pass2-feature-label-candidates-v1.mjs';
import { createHash } from 'node:crypto';

const registry = readFeatureLabelRegistryV1(new URL('../../' + FEATURE_LABEL_REGISTRY_PATH, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function buildRecordsV1(tsv) {
  return tsv.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => {
    const [packet_key, source_ref, feature_label, , , , , keywords, symbols, identifiers] = line.split('\t');
    const candidates = [
      { method: 'CURRENT_FEATURE_LABEL', label: feature_label || '(empty)', score: null },
      ...proposeFunctionalLabelsV1({ SYMBOL: symbols, IDENTIFIER: identifiers, KEYWORD: keywords }, registry.entries, source_ref),
    ];
    return { packet_key, source_ref, candidates };
  });
}

export function summarizeV1(records) {
  const out = { total: records.length, rejected: 0, winners: 0, noWinner: 0, ties: 0, currentLabelFilenameLike: 0, byWinnerMethod: {}, noWinnerReasons: {} };
  for (const r of records) {
    if (isFilenameLikeV1(r.candidates[0].label, r.source_ref)) out.currentLabelFilenameLike += 1;
    const res = pickFeatureLabelV1(r);
    if (res.status === 'REJECTED') out.rejected += 1;
    else if (res.status === 'WINNER') { out.winners += 1; out.byWinnerMethod[res.method] = (out.byWinnerMethod[res.method] || 0) + 1; }
    else if (res.status === 'TIE') out.ties += 1;
    else { out.noWinner += 1; out.noWinnerReasons[res.reason] = (out.noWinnerReasons[res.reason] || 0) + 1; }
  }
  return out;
}

function main() {
  const [inPath, outPath] = process.argv.slice(2);
  if (!inPath || !outPath) {
    console.error('usage: feature-label-tournament-dryrun-v1.mjs <sample.tsv> <receipt.json>');
    process.exit(2);
  }
  const tsv = readFileSync(inPath, 'utf8');
  const records = buildRecordsV1(tsv);
  const receipt = {
    schema: 'atlas.feature-label-tournament-dryrun.v2',
    registrySha256: sha(registry.bytes), inputSha256: sha(tsv),
    trainingEligible: false, canonicalAuthority: false, writesPerformed: false,
    authority: 'DRY_RUN_ONLY_NO_CANONICAL_WRITE',
    input: inPath,
    summary: summarizeV1(records),
    results: records.map((r) => ({ packet_key: r.packet_key, source_ref: r.source_ref, result: pickFeatureLabelV1(r) })),
  };
  writeFileSync(outPath, JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(receipt.summary, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
