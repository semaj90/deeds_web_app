import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { validatePacketMembershipFreezeV1 as validate } from './lib/validate-packet-membership-freeze-v1.mjs';

function freeze(rows) {
  return {
    schema: 'atlas.pkt-lineage-current-single-chunk-frozen-proposal.v1',
    mode: 'READ_ONLY_PROPOSAL_FREEZE', writesPerformed: false,
    proposedMembershipRows: rows, proposedMembershipRowCount: rows.length,
    proposedMembershipSetChecksum: 'sha256:' + createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  };
}
function row() {
  return { packetKey:'p', canonicalChunkId:'c', chunkRowId:'r', sourceRef:'s',
    sourceNamespace:'n', sourceRevision:'sha256:' + 'a'.repeat(64),
    lineageProducerRevision:'v1', revisionStatus:'PROVEN',
    membershipStatus:'EXACT_SINGLE_MEMBER', evidenceRefs:['e'] };
}
test('accepts a sealed nonempty proposal', () => assert.equal(validate(freeze([row()])).rows, 1));
test('rejects an empty or write-enabled proposal', () => {
  assert.throws(() => validate(freeze([])), /EMPTY_OR_INVALID/);
  assert.throws(() => validate({...freeze([row()]), writesPerformed:true}), /EMPTY_OR_INVALID/);
});
test('rejects a changed row or count', () => {
  const p = freeze([row()]);
  assert.throws(() => validate({...p, proposedMembershipRowCount:2}), /EMPTY_OR_INVALID/);
  p.proposedMembershipRows[0].sourceRef = 'changed';
  assert.throws(() => validate(p), /CHECKSUM_MISMATCH/);
});
test('rejects duplicate and unproven membership even with a matching checksum', () => {
  assert.throws(() => validate(freeze([row(),row()])), /DUPLICATE/);
  assert.throws(() => validate(freeze([{...row(), revisionStatus:'UNKNOWN'}])), /ROW_INVALID/);
  assert.throws(() => validate(freeze([{...row(), evidenceRefs:[]}])), /ROW_INVALID/);
});
