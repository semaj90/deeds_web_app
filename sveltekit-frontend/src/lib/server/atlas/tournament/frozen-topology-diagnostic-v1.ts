import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const pins = {
  ranking: ['goal-frozen-paired-ranking-20261220-v3.json', '0d2c589e57fbe7f2fcb682ac41acedd702af62fd9836b285487b3cdef672204e'],
  graph: ['goal-mixed-graph-recommendations-20261220-v3.json', '6d2eac9abab75d5b1451581474d6833746c4b37ef749f35d5dd756325e360397'],
  som: ['eg2-som4-scratch-128-v1.json', 'f1aeb8bf2aeb723eba51d68cc69e1e0ec9f98af3d34571151946b4b27cb1217e'],
  census: ['goal-evidence-census-20261220-v2.json', '8f5d6cc33c1bde3abd695914ea7b27a0cd563c3c99540c6e86387f1d50c0ad45'],
} as const;

export function verifyFrozenTopologyArtifactV1(bytes: Buffer, expected: string): unknown {
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('FROZEN_TOPOLOGY_DIGEST_MISMATCH');
  return JSON.parse(bytes.toString('utf8'));
}

export async function readFrozenTopologyDiagnosticV1(repoRoot: string) {
  const read = async ([name, digest]: readonly [string, string]) => verifyFrozenTopologyArtifactV1(
    await readFile(resolve(repoRoot, '.tmp/review', name)), digest) as Record<string, any>;
  try {
    const ranking = await read(pins.ranking), graph = await read(pins.graph), som = await read(pins.som), census = await read(pins.census);
    if (census.schema !== 'atlas.goal-retrieval-evidence-census.v1' || census.writesPerformed !== false
      || census.promotionEligible !== false || ![census.queryLogRows, census.distinctLoggedQueryHashes,
        census.representationBoundLogRows, census.declaredHumanReviewPairs, census.requiredRealTraces,
        census.requiredVerifiedLabels].every(v => Number.isSafeInteger(v) && v >= 0)) throw Error('CENSUS_INVALID');
    if (ranking.schema !== 'atlas.frozen-paired-ranking-report.v1' || graph.productionAdmission !== false
      || graph.writesPerformed !== false || typeof graph.taxonomyDiagnostic?.graphReportUtf8 !== 'string') throw Error('ARTIFACT_SCOPE_INVALID');
    const spectrum = JSON.parse(graph.taxonomyDiagnostic.graphReportUtf8).spectral;
    if (!Array.isArray(spectrum?.eigenvalues) || !spectrum.eigenvalues.every(Number.isFinite)
      || !Number.isFinite(spectrum.boundaryGap) || !Number.isFinite(spectrum.residualFrobenius)) throw Error('SPECTRUM_INVALID');
    const interval = ranking.metrics?.pairedIntervalsAt10?.allAnswerQueries?.ndcg;
    if (!interval || ![interval.queryCount, interval.meanDelta, interval.lower, interval.upper].every(Number.isFinite)) throw Error('INTERVAL_INVALID');
    const recommendations = graph.graphRecommendations?.recommendations;
    const belief = graph.graphRecommendations?.hmmBelief;
    if (!Array.isArray(recommendations) || !Array.isArray(graph.ablations)
      || typeof belief?.topState !== 'string' || !Number.isFinite(belief?.posteriorSum)) throw Error('GRAPH_DIAGNOSTIC_INVALID');
    const paths = recommendations.slice(0, 10).map((r: any) => {
      if (typeof r.taskId !== 'string' || !Number.isFinite(r.pagerank) || r.status !== 'PROPOSAL_ONLY'
        || r.executionAuthorized !== false || !Array.isArray(r.witness?.steps)) throw Error('GRAPH_WITNESS_INVALID');
      const steps = r.witness.steps.map((s: any) => {
        if (![s.from, s.fromRole, s.to, s.toRole, s.fact].every(v => typeof v === 'string')) throw Error('GRAPH_STEP_INVALID');
        return { from: s.from as string, fromRole: s.fromRole as string, to: s.to as string, toRole: s.toRole as string, fact: s.fact as string };
      });
      return { taskId: r.taskId as string, pagerank: r.pagerank as number, steps };
    });
    const ablations = graph.ablations.map((a: any) => {
      if (typeof a.name !== 'string' || ![a.candidateCount, a.sharedWithAll].every(Number.isFinite)
        || (a.elapsedMs !== null && (!Number.isFinite(a.elapsedMs) || a.elapsedMs < 0))) throw Error('ABLATION_INVALID');
      return { name: a.name as string, candidateCount: a.candidateCount as number, sharedWithAll: a.sharedWithAll as number, elapsedMs: a.elapsedMs as number | null };
    });
    if (som.schema !== 'atlas.eg2-som4-scratch.v1' || som.canonical_authority !== false
      || som.writes_performed !== false || som.som?.grid_rows !== 20 || som.som?.grid_columns !== 20
      || !Array.isArray(som.rows) || som.rows.length !== som.count) throw Error('SOM_INVALID');
    const cells = Array<number>(400).fill(0), seen = new Set<number>();
    const points: { ordinal: number; x: number; y: number; z: number | null; w: number | null }[] = [];
    for (const row of som.rows) {
      const { somRow: y, somCol: x, somBmuId: id, candidateOrdinal } = row;
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= 20 || y < 0 || y >= 20
        || id !== y * 20 + x || !Number.isInteger(candidateOrdinal) || seen.has(candidateOrdinal)) throw Error('SOM_ROW_INVALID');
      seen.add(candidateOrdinal); cells[id]++;
      const coords = row.coord4d;
      if (!Array.isArray(coords) || coords.length !== 4 || !Array.isArray(row.availabilityMask)
        || row.availabilityMask.length !== 4 || coords.some((v: unknown, i: number) =>
          row.availabilityMask[i] === true ? !Number.isFinite(v) : row.availabilityMask[i] !== false || v !== null)
        || !row.availabilityMask[0] || !row.availabilityMask[1]) throw Error('SOM_COORDINATES_INVALID');
      points.push({ ordinal: candidateOrdinal, x: coords[0], y: coords[1], z: coords[2], w: coords[3] });
    }
    return { status: 'FROZEN_DIAGNOSTIC' as const, eigenvalues: spectrum.eigenvalues as number[],
      boundaryGap: spectrum.boundaryGap as number, residual: spectrum.residualFrobenius as number,
      boundaryStatus: (spectrum.boundaryGap as number) <= 1e-8 ? 'DEGENERATE_BOUNDARY' as const : 'SEPARATED_BOUNDARY' as const,
      ndcg: { queryCount: interval.queryCount as number, delta: interval.meanDelta as number,
        lower: interval.lower as number, upper: interval.upper as number },
      som: { cells, points, count: som.count as number, sha256: pins.som[1] },
      paths, ablations, hmm: { topState: belief.topState as string, posteriorSum: belief.posteriorSum as number },
      census: { logRows: census.queryLogRows as number, distinctHashes: census.distinctLoggedQueryHashes as number,
        boundRows: census.representationBoundLogRows as number, declaredReviews: census.declaredHumanReviewPairs as number,
        requiredTraces: census.requiredRealTraces as number, requiredLabels: census.requiredVerifiedLabels as number },
      rankingSha256: pins.ranking[1], graphSha256: pins.graph[1] };
  } catch { return { status: 'UNAVAILABLE_OR_UNVERIFIED' as const }; }
}
