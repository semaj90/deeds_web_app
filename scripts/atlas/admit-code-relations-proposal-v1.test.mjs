import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  selectAdmissibleCodeRelationsV1,
  verifyProposalChecksumV1,
} from './admit-code-relations-proposal-v1.mjs';

function seal(proposal) {
  const body = JSON.stringify(proposal, null, 2);
  return {
    ...proposal,
    proposalSha256: `sha256:${createHash('sha256').update(body).digest('hex')}`,
  };
}

test('verifyProposalChecksumV1 accepts intact proposal and rejects tampered content', () => {
  const intact = seal({ schema: 'atlas.code-relations-proposal.v1', rows: [] });
  assert.equal(verifyProposalChecksumV1(intact).ok, true);
  assert.equal(verifyProposalChecksumV1({ ...intact, rows: [{ x: 1 }] }).ok, false);
});

test('selectAdmissibleCodeRelationsV1 keeps only locally resolved disk-matched CALLS', () => {
  const proposal = seal({
    schema: 'atlas.code-relations-proposal.v1',
    rows: [
      {
        source_file: 'src/a.ts',
        target_file: 'src/a.ts',
        target_symbol: 'localFn',
        relation_type: 'CALLS',
        metadata: { symbolResolved: true, resolutionKind: 'SAME_FILE_DEFINE', sourceHash: 'aaa' },
      },
      {
        source_file: 'src/a.ts',
        target_file: 'src/b.ts',
        target_symbol: 'exportedFn',
        relation_type: 'CALLS',
        metadata: { symbolResolved: true, resolutionKind: 'CROSS_FILE_IMPORT_EXPORT', sourceHash: 'aaa' },
      },
      {
        source_file: 'src/stale.ts',
        target_file: 'src/stale.ts',
        target_symbol: 'staleFn',
        relation_type: 'CALLS',
        metadata: { symbolResolved: true, resolutionKind: 'SAME_FILE_DEFINE', sourceHash: 'bbb' },
      },
      {
        source_file: 'src/a.ts',
        target_file: null,
        target_symbol: 'unresolvedFn',
        relation_type: 'CALLS',
        metadata: { symbolResolved: false, resolutionKind: 'UNRESOLVED', sourceHash: 'aaa' },
      },
      {
        source_file: 'src/a.ts',
        target_file: 'src/a.ts',
        target_symbol: 'defHash',
        relation_type: 'DEFINES',
        metadata: { symbolResolved: false, resolutionKind: 'NOT_APPLICABLE', sourceHash: 'aaa' },
      },
    ],
  });

  const plan = selectAdmissibleCodeRelationsV1(proposal, {
    verifyFileSha: (file, expected) => file === 'src/a.ts' && expected === 'aaa',
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.selectedCount, 2);
  assert.equal(plan.rejectedCount, 3);
  assert.deepEqual(plan.byKind, { SAME_FILE_DEFINE: 1, CROSS_FILE_IMPORT_EXPORT: 1 });
  assert.equal(plan.canonicalAuthority, false);
  assert.equal(plan.writesPerformed, false);
});
