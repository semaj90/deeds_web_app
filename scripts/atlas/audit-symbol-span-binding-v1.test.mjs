import test from 'node:test';
import assert from 'node:assert/strict';
import { bindSpan, filePacketBinding, locateUnique } from './audit-symbol-span-binding-v1.mjs';

test('filePacketBinding binds only a single packet per file', () => {
  assert.equal(filePacketBinding([]).status, 'FILE_NO_PACKET');
  const one = filePacketBinding([{ id: 'p1', feature_label: 'A' }]);
  assert.equal(one.status, 'FILE_PACKET_UNIQUE');
  assert.equal(one.packet.id, 'p1');
  const many = filePacketBinding([{ id: 'p1', feature_label: 'A' }, { id: 'p2', feature_label: 'B' }]);
  assert.deepEqual([many.status, many.packet, many.distinctFeatureLabels], ['FILE_PACKETS_MULTIPLE', null, 2]);
});

const b = (s) => Buffer.from(s, 'utf8');

test('locateUnique returns a byte span only for a single exact occurrence', () => {
  assert.deepEqual(locateUnique(b('abc def ghi'), b('def')), { status: 'LOCATED', start: 4, end: 7 });
  assert.equal(locateUnique(b('ab ab'), b('ab')).status, 'MULTIPLE_LOCATIONS');
  assert.equal(locateUnique(b('abc'), b('zz')).status, 'NOT_LOCATED');
  assert.equal(locateUnique(b('abc'), b('')).status, 'EMPTY_CONTENT');
});

test('locateUnique uses UTF-8 byte offsets, not character offsets', () => {
  assert.deepEqual(locateUnique(b('é-x'), b('x')), { status: 'LOCATED', start: 3, end: 4 });
});

test('bindSpan: unique containment', () => {
  assert.deepEqual(bindSpan({ start: 5, end: 8 }, [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 10, end: 20 }]), { status: 'BOUND_UNIQUE', id: 'a' });
});

test('bindSpan: nested spans pick the strictly smallest', () => {
  const r = bindSpan({ start: 5, end: 8 }, [{ id: 'file', start: 0, end: 100 }, { id: 'fn', start: 4, end: 9 }]);
  assert.deepEqual(r, { status: 'BOUND_MOST_SPECIFIC', id: 'fn', containing: 2 });
});

test('bindSpan: tie for smallest is ambiguous', () => {
  const r = bindSpan({ start: 5, end: 8 }, [{ id: 'a', start: 4, end: 9 }, { id: 'b', start: 4, end: 9 }]);
  assert.equal(r.status, 'AMBIGUOUS');
  assert.equal(r.id, null);
});

test('bindSpan: split across chunks and unresolved', () => {
  assert.equal(bindSpan({ start: 8, end: 12 }, [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 10, end: 20 }]).status, 'SPLIT_ACROSS');
  assert.equal(bindSpan({ start: 30, end: 32 }, [{ id: 'a', start: 0, end: 10 }]).status, 'UNRESOLVED');
});
