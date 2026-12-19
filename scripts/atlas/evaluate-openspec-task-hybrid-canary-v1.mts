import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fuseContributionsV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/fusion-core-v1.js';
import type { FusionContributionV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/fusion-contribution-v1.js';

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const dir = '.tmp/review/openspec-task-clusters-v2';
const bmBytes = readFileSync(`${dir}/bm25-canary-v2.json`);
const egBytes = readFileSync(`${dir}/eg2-canary-v2.json`);
const bm = JSON.parse(bmBytes.toString());
const eg = JSON.parse(egBytes.toString());
if (eg.bm25ArtifactSha256 !== sha(bmBytes) || eg.inputSha256 !== bm.inputSha256 ||
    sha(readFileSync('docs/reports/openspec-all-tasks-export-v1.ndjson')) !== bm.inputSha256)
  throw Error('ARTIFACT_IDENTITY_MISMATCH');
const root = realpathSync(process.cwd());
const ids = new Set<string>();
for (const d of bm.documents) {
  if (ids.has(d.candidateId)) throw Error('DUPLICATE_CANDIDATE');
  ids.add(d.candidateId);
  const file = realpathSync(path.resolve(root, d.sourceRef));
  if (!file.startsWith(root + path.sep)) throw Error('SOURCE_OUTSIDE_ROOT');
  const bytes = readFileSync(file);
  if (`sha256:${sha(bytes)}` !== d.sourceRevision ||
      sha(bytes.subarray(d.byteStart, d.byteEnd)) !== d.contentSha256) throw Error('SOURCE_BINDING_MISMATCH');
}
if (eg.orderedTaskIds.length !== ids.size || new Set(eg.orderedTaskIds).size !== ids.size ||
    eg.orderedTaskIds.some((id: string) => !ids.has(id))) throw Error('COHORT_MISMATCH');
const results = bm.rankings.map((r: any, i: number) => {
  const e = eg.rankings[i];
  if (!e || e.query !== r.query) throw Error('QUERY_MISMATCH');
  const contributions: FusionContributionV1[] = [];
  for (const [lane, hits] of [['bm25', r.allScores], ['eg2', e.hits]] as const) {
    if (hits.length !== ids.size || new Set(hits.map((h: any) => h.candidateId)).size !== ids.size ||
        hits.some((h: any) => !ids.has(h.candidateId) || !Number.isFinite(h.score))) throw Error('SCORE_COHORT_INVALID');
    hits.forEach((h: any, rank: number) => {
      if (lane === 'bm25' && h.score <= 0) return;
      contributions.push({ canonicalId: h.candidateId, logicalLane: lane, rank: rank + 1,
        weight: 1, executorId: `${lane}-canary`, provenanceRefs: [lane === 'bm25' ? sha(bmBytes) : sha(egBytes)] });
    });
  }
  const fused = fuseContributionsV1(contributions);
  const repeated = fuseContributionsV1([...contributions, ...contributions]);
  if (JSON.stringify(fused) !== JSON.stringify(repeated)) throw Error('DUPLICATE_LANE_VOTE');
  const lexicalTop = r.hits.slice(0, 5).map((h: any) => h.candidateId);
  const denseTop = e.hits.slice(0, 5).map((h: any) => h.candidateId);
  return { query: r.query, lexicalTop, denseTop,
    overlapAt5: lexicalTop.filter((id: string) => denseTop.includes(id)).length,
    fusedTop: fused.slice(0, 5) };
});
const output = `${dir}/hybrid-canary-v1.json`;
writeFileSync(output, JSON.stringify({ schema: 'atlas.openspec-task-hybrid-canary.v1',
  bm25Sha256: sha(bmBytes), eg2Sha256: sha(egBytes), cohortSize: ids.size,
  scope: 'DIAGNOSTIC_SHARED_TASK_COHORT', relevanceJudgments: false,
  canonicalAuthority: false, datastoreWrites: false, results }, null, 2) + '\n');
console.log(JSON.stringify({ rows: ids.size, queries: results.length, output, sha256: sha(readFileSync(output)) }));
