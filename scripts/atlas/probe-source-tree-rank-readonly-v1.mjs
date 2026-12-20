import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';

const [sourceRef, query, output] = process.argv.slice(2);
if (!sourceRef || !query || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCOPE_REQUIRED');
const path = realpathSync(resolve(sourceRef));
if (relative(process.cwd(), path).replaceAll('\\', '/') !== sourceRef || !/(\.[cm]?[jt]sx?|\.sql)$/.test(sourceRef)) throw Error('SOURCE_SCOPE_INVALID');
const bytes = readFileSync(path);
if (!bytes.length || bytes.length > 32768) throw Error('SOURCE_SIZE_INVALID');
const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const sha = b => createHash('sha256').update(b).digest('hex');
const sourceRevision = 'sha256:' + sha(bytes);
// A local diagnostic identity is deliberately distinct from a workspace admission.
const workspaceRevision = 'diagnostic-source:' + sha(bytes);
const language = /\.sql$/.test(sourceRef) ? 'sql' : /\.[cm]?tsx?$/.test(sourceRef) ? 'typescript' : 'javascript';
const response = await fetch('http://127.0.0.1:8095/ast/chunk', { method: 'POST',
  headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000),
  body: JSON.stringify({ source, language, filePath: sourceRef, sourceRef, sourceRevision, workspaceRevision }) });
if (!response.ok) throw Error('AST_HTTP_' + response.status);
const observation = bindMixedStructuralObservationV1({ sourceRef, sourceRevision, workspaceRevision,
  sourceBytes: bytes, byteStart: 0, byteEnd: bytes.length }, await response.json());
const run = spawnSync(resolve('.venv/Scripts/python.exe'), ['-m', 'atlas_compute.readonly_tree_rank_observation_v1'], {
  input: JSON.stringify({ rows: [{ canonicalId: sourceRef, treeDiagnostic: observation.graphObservation }], query }),
  encoding: 'utf8', timeout: 60000, env: { ...process.env, PYTHONPATH: 'python', CUDA_VISIBLE_DEVICES: '',
    OMP_NUM_THREADS: '2', OPENBLAS_NUM_THREADS: '2', MKL_NUM_THREADS: '2' } });
if (run.status !== 0) throw Error('TREE_RANK_CPU_FAILED: ' + run.stderr?.slice(-500));
const scores = JSON.parse(run.stdout)[sourceRef];
const report = { schema: 'atlas.source-tree-rank-diagnostic.v1', sourceRef, sourceRevision,
  workspaceRevision, querySha256: sha(query), observationChecksum: observation.observationChecksum,
  extractor: observation.extractor, nodeCount: observation.graphObservation.nodes.length,
  edgeCount: observation.graphObservation.edges.length, scores, canonicalAuthority: false, writesPerformed: false };
const data = JSON.stringify(report, null, 2); writeFileSync(output, data, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(data), nodes: report.nodeCount, edges: report.edgeCount,
  ppr: scores.ppr, sageCos: scores.sageCos, seeds: scores.seedIds.length }));
