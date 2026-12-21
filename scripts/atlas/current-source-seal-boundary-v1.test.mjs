import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assessExactSourceSealV1, matchesSourceRunOwnerV1 } from './lib/current-source-evidence-authority-selector.mjs';

const revision = 'sha256:' + 'a'.repeat(64);
const digest = 'a'.repeat(64);
function selector() {
  const hash = value => 'sha256:' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const populationChecksum = hash([['src/a.ts', revision]]);
  return {
    status: 'CURRENT_SOURCE_EVIDENCE_AUTHORITY_PROVEN',
    ambiguityCount: 0,
    currentWorkspace: { workspaceId: 'workspace', workspaceRevision: revision, sourceManifestDigest: digest },
    selection: {
      workspaceId: 'workspace', workspaceRevision: revision, sourceManifestDigest: digest,
      graphifyRunId: 'run', runStatus: 'COMPLETED', bindingStatus: 'BOUND', matchType: 'EXACT',
      sourceCount: 1, sources: [{ sourceRef: 'src/a.ts', sourceRevision: revision }],
      syntheticRevisionCount: 0, missingSourceRevisionCount: 0, duplicateSourceRefCount: 0, ambiguityCount: 0,
      populationChecksum, selectionChecksum: hash({ runId: 'run', workspaceRevision: revision, populationChecksum }),
    },
  };
}

test('seals the actual nested selector result', () => {
  assert.deepEqual(assessExactSourceSealV1(selector()), {
    admission: 'CURRENT_SOURCE_AUTHORITY_PROVEN', selectedRunId: 'run', selectedSourceCount: 1,
  });
});

test('run owner must independently bind the same completed non-dry run', () => {
  const input = selector();
  const owner = { schema: 'atlas.current-graphify-run-owner.v1', completedOwnerCount: 1,
    currentRun: { run_id: 'run', workspace_id: 'workspace', workspace_revision: revision,
      source_manifest_digest: digest, status: 'COMPLETED', completed_at: '2026-01-01',
      workspace_row_present: true, dry_run: false } };
  assert.equal(matchesSourceRunOwnerV1(owner, input), true);
  for (const changes of [{ run_id: 'other' }, { workspace_revision: digest }, { dry_run: true },
    { completed_at: null }, { workspace_row_present: false }]) {
    assert.equal(matchesSourceRunOwnerV1({ ...owner, currentRun: { ...owner.currentRun, ...changes } }, input), false);
  }
  assert.equal(matchesSourceRunOwnerV1(null, input), false);
});

test('never seals tolerance, stale, ambiguous, incomplete or failed results', () => {
  for (const mutate of [
    s => { s.selection.matchType = 'TOLERANCE_WINDOW'; },
    s => { s.selection.workspaceRevision = 'sha256:' + 'b'.repeat(64); },
    s => { s.selection.sourceManifestDigest = 'b'.repeat(64); },
    s => { s.selection.workspaceId = 'other'; },
    s => { s.ambiguityCount = 2; },
    s => { s.selection.sources = []; },
    s => { s.selection.sources[0].sourceRevision = 'sha256:' + 'b'.repeat(64); },
    s => { s.selection.selectionChecksum = digest; },
    s => { s.selection.runStatus = 'RUNNING'; },
    s => { s.status = 'AUDIT_FAILED'; },
    s => { s.selection = null; },
  ]) {
    const input = selector();
    mutate(input);
    const result = assessExactSourceSealV1(input);
    assert.notEqual(result.admission, 'CURRENT_SOURCE_AUTHORITY_PROVEN');
    assert.equal(result.selectedRunId, null);
  }
});
