import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { evaluateFrozenSymbolLexicalStructuralV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import { matchFrozenQualifiedSymbolV1 } from './lib/frozen-qualified-symbol-lane-v1.mjs';
import { rankedBinaryMetricsV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import { fuseSearchRuntimeCandidates, type Candidate } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js';

const [release, output] = process.argv.slice(2);
if (!release || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw new Error('USAGE_RELEASE_OUTPUT');
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const evaluation = await evaluateFrozenSymbolLexicalStructuralV1(release);
const { readFile } = await import('node:fs/promises');
const queries = (await readFile(release + '/queries.jsonl', 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
const byId = new Map(evaluation.queries.map(row => [row.caseId, row]));
// The chunking baseline supplies the same frozen parent identities for every lane.
const identities = new Map<string, any>();
const { readFile: read } = await import('node:fs/promises');
for (const line of (await read(release + '/candidates.jsonl', 'utf8')).trim().split(/\r?\n/)) {
  const row = JSON.parse(line);
  identities.set(row.candidateId, row);
}
const results = queries.map((q: any) => {
  const row: any = byId.get(q.caseId);
  if (!row) throw new Error('QUERY_COHORT_MISMATCH');
  const make = (id: string, score: number, scoreSource: Candidate['scoreSource']): Candidate => {
    const identity = identities.get(id);
    if (!identity || !Number.isFinite(score)) throw new Error('CANDIDATE_IDENTITY_INVALID');
    return { id, packetKey: id, sourceRef: identity.sourceRef, sourceRevision: identity.sourceRevision, identityStatus: 'canonical',
      workspaceRevision: evaluation.workspaceRevision, content: '', summary: '', score, scoreSource };
  };
  const lexical = row.lexical.scoredTop.map((r: any) => make(r.candidateId, r.score, 'postgres_bm25'));
  const structural = row.structural.hits.map((r: any) => make(r.candidateId, r.score, 'ast_tree'));
  const exact = matchFrozenQualifiedSymbolV1(q.query, [...identities.values()]).map((r: any) => make(r.candidateId, r.score, 'exact_symbol'));
  const baseTop10 = fuseSearchRuntimeCandidates(lexical).slice(0, 10);
  const fusedTop10 = fuseSearchRuntimeCandidates([...lexical, ...structural, ...exact]).slice(0, 10);
  const baseRows = baseTop10.slice(0, 5);
  const fusedRows = fusedTop10.slice(0, 5);
  const base = baseRows.map(r => r.id);
  const fused = fusedRows.map(r => r.id);
  const positives = new Set<string>(q.positiveCandidateIds);
  const positiveSourceRefs = [...new Set([...positives].map(id => identities.get(id)?.sourceRef))].sort();
  if (positiveSourceRefs.some(ref => typeof ref !== 'string' || !ref)) throw new Error('POSITIVE_SOURCE_IDENTITY_MISSING');
  const negatives = new Set<string>(q.hardNegativeCandidateIds ?? []);
  const added = fused.filter(id => !base.includes(id));
  const removed = base.filter(id => !fused.includes(id));
  return { caseId: q.caseId, expectedOutcome: q.expectedOutcome, positiveSourceRefs,
    observedStrata: [
      ...(exact.length ? ['EXACT_SYMBOL_MATCH'] : []),
      ...(structural.length ? ['STRUCTURAL_MATCH'] : []),
      ...((q.hardNegativeCandidateIds ?? []).length ? ['HARD_NEGATIVES_DEFINED'] : []),
    ],
    labelStatus: q.relevanceLabelStatus, baseline: base, fused,
    baselineMetricsAt5: rankedBinaryMetricsV1(baseRows.map(r => ({ candidateId: r.id })), positives, 5),
    fusedMetricsAt5: rankedBinaryMetricsV1(fusedRows.map(r => ({ candidateId: r.id })), positives, 5),
    baselineMetricsAt10: rankedBinaryMetricsV1(baseTop10.map(r => ({ candidateId: r.id })), positives, 10),
    fusedMetricsAt10: rankedBinaryMetricsV1(fusedTop10.map(r => ({ candidateId: r.id })), positives, 10),
    addedPositive: added.filter(id => positives.has(id)), removedPositive: removed.filter(id => positives.has(id)),
    addedHardNegative: added.filter(id => negatives.has(id)), removedHardNegative: removed.filter(id => negatives.has(id)),
    baselineTopPositive: positives.has(base[0]), fusedTopPositive: positives.has(fused[0]),
    baselineReciprocalRankAt5: base.some(id => positives.has(id)) ? 1 / (base.findIndex(id => positives.has(id)) + 1) : 0,
    fusedReciprocalRankAt5: fused.some(id => positives.has(id)) ? 1 / (fused.findIndex(id => positives.has(id)) + 1) : 0,
    baselineTopScore: baseRows[0]?.fusionScore ?? null, fusedTopScore: fusedRows[0]?.fusionScore ?? null,
    baselineReturnedCandidates: base.length, fusedReturnedCandidates: fused.length };
});
const answer = results.filter(r => r.expectedOutcome === 'ANSWER_FOUND');
const noAnswer = results.filter(r => r.expectedOutcome === 'NO_ANSWER');
// Diagnostic only. RRF scores depend on lane count and cannot be interpreted as probabilities.
const abstentionCurves = Object.fromEntries((['baseline', 'fused'] as const).map(lane => {
  const scores = results.map(r => lane === 'baseline' ? r.baselineTopScore : r.fusedTopScore);
  const thresholds = [0, ...new Set(scores.filter((s): s is number => s !== null && s > 0))].sort((a, b) => a - b);
  const accepts = (r: typeof results[number], t: number) => {
    const score = lane === 'baseline' ? r.baselineTopScore : r.fusedTopScore;
    return score !== null && score > t;
  };
  return [lane, thresholds.map(thresholdExclusive => ({ thresholdExclusive,
    answerAccepted: answer.filter(r => accepts(r, thresholdExclusive)).length,
    correctTopAccepted: answer.filter(r => accepts(r, thresholdExclusive) && (lane === 'baseline' ? r.baselineTopPositive : r.fusedTopPositive)).length,
    falseAnswer: noAnswer.filter(r => accepts(r, thresholdExclusive)).length,
    noAnswerAbstained: noAnswer.filter(r => !accepts(r, thresholdExclusive)).length }))];
}));
const report = { schema: 'atlas.frozen-search-runtime-fusion-diagnostic.v1', workspaceRevision: evaluation.workspaceRevision,
  releaseManifestSha256: sha(await read(release + '/manifest.json', 'utf8')),
  authority: 'MANUAL_FIXTURE_DIAGNOSTIC_ONLY', productionAdmission: false, writesPerformed: false,
  exactSymbolPolicy: 'EXPLICIT_REPOSITORY_PATH_SYMBOL_DIAGNOSTIC_V1',
  unavailableLanes: ['eg2', 'graph'], queryCount: results.length,
  answerQueryCount: answer.length, baselineTop1: answer.filter(r => r.baselineTopPositive).length,
  fusedTop1: answer.filter(r => r.fusedTopPositive).length,
  baselineMrrAt5: answer.reduce((n, r) => n + r.baselineReciprocalRankAt5, 0) / answer.length,
  fusedMrrAt5: answer.reduce((n, r) => n + r.fusedReciprocalRankAt5, 0) / answer.length,
  abstentionThresholdSelected: false, abstentionCurves,
  noAnswerReturnedCandidates: results.filter(r => r.expectedOutcome === 'NO_ANSWER').map(r => ({
    caseId: r.caseId, baseline: r.baselineReturnedCandidates, fused: r.fusedReturnedCandidates
  })), results };
const bytes = JSON.stringify(report, null, 2);
await writeFile(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(bytes), queries: results.length,
  baselineTop1: report.baselineTop1, fusedTop1: report.fusedTop1 }));
