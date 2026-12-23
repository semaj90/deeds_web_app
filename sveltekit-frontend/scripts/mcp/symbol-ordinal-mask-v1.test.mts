import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeOrdinalMasksV1, decodeOrdinalMasksV1, assertSameOrdinalMapV1,
} from '../../src/lib/server/atlas/indexing/symbol-ace-align-v1.js';

function symbols(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    name: `symbol${i}`, nameStartByte: i * 10, nameEndByte: i * 10 + 3,
    alignment: i % 2 ? 'CST_ONLY' : 'ALIGNED',
    recommendation: i % 2 ? 'NOMINATE_SYMBOL' : 'NO_ACTION',
    registryState: i % 2 ? 'NOT_REGISTERED' : 'CURRENT',
  }));
}

test('ordinal masks round-trip boundary lengths and retain distinct states', () => {
  for (const count of [0, 1, 7, 8, 9, 15, 16, 17, 100]) {
    const rows = symbols(count);
    const masks = encodeOrdinalMasksV1('sha256:source', rows);
    const decoded = decodeOrdinalMasksV1(masks);
    assert.deepEqual(decoded.aligned, rows.map(r => r.alignment === 'ALIGNED'));
    assert.deepEqual(decoded.needsAction, rows.map(r => r.recommendation !== 'NO_ACTION'));
    assert.deepEqual(decoded.registryState, rows.map(r => r.registryState));
    assertSameOrdinalMapV1(masks, encodeOrdinalMasksV1('sha256:source', rows));
  }
});

test('ordinal masks reject dirty tails, unknown states, and reordered identities', () => {
  const rows = symbols(1);
  const masks = encodeOrdinalMasksV1('sha256:source', rows);
  assert.throws(() => decodeOrdinalMasksV1({ ...masks, alignedHex: '81' }), /DIRTY_TAIL/);
  assert.throws(() => decodeOrdinalMasksV1({ ...masks, registryStateNibblesHex: '11' }), /DIRTY_TAIL/);
  assert.throws(() => decodeOrdinalMasksV1({ ...masks, registryStateNibblesHex: '0f' }), /UNKNOWN_STATE/);
  const pair = symbols(2);
  assert.throws(() => assertSameOrdinalMapV1(encodeOrdinalMasksV1('sha256:source', pair),
    encodeOrdinalMasksV1('sha256:source', [...pair].reverse())), /ORDINAL_MAP_MISMATCH/);
});
