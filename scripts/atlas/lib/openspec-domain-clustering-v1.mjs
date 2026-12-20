export function argmaxFiniteV1(scores, expectedWidth) {
  if (!Number.isInteger(expectedWidth) || expectedWidth < 1 || !scores || scores.length !== expectedWidth)
    throw new Error(`SCORE_WIDTH_MISMATCH:expected=${expectedWidth}:actual=${scores?.length}`);
  let best = -1;
  for (let i = 0; i < scores.length; i++) {
    if (!Number.isFinite(scores[i])) throw new Error(`NONFINITE_CLUSTER_SCORE:${i}`);
    if (best < 0 || scores[i] > scores[best]) best = i;
  }
  return best;
}

const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const normalize = a => { const norm = Math.sqrt(dot(a, a)); return norm ? a.map(x => x / norm) : [...a]; };

// Recompute from the final centers. Iteration scores may precede the last update.
export function domainAssignmentScoresV1(signatures, labels, centers, repulsion = 0) {
  if (labels.length !== signatures.length || centers.length !== 9 || !Number.isFinite(repulsion) || repulsion < 0
      || centers.some(c => !Array.isArray(c) || c.length !== 9 || c.some(x => !Number.isFinite(x))
        || Math.abs(Math.sqrt(dot(c, c)) - 1) > 1e-9)) throw new Error('DOMAIN_SCORE_CONTRACT_INVALID');
  const penalties = centers.map((c, j) => centers.reduce((s, d, k) => s + (j === k ? 0 : dot(c, d)), 0) / 8);
  return signatures.map((row, i) => {
    const label = labels[i];
    if (!Array.isArray(row) || row.length !== 9 || Array.from(row).some(x => x !== 0 && x !== 1)
        || !Number.isInteger(label) || label < 0 || label > 9 || (label === 0) !== !row.some(Boolean))
      throw new Error(`DOMAIN_SCORE_IDENTITY_INVALID:${i}`);
    if (!label) return { rawCosine: null, adjustedScore: null, repulsionPenalty: null };
    const rawCosine = dot(normalize(row), centers[label - 1]);
    const repulsionPenalty = repulsion * penalties[label - 1];
    return { rawCosine, adjustedScore: rawCosine - repulsionPenalty, repulsionPenalty };
  });
}

// Domain IDs 1..9 start at the fixed vocabulary basis. Fitted centers may move.
export function clusterDomainSignaturesV1(signatures, { maxIter = 25, repulsion = 0.05 } = {}) {
  const dim = 9;
  if (!Number.isInteger(maxIter) || maxIter < 1 || !Number.isFinite(repulsion) || repulsion < 0)
    throw new Error('INVALID_CLUSTER_POLICY');
  const activeOrdinals = [], unclassifiedOrdinals = [];
  signatures.forEach((row, i) => {
    if (!Array.isArray(row) || row.length !== dim || Array.from(row).some(x => x !== 0 && x !== 1))
      throw new Error(`INVALID_DOMAIN_SIGNATURE:${i}`);
    (row.some(Boolean) ? activeOrdinals : unclassifiedOrdinals).push(i);
  });
  const unit = activeOrdinals.map(i => normalize(signatures[i]));
  const basis = Array.from({ length: dim }, (_, i) => Array.from({ length: dim }, (_, j) => +(i === j)));
  function fit(weighted) {
    let centers = basis.map(row => [...row]), labels = null, iterations = 0, converged = false;
    let scores = [];
    const history = [];
    for (let iter = 0; iter < maxIter; iter++) {
      // Mean cosine to other centers, used as a shared dispersion penalty.
      const penalties = centers.map((c, j) => centers.reduce((s, d, k) => s + (j === k ? 0 : dot(c, d)), 0) / (dim - 1));
      scores = unit.map(u => centers.map((c, j) => dot(u, c) - (weighted ? repulsion * penalties[j] : 0)));
      const next = scores.map((row, i) => {
        try { return argmaxFiniteV1(row, dim); }
        catch (cause) {
          throw new Error(`DOMAIN_ASSIGNMENT_FAILED:${JSON.stringify({ iteration: iter, originalOrdinal: activeOrdinals[i],
            activeOrdinal: i, k: dim, dim, unitRows: unit.length, centroidCount: centers.length,
            similarityRows: scores.length, similarityWidth: row.length, similarityRow: row, penaltyWidth: penalties.length })}`, { cause });
        }
      });
      history.push({ iteration: iter, meanAdjustedScore: scores.length
        ? scores.reduce((sum, row, i) => sum + row[next[i]], 0) / scores.length : null,
        changed: labels ? next.filter((v, i) => v !== labels[i]).length : next.length });
      iterations = iter + 1;
      if (labels && next.every((v, i) => v === labels[i])) { labels = next; converged = true; break; }
      labels = next;
      const sums = centers.map(() => Array(dim).fill(0));
      unit.forEach((u, i) => {
        const c = labels[i];
        const distance = Math.sqrt(u.reduce((s, x, j) => s + (x - centers[c][j]) ** 2, 0));
        const weight = weighted ? 1 / Math.sqrt(distance + 1e-6) : 1;
        u.forEach((x, j) => { sums[c][j] += weight * x; });
      });
      centers = sums.map((sum, i) => sum.some(Boolean) ? normalize(sum) : centers[i]);
    }
    const publicLabels = Array(signatures.length).fill(0);
    activeOrdinals.forEach((ordinal, i) => { publicLabels[ordinal] = labels[i] + 1; });
    const assignmentScores = domainAssignmentScoresV1(signatures, publicLabels, centers, weighted ? repulsion : 0);
    const cosines = assignmentScores.map(s => s.rawCosine ?? 0);
    return { labels: publicLabels, centers, cosines, assignmentScores, iterations, converged, history,
      centroidNorms: centers.map(c => Math.sqrt(dot(c, c))),
      scoreShape: [unit.length, dim], membershipCounts: centers.map((_, j) => labels.filter(x => x === j).length) };
  }
  return { activeOrdinals, unclassifiedOrdinals, basis, kmeans: fit(false), emeans: fit(true),
    recipe: { revision: 'domain-active-basis-v2', dimension: dim, maxIter, repulsion,
      penalty: 'mean-other-centroid-cosine', update: 'inverse-sqrt-euclidean-distance-weighted-unit-mean',
      clusterMeaning: 'initial-domain-basis; fitted centers may move' } };
}
