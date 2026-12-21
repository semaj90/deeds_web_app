import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

// Isolated CPU replay for FC-07. Never modifies the working source files.
const root = process.cwd();
const out = resolve(root, '.tmp/atlas/wave35-lexical-score-repair-v1');
const base = 'sveltekit-frontend/src/lib/server';
const files = ['retrieval/candidate-scorer.ts', 'retrieval/runtime-reranker.ts',
  'retrieval/static-dynamic-classifier.ts', 'classifier/code-symbol-provenance.ts'];
const sha = value => createHash('sha256').update(value).digest('hex');
const sources = files.map(f => [f, readFileSync(resolve(root, base, f), 'utf8')]);
const scorer = sources[0][1];
const fixed = '// Fusion, FTS and trigram scores cannot establish a BM25 observation.\n    bm25Score:              candidate.bm25Score,';
const old = "// `bm25Score` is a legacy scorer input name; provenance remains scoreSource (FTS vs trigram).\n    bm25Score:              candidate.bm25Score ?? ((candidate.scoreSource === 'postgres_fts' || candidate.scoreSource === 'postgres_trigram') ? normalisedFusion : undefined),";
if (scorer.split(fixed).length !== 2) throw Error('UNEXPECTED_SCORER_REVISION');
const harness = `import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { scoreCandidates } = createRequire(import.meta.url)('./retrieval/candidate-scorer.ts');
const common = {sourceRef:'fixture.ts',fusionScore:2,rankBefore:1,score:1,denseScore:0.5};
const rows = ['postgres_fts','postgres_trigram','postgres_bm25'].map((scoreSource,i) =>
  ({...common,packetKey:String(i),scoreSource,...(i===2?{bm25Score:0.8}:{})}));
const weights = {dense:0.5,bm25:0.5,ast:0,graph:0,pagerank:0,domain:0,crossEncoder:0};
const result = await scoreCandidates('query',[...rows,{...common,packetKey:'anchor',fusionScore:1}],{blendWeights:weights});
assert.equal(result[0].blendedScore,result[1].blendedScore);
assert.ok(result[0].blendedScore < result[2].blendedScore, 'FTS promoted to BM25');
console.log(JSON.stringify(result.slice(0,3).map(r=>r.blendedScore)));
`;
const results = {};
for (const mode of ['before', 'after']) {
  const dir = resolve(out, mode);
  for (const [file, text] of sources) {
    const target = resolve(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, mode === 'before' && file === files[0] ? text.replace(fixed, old) : text);
  }
  writeFileSync(resolve(dir, 'replay.mts'), harness);
  const run = spawnSync(process.execPath, ['--import', 'tsx', resolve(dir, 'replay.mts')],
    { cwd: root, encoding: 'utf8', timeout: 30000 });
  results[mode] = { exitCode: run.status, stdout: run.stdout?.trim(), stderr: run.stderr?.slice(0, 1200) };
}
const proven = results.before.exitCode === 1 && results.before.stderr.includes('FTS promoted to BM25')
  && results.after.exitCode === 0;
const report = { schema: 'atlas.wave35-lexical-repair-replay.v1', taskId: 'FC-07',
  taskSource: 'openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md',
  sourceSha256: Object.fromEntries(sources.map(([f,t]) => [f,sha(t)])),
  harnessSha256: sha(harness), results, proven, baselineReconstructed: true,
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false,
  taskClosed: false, persistentWrites: 0 };
mkdirSync(out, { recursive: true });
writeFileSync(resolve(out, 'receipt.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({proven, results, receipt: resolve(out, 'receipt.json')}, null, 2));
if (!proven) process.exitCode = 1;
