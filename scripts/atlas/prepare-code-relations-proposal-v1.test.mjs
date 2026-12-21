import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodeRelationsProposalV1 } from './prepare-code-relations-proposal-v1.mjs';

test('buildCodeRelationsProposalV1 filters noise calls, deduplicates, checks disk hash, and stays PROPOSAL_ONLY', () => {
  const graph = {
    generator: 'tree-sitter-8095',
    generatedAt: '2026-12-20T00:00:00Z',
    nodes: [
      { file: 'src/fresh.ts', sourceHash: 'aaa' },
      { file: 'src/stale.ts', sourceHash: 'bbb' },
    ],
    edges: [
      { file: 'src/fresh.ts', type: 'CALLS', sourceNode: 'h1', targetNode: 'String', startLine: 1 },
      { file: 'src/fresh.ts', type: 'CALLS', sourceNode: 'h1', targetNode: 'packEvidenceV1', startLine: 2 },
      { file: 'src/fresh.ts', type: 'CALLS', sourceNode: 'h2', targetNode: 'packEvidenceV1', startLine: 3 },
      { file: 'src/fresh.ts', type: 'IMPORTS', sourceNode: 'h3', targetNode: "import { ENV } from '$lib/server/env.server.js';" },
      { file: 'src/fresh.ts', type: 'IMPORTS', sourceNode: 'h3', targetNode: '{ ENV }' },
      { file: 'src/fresh.ts', type: 'DEFINES', sourceNode: 'h4', targetNode: 'runPipeline' },
      { file: 'src/stale.ts', type: 'CALLS', sourceNode: 'h5', targetNode: 'staleHelper' },
    ],
  };

  const res = buildCodeRelationsProposalV1(graph, {
    verifyFileHash: (file) => file === 'src/fresh.ts'
      ? { matched: true, actualSha256: 'aaa' }
      : { matched: false, actualSha256: 'zzz' },
  });

  assert.equal(res.canonicalAuthority, false);
  assert.equal(res.writesPerformed, false);
  assert.equal(res.proposalOnly, true);
  assert.equal(res.status, 'PROPOSAL_HAS_STALE_FILES');
  assert.deepEqual(res.staleFiles, ['src/stale.ts']);
  assert.equal(res.rawCallsCount, 4);
  assert.equal(res.filteredNoiseCallsCount, 1);
  assert.equal(res.droppedStale, 1);
  assert.equal(res.droppedDuplicates, 1);
  assert.equal(res.proposalRowCount, 3);
  assert.deepEqual(res.byRelation, { CALLS: 1, IMPORTS: 1, DEFINES: 1 });
  assert.equal(res.rows[0].metadata.symbolResolved, false);
  assert.equal(res.rows[1].target_file, 'sveltekit-frontend/src/lib/server/env.server.ts');
});

test('buildCodeRelationsProposalV1 resolves same-file defines and verified cross-file import/export calls', () => {
  const graph = {
    generator: 'tree-sitter-8095',
    nodes: [
      { file: 'src/a.ts', sourceHash: 'aaa', name: 'localFn' },
      { file: 'src/b.ts', sourceHash: 'bbb', name: 'exportedFn' },
    ],
    edges: [
      { file: 'src/a.ts', type: 'IMPORTS', sourceNode: 'h1', targetNode: "import { exportedFn } from './b.js';" },
      { file: 'src/b.ts', type: 'EXPORTS', sourceNode: 'h2', targetNode: 'exportedFn' },
      { file: 'src/a.ts', type: 'CALLS', sourceNode: 'h3', targetNode: 'localFn' },
      { file: 'src/a.ts', type: 'CALLS', sourceNode: 'h3', targetNode: 'exportedFn' },
      { file: 'src/a.ts', type: 'CALLS', sourceNode: 'h3', targetNode: 'unknownFn' },
    ],
  };

  const res = buildCodeRelationsProposalV1(graph, {
    verifyFileHash: () => ({ matched: true, actualSha256: 'ok' }),
  });
  assert.deepEqual(res.callResolutionCounts, {
    SAME_FILE_DEFINE: 1,
    CROSS_FILE_IMPORT_EXPORT: 1,
    IMPORT_TARGET_OUTSIDE_COHORT: 0,
    UNRESOLVED: 1,
  });
  const cross = res.rows.find((r) => r.target_symbol === 'exportedFn');
  assert.equal(cross.target_file, 'src/b.ts');
  assert.equal(cross.metadata.symbolResolved, true);
  assert.equal(cross.metadata.resolutionKind, 'CROSS_FILE_IMPORT_EXPORT');
});
