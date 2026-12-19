/** Paired query-level diagnostic intervals. Rows must share a frozen query cohort. */
export function pairedQueryBootstrapV1(rows, { seed = 42, resamples = 2000 } = {}) {
  if (!Array.isArray(rows) || !rows.length || !Number.isInteger(seed) ||
      !Number.isInteger(resamples) || resamples < 100 || resamples > 100000) throw Error('BOOTSTRAP_CONFIG_INVALID');
  const ids = new Set();
  const deltas = rows.map(({ caseId, baseline, challenger }) => {
    if (typeof caseId !== 'string' || !caseId || ids.has(caseId) ||
        !Number.isFinite(baseline) || !Number.isFinite(challenger)) throw Error('BOOTSTRAP_ROW_INVALID');
    ids.add(caseId);
    return challenger - baseline;
  });
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const samples = [];
  for (let i = 0; i < resamples; i++) {
    let sum = 0;
    for (let j = 0; j < deltas.length; j++) sum += deltas[Math.floor(random() * deltas.length)];
    samples.push(sum / deltas.length);
  }
  samples.sort((a, b) => a - b);
  const quantile = p => {
    const x = (samples.length - 1) * p, lo = Math.floor(x), hi = Math.ceil(x);
    return samples[lo] + (samples[hi] - samples[lo]) * (x - lo);
  };
  return { queryCount: rows.length, seed: seed >>> 0, resamples,
    meanDelta: deltas.reduce((a, b) => a + b, 0) / deltas.length,
    interval95: [quantile(0.025), quantile(0.975)], method: 'PAIRED_QUERY_PERCENTILE_BOOTSTRAP' };
}
