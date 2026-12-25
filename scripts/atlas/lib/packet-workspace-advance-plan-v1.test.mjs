import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  assertAdmittedTargetV1, assertClassTotalV1, bindingIsVerifiedV1, classifyMemberCouplingV1, classifyMemberTextV1, classifyPacketAdvanceV1,
  duplicateValuesV1, idDigestV1, PACKET_ADVANCE_CLASSES_V1, parsePacketAdvanceArgsV1,
} from './packet-workspace-advance-plan-v1.mjs';

const hex = (v) => createHash('sha256').update(v).digest('hex');
const rev = (v) => `sha256:${hex(v)}`;
const OLD = rev('old-ws'), NEW = rev('new-ws'), REF = 'src/a.ts', SRC = rev('bytes');
const bind = (workspace, over = {}) => {
  const b = { workspace_revision: workspace, canonical_source_ref: REF, source_revision: SRC, content_digest: SRC.slice(7), byte_length: '5', producer_revision: 'p:v1', ...over };
  return { binding_checksum: hex(['deeds-web-app', b.workspace_revision, b.canonical_source_ref, b.source_revision, b.content_digest, Number(b.byte_length), b.producer_revision].join(':')), ...b };
};
const packet = (over = {}) => ({ packet_key: `packet:${hex(REF).slice(0, 12)}`, source_ref: REF, source_revision: SRC,
  workspace_revision_key: OLD, lineage_binding_checksum: bind(OLD).binding_checksum, sha256: null, ...over });
const classify = (over = {}) => classifyPacketAdvanceV1({ packet: packet(), target: bind(NEW), historical: bind(OLD),
  admittedSourceRevision: SRC, targetWorkspace: NEW, ambiguous: false, ...over });

