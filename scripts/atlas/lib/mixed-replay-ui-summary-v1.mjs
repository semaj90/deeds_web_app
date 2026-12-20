import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const abi = ['eg2_768_cos', 'eg2_512_cos', 'eg2_256_cos', 'eg2_128_cos', 'bm25_csr_norm',
  'byte_ngram_csr_norm', 'obo_overlap', 'tree_graphsage_cos', 'ppr_score', 'explicit_symbol_hit',
  'user_term_weight_norm', 'ast_depth_norm', 'byte_span_log_norm'];
export function summarizeMixedReplayV1(bytes, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '') || sha(bytes) !== expected) throw Error('REPLAY_PIN_MISMATCH');
  const r = JSON.parse(bytes);
  if (r.schema !== 'atlas.mixed-lexical-readonly-replay.v1' || r.productionAdmission !== false ||
      r.writesPerformed !== false || r.identity?.read_only !== 'on') throw Error('REPLAY_SCOPE_INVALID');
  const names = r.lexicalRankFeatures?.featureNames, rows = r.lexicalRankFeatures?.rows;
  if (!Array.isArray(names) || JSON.stringify(names) !== JSON.stringify(abi) || !/^[a-f0-9]{64}$/.test(r.querySha256 ?? '') ||
      !Array.isArray(rows) || !rows.length || rows.length > 256 ||
      new Set(rows.map(x => x.canonicalId)).size !== rows.length) throw Error('REPLAY_FEATURE_SHAPE_INVALID');
  for (const row of rows) {
    if (!Array.isArray(row.availability) || row.availability.length !== 13 || row.availability.some(v => typeof v !== 'boolean') ||
        !Array.isArray(row.values) || row.values.length !== 13 || row.values.some(v => !Number.isFinite(v)))
      throw Error('REPLAY_FEATURE_ROW_INVALID');
  }
  const features = names.map((name, ordinal) => ({ name, ordinal, available: rows.filter(r => r.availability[ordinal]).length }));
  const paths = rows.map(row => {
    const observation = r.treeRankDiagnostics?.[row.canonicalId];
    const path = observation?.pathWitness ?? [];
    if (!Array.isArray(path) || path.length > 3 || path.some(id => typeof id !== 'string' || id.length > 160)
      || (path.length && !observation.seedIds?.includes(path[0]))) throw Error('REPLAY_PATH_INVALID');
    return { candidateId: row.canonicalId, status: observation?.status ?? 'UNAVAILABLE', path };
  });
  return { schema: 'atlas.mixed-replay-ui-summary.v1', inputSha256: expected, querySha256: r.querySha256,
    candidates: rows.length, features, paths, completeRows: rows.filter(r => r.availability.every(Boolean)).length,
    workspaceAuthority: r.workspaceAuthority.status, rankEligible: r.rankEligibility?.eligible === true,
    diagnosticDagPassed: r.dagExecution?.ok === true, productionAdmission: false, writesPerformed: false };
}
