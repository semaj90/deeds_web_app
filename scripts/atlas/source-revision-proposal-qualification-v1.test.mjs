import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { qualifySourceRevisionProposalV1 } from './lib/source-revision-proposal-qualification-v1.mjs';

function fixture() {
  const revision = 'sha256:' + 'a'.repeat(64);
  const hash = value => 'sha256:' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const sources = [{ sourceRef: 'src/a.ts', sourceRevision: revision }];
  const populationChecksum = hash([['src/a.ts', revision]]);
  const selection = { workspaceId: 'ws', workspaceRevision: revision, sourceManifestDigest: 'a'.repeat(64),
    graphifyRunId: 'run', runStatus: 'COMPLETED', bindingStatus: 'BOUND', matchType: 'EXACT',
    sourceCount: 1, sources, populationChecksum,
    selectionChecksum: hash({ runId: 'run', workspaceRevision: revision, populationChecksum }),
    syntheticRevisionCount: 0, missingSourceRevisionCount: 0, duplicateSourceRefCount: 0, ambiguityCount: 0,
    namespace: { schema: 'atlas.source-namespace.v1', workspaceId: 'ws', repositoryId: 'repo',
      bindingRevision: revision, provenance: 'REVISION_BOUND' } };
  return {
    selector: { status: 'CURRENT_SOURCE_EVIDENCE_AUTHORITY_PROVEN', ambiguityCount: 0,
      currentWorkspace: { workspaceId: 'ws', workspaceRevision: revision, sourceManifestDigest: 'a'.repeat(64) }, selection },
    owner: { schema: 'atlas.current-graphify-run-owner.v1', completedOwnerCount: 1,
      currentRun: { run_id: 'run', workspace_id: 'ws', workspace_revision: revision,
        source_manifest_digest: 'a'.repeat(64), status: 'COMPLETED', completed_at: '2026-01-01',
        workspace_row_present: true, dry_run: false } },
    row: { source_ref: 'src/a.ts', source_revision: revision, source_namespace: 'workspace:ws', revision_status: 'PROVEN',
      exact_packet_binding: true, packet_identity_count: 1, conflicting_revision_count: 0 },
    currentHash: revision,
  };
}

test('qualifies exact bytes only with matching independently bound source authority', () => {
  assert.equal(qualifySourceRevisionProposalV1(fixture()).proven, true);
  for (const mutate of [
    f => { f.owner = null; }, f => { f.row.source_namespace = 'workspace:other'; },
    f => { f.row.source_ref = 'src/b.ts'; }, f => { f.currentHash = 'changed'; },
    f => { f.row.revision_status = 'UNPROVEN'; }, f => { f.selector.selection.matchType = 'TOLERANCE_WINDOW'; },
    f => { f.selector.selection.namespace.bindingRevision = 'other'; },
    f => { f.row.packet_identity_count = 2; }, f => { f.row.conflicting_revision_count = 1; },
  ]) {
    const input = fixture();
    mutate(input);
    assert.equal(qualifySourceRevisionProposalV1(input).proven, false);
  }
});
