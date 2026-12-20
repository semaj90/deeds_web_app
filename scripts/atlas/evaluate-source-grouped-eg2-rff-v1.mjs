import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const output = process.argv[2];
const pcaMode = process.argv[3] === '--pca-svd';
if (process.argv.length > 3 && !pcaMode) throw Error('UNSUPPORTED_MODE');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha = b => createHash('sha256').update(b).digest('hex');
const pinned = (file, digest) => {
  const bytes = readFileSync(file);
  if (sha(bytes) !== digest) throw Error('FROZEN_INPUT_DIGEST_MISMATCH');
  return bytes;
};
const manifest = pinned('.tmp/atlas/frozen-corpus-03-manifest.tsv', '61ae0c08f0d212c25bc0bb7378ec6a6c67c212d2fe03e77ed199087e60eeb257')
  .toString('utf8').trim().split(/\r?\n/).map(l => l.split('\t'));
const ids = JSON.parse(pinned('.tmp/atlas/pass6-eg2-cpu-2026-12-01/observation-ids.json',
  'a17062ae7b07df950ade21ee9a607b0d3eaf7d70b994d074dd65d16f2ce8fc26'));
const crosswalk = pinned('.tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/ordinal-crosswalk.jsonl',
  '2ca11a74565d985c90c64a250d2feeaa233248457db1f51459250d2d709ba52f')
  .toString('utf8').trim().split(/\r?\n/).map(JSON.parse);
if (ids.length !== 6524 || crosswalk.length !== ids.length || crosswalk.some((r, i) =>
  r.eg2_row !== i || r.candidate_ordinal !== i || r.observationId !== ids[i] ||
  Number(manifest[r.feature_ordinal]?.[0]) !== r.feature_ordinal || !manifest[r.feature_ordinal]?.[1])
  || new Set(crosswalk.map(r => r.feature_ordinal)).size !== ids.length) throw Error('CROSSWALK_INVALID');
const chunkIds = crosswalk.map(r => manifest[r.feature_ordinal][1]);
const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()),
  options: '-c default_transaction_read_only=on -c statement_timeout=30000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const workspace = 'sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc';
  const { rows } = await db.query(`SELECT c.id::text, c.relative_path, b.source_revision, b.content_digest
    FROM unnest($1::uuid[]) f(id) JOIN codebase_chunk_index c ON c.id=f.id
    JOIN atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app' AND b.workspace_revision=$2
    AND lower(b.canonical_source_ref)=lower(c.relative_path)
    AND lower(b.content_digest)=lower(c.file_content_hash)`, [chunkIds, workspace]);
  const byId = new Map(rows.map(r => [r.id, r]));
  if (rows.length !== ids.length || byId.size !== ids.length) throw Error('SOURCE_BINDING_AMBIGUOUS');
  const refs = chunkIds.map((id, i) => {
    const r = byId.get(id);
    if (!r || r.source_revision !== manifest[crosswalk[i].feature_ordinal][5]) throw Error('SOURCE_REVISION_MISMATCH');
    return r.relative_path.replaceAll('\\', '/');
  });
  await db.query('ROLLBACK');
  const pythonArgs = pcaMode
    ? ['scripts/atlas/evaluate-frozen-eg2-pca-svd-v1.py', '--source-grouped', '--output-dir', output.replace(/\.json$/, '-artifacts')]
    : ['scripts/atlas/evaluate-source-grouped-eg2-rff-v1.py'];
  const run = spawnSync(path.join(REPO_ROOT, '.venv/Scripts/python.exe'),
    pythonArgs, { input: JSON.stringify({ refs, ids, workspace,
      manifestSha256: sha(readFileSync('.tmp/atlas/frozen-corpus-03-manifest.tsv')),
      crosswalkSha256: sha(readFileSync('.tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/ordinal-crosswalk.jsonl')),
      sourceMapSha256: sha(JSON.stringify(refs)) }),
      encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PYTHONPATH: 'python', CUDA_VISIBLE_DEVICES: '', OMP_NUM_THREADS: '2',
        OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2' } });
  if (run.status !== 0) throw Error('RFF_EVALUATION_FAILED:' + (run.stderr || '').slice(-1000));
  const report = JSON.parse(run.stdout);
  const bytes = JSON.stringify(report, null, 2);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: sha(bytes), split: report.split, results: report.results }));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