test('an exact match on every identity field is movable', () => {
  assert.equal(classify(), 'MOVABLE');
  assert.equal(classify({ packet: packet({ sha256: SRC.slice(7) }) }), 'MOVABLE');
});
test('a missing key or path is never repaired', () => {
  assert.equal(classify({ packet: packet({ packet_key: null }) }), 'MISSING_IDENTITY');
  assert.equal(classify({ packet: packet({ source_ref: '' }) }), 'MISSING_IDENTITY');
});
test('a missing revision is not inferred from a bound file with the same path', () => {
  assert.equal(classify({ packet: packet({ source_revision: null }) }), 'NO_REVISION');
  assert.equal(classify({ packet: packet({ workspace_revision_key: null }) }), 'NO_REVISION');
});
test('malformed revisions are blocked', () => {
  assert.equal(classify({ packet: packet({ source_revision: SRC.toUpperCase() }) }), 'MALFORMED_REVISION');
  assert.equal(classify({ packet: packet({ workspace_revision_key: '0' }) }), 'MALFORMED_REVISION');
});
test('duplicates win over every later rule', () => assert.equal(classify({ ambiguous: true, target: null }), 'AMBIGUOUS_OR_DUPLICATE'));
test('a packet already at the target is not moved again', () => {
  assert.equal(classify({ packet: packet({ workspace_revision_key: NEW }) }), 'ALREADY_AT_TARGET');
});
test('no binding at the target means no bound file', () => assert.equal(classify({ target: undefined }), 'NO_BOUND_FILE'));
test('same path with other bytes is a changed source', () => {
  const other = rev('other');
  assert.equal(classify({ target: bind(NEW, { source_revision: other, content_digest: other.slice(7) }) }), 'SOURCE_CHANGED');
});
test('the target binding must pass its own digest, checksum, workspace and snapshot checks', () => {
  assert.equal(classify({ target: bind(NEW, { content_digest: hex('x') }) }), 'TARGET_BINDING_UNVERIFIED');
  assert.equal(classify({ target: { ...bind(NEW), binding_checksum: hex('x') } }), 'TARGET_BINDING_UNVERIFIED');
  assert.equal(classify({ target: bind(OLD) }), 'TARGET_BINDING_UNVERIFIED');
  assert.equal(classify({ admittedSourceRevision: undefined }), 'TARGET_BINDING_UNVERIFIED');
});
test('the old binding must explain the values that a move would replace', () => {
  assert.equal(classify({ historical: undefined }), 'HISTORICAL_BINDING_UNVERIFIED');
  assert.equal(classify({ packet: packet({ lineage_binding_checksum: hex('x') }) }), 'HISTORICAL_BINDING_UNVERIFIED');
});
test('keys with another recipe and conflicting stored digests need review', () => {
  assert.equal(classify({ packet: packet({ packet_key: 'ace:packet:0051e908c9be' }) }), 'PACKET_KEY_NOT_DERIVED_FROM_SOURCE_REF');
  assert.equal(classify({ packet: packet({ sha256: hex('older') }) }), 'STORED_DIGEST_DIFFERS');
});
test('a null binding is not verified', () => assert.equal(bindingIsVerifiedV1(null, { workspaceRevision: NEW, sourceRef: REF }), false));
test('member coupling separates free packets from packets whose chunks must move too', () => {
  assert.equal(classifyMemberCouplingV1(), 'NO_MEMBERS');
  assert.equal(classifyMemberCouplingV1({ members: 3, coupled: 3 }), 'ALL_MEMBERS_MOVE_TOGETHER');
  assert.equal(classifyMemberCouplingV1({ members: 3, coupled: 2 }), 'REVIEW_MEMBERS');
  assert.throws(() => classifyMemberCouplingV1({ members: 1, coupled: 2 }), /MEMBER_COUNT_INVALID/);
});
test('member text must come from the file, whatever its stored digest says', () => {
  const check = (sourceRef, content) => classifyMemberTextV1({ sourceRef, content, fileText: 'one\r\ntwo\r\n' });
  assert.equal(check('a.ts', 'one\ntwo'), 'IN_FILE');
  assert.equal(check('a.ts', 'an older version'), 'NOT_IN_FILE');
  assert.equal(check('a.json', '[a.json] .views:\n{}'), 'DERIVED_JSON_SECTION');
  assert.equal(check('a.ts', '[a.ts] .views:\n{}'), 'NOT_IN_FILE');
  assert.equal(check('a.ts', null), 'TEXT_MISSING');
});
test('duplicates are found after normalization', () => {
  assert.deepEqual([...duplicateValuesV1(['a/B', 'a/b', 'c', null], (v) => v.toLowerCase())], ['a/b']);
});
test('the ID digest ignores input order and uses newline-joined byte order', () => {
  assert.equal(idDigestV1(['b', 'a']), idDigestV1(['a', 'b']));
  assert.equal(idDigestV1(['b', 'a']), rev('a\nb'));
});
test('classes must be known and sum to the total', () => {
  assert.equal(assertClassTotalV1({ MOVABLE: 2, NO_REVISION: 1 }, 3), true);
  assert.throws(() => assertClassTotalV1({ MOVABLE: 2 }, 3), /CLASSES_DO_NOT_SUM/);
  assert.throws(() => assertClassTotalV1({ OTHER: 3 }, 3), /UNKNOWN_CLASS/);
  assert.equal(new Set(PACKET_ADVANCE_CLASSES_V1).size, 12);
});
test('arguments: the revision is required, valid and given once; write flags are refused', () => {
  assert.deepEqual(parsePacketAdvanceArgsV1([`--workspace-revision=${NEW}`, '--out=x.json']), { workspaceRevision: NEW, out: 'x.json' });
  assert.throws(() => parsePacketAdvanceArgsV1(['--out=x.json']), /EXACTLY_ONE_ARGUMENT_REQUIRED:--workspace-revision/);
  assert.throws(() => parsePacketAdvanceArgsV1([`--workspace-revision=${NEW}`, '--out=x.json', '--apply']), /UNKNOWN_ARGUMENT/);
  assert.throws(() => parsePacketAdvanceArgsV1(['--workspace-revision=latest', '--out=x.json']), /WORKSPACE_REVISION_INVALID/);
});
test('the target must be the revision that is admitted now', () => {
  const admission = { status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED', authority: true, workspaceRevision: NEW, supersededByWorkspaceRevision: null };
  const ok = { requested: NEW, admission, reconciliationValid: true, latestBoundRevision: NEW };
  assert.doesNotThrow(() => assertAdmittedTargetV1(ok));
  assert.throws(() => assertAdmittedTargetV1({ ...ok, requested: OLD }), /NOT_THE_ADMITTED_REVISION/);
  assert.throws(() => assertAdmittedTargetV1({ ...ok, admission: { ...admission, supersededByWorkspaceRevision: OLD } }), /SUPERSEDED/);
  assert.throws(() => assertAdmittedTargetV1({ ...ok, admission: { ...admission, authority: false } }), /NO_ADMITTED/);
  assert.throws(() => assertAdmittedTargetV1({ ...ok, reconciliationValid: false }), /NOT_RECONCILED/);
  assert.throws(() => assertAdmittedTargetV1({ ...ok, latestBoundRevision: OLD }), /NEWEST_BINDINGS/);
});
