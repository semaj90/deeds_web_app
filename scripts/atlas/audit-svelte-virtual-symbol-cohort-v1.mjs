import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { observeSvelteVirtualSymbolsV1 as observe } from './lib/svelte-virtual-symbol-observations-v1.mjs';

const sha = x => 'sha256:' + createHash('sha256').update(x).digest('hex');
const input = process.argv[2] ?? '.tmp/review/svelte-source-test-cohort-v1.json';
const output = process.argv[3] ?? '.tmp/review/svelte-virtual-symbol-cohort-64-v1.json';
const projectConfig = process.argv[4] ?? null;
const inputBytes = fs.readFileSync(input);
const cohort = JSON.parse(inputBytes);
if (cohort.schema !== 'atlas.svelte-source-test-cohort.v1' || !Array.isArray(cohort.files))
  throw new Error('INVALID_SVELTE_COHORT');
const ordinals = new Set();
const rows = [];
for (const file of cohort.files) {
  if (!Number.isInteger(file.ordinal) || ordinals.has(file.ordinal)
      || file.workspaceRevision !== cohort.workspaceRevision) throw new Error('INVALID_COHORT_IDENTITY');
  ordinals.add(file.ordinal);
  const identity = { ordinal: file.ordinal, sourceRef: file.sourceRef, sourceRevision: file.sourceRevision, workspaceRevision: file.workspaceRevision };
  const bytes = fs.readFileSync(file.relativePath);
  if (sha(bytes) !== file.contentDigest) {
    rows.push({ ...identity, outcome: 'STALE_SOURCE', expectedDigest: file.contentDigest, actualDigest: sha(bytes), observations: [] });
    continue;
  }
  let result;
  if (projectConfig) {
    const run = spawnSync(process.execPath, ['--max-old-space-size=4096', 'scripts/atlas/svelte-virtual-symbol-project-worker-v1.mjs', file.relativePath, file.contentDigest, projectConfig], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 32 * 1024 * 1024,
    });
    if (run.status !== 0) {
      rows.push({ ...identity, outcome: 'PROJECT_WORKER_ERROR', error: run.error?.code ?? String(run.stderr).slice(0, 300), observations: [] });
      continue;
    }
    result = JSON.parse(run.stdout);
  } else result = observe(bytes.toString('utf8'), file.relativePath);
  if (result.sourceSha256 !== file.contentDigest) throw new Error('SOURCE_HASH_MISMATCH');
  for (const item of result.observations) {
    if (bytes.subarray(item.startByte, item.endByte).toString('utf8') !== item.name) throw new Error('SPAN_MISMATCH');
  }
  rows.push({ ...identity, ...result });
}
const summary = {
  files: rows.length,
  analyzed: rows.filter(r => r.outcome === 'ANALYZED').length,
  stale: rows.filter(r => r.outcome === 'STALE_SOURCE').length,
  transformErrors: rows.filter(r => r.outcome === 'TRANSFORM_ERROR').length,
  observations: rows.reduce((n, r) => n + r.observations.length, 0),
  symbols: rows.reduce((n, r) => n + r.observations.filter(o => o.symbolFound).length, 0),
  declarations: rows.reduce((n, r) => n + r.observations.filter(o => o.declarationName).length, 0),
  referencesWithLocalDeclaration: rows.reduce((n, r) => n + r.observations.filter(o => !o.declarationName && o.localDeclarationSpans.length === 1).length, 0),
  referencesWithMultipleDeclarations: rows.reduce((n, r) => n + r.observations.filter(o => !o.declarationName && o.localDeclarationSpans.length > 1).length, 0),
  referencesWithoutMappedDeclaration: rows.reduce((n, r) => n + r.observations.filter(o => !o.declarationName && o.localDeclarationSpans.length === 0).length, 0),
  observationsWithExternalDeclarations: rows.reduce((n, r) => n + r.observations.filter(o => o.externalDeclarations.length > 0).length, 0),
  projectWorkerErrors: rows.filter(r => r.outcome === 'PROJECT_WORKER_ERROR').length,
  excluded: rows.reduce((n, r) => n + (r.excluded ?? 0), 0),
};
const report = {
  schema: 'atlas.svelte-virtual-symbol-cohort-observation.v1',
  proposalOnly: true, canonicalAuthority: false, writesPerformed: false,
  inputSha256: sha(inputBytes), workspaceRevision: cohort.workspaceRevision,
  project: projectConfig
    ? { resolutionMode: 'PROJECT_CONFIG_PER_FILE', tsConfigFilePath: projectConfig, tsConfigSha256: sha(fs.readFileSync(projectConfig)) }
    : { resolutionMode: 'ISOLATED_NO_LIB' },
  cohortChecksum: cohort.checksum, ordinalMapSha256: cohort.ordinalMapSha256, summary, rows,
};
fs.writeFileSync(output, JSON.stringify(report) + '\n');
console.log(JSON.stringify({ output, sha256: sha(fs.readFileSync(output)), ...summary }));
