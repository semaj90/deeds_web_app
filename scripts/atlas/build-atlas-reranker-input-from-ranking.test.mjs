import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./build-atlas-reranker-input-from-ranking.mjs', import.meta.url));
const revision = `sha256:${'a'.repeat(64)}`;
const digest = 'b'.repeat(64);

async function runAdapter(report) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlas-reranker-adapter-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'output.jsonl');
  await fs.writeFile(input, JSON.stringify(report));
  const result = spawnSync(process.execPath, [script, `--input=${input}`, `--out=${output}`], { encoding: 'utf8' });
  let outputText = null;
  try { outputText = await fs.readFile(output, 'utf8'); } catch {}
  await fs.rm(dir, { recursive: true, force: true });
  return { ...result, outputText };
}

function qualifiedReport() {
  return {
    schema: 'atlas.embedding-ranking-diagnostic.v1',
    query: 'find the source-bound symbol',
    workspaceRevision: revision,
    candidateSnapshotRevision: 'snapshot:fixture-v1',
    featureRevision: 'feature:fixture-v1',
    representationRevision: 'eg2:fixture-v1',
    ranking: { candidates: [{
      packetKey: 'packet:fixture-1',
      sourceRef: 'src/fixture.ts',
      sourceRevision: revision,
      candidateSnapshotRevision: revision,
      contentSha256: digest,
      candidateText: 'export function fixture() {}',
      integrityStatus: 'INTEGRITY_VERIFIED',
      semanticScore: 0.8,
      lexicalScore: 0.5,
      astScore: 1,
      versionStatus: 'VERIFIED_METADATA_PRESENT',
    }] },
  };
}

test('refuses diagnostic candidates without explicit source/workspace lineage and writes no output', async () => {
  const report = qualifiedReport();
  delete report.workspaceRevision;
  const result = await runAdapter(report);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RERANKER_INPUT_WORKSPACE_REVISION_REQUIRED/);
  assert.equal(result.outputText, null);
});

test('refuses legacy documentRevision instead of treating it as an admitted source revision', async () => {
  const report = qualifiedReport();
  const candidate = report.ranking.candidates[0];
  delete candidate.sourceRevision;
  delete candidate.candidateSnapshotRevision;
  candidate.documentRevision = revision;
  const result = await runAdapter(report);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /RERANKER_INPUT_SOURCE_REVISION_REQUIRED:0/);
  assert.equal(result.outputText, null);
});

test('preserves explicit lineage and keeps labels proposal-only', async () => {
  const result = await runAdapter(qualifiedReport());
  assert.equal(result.status, 0, result.stderr);
  const envelope = JSON.parse(result.outputText.trim());
  assert.equal(envelope.workspaceRevision, revision);
  assert.equal(envelope.candidates[0].sourceRevision, revision);
  assert.equal(envelope.candidates[0].candidateSnapshotRevision, revision);
  assert.equal(envelope.candidates[0].contentSha256, digest);
  assert.equal(envelope.labelRevision, 'labels-unreviewed');
  assert.equal(envelope.trainingEligible, false);
  assert.equal(envelope.canonicalAuthority, false);
  assert.match(envelope.queryId, /^sha256:[a-f0-9]{64}$/);
  assert.match(envelope.inputReportSha256, /^[a-f0-9]{64}$/);
});
