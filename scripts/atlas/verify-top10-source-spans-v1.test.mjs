import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifySymbolSpans, verifyTop10 } from './verify-top10-source-spans-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
test('verifies UTF-8 byte offsets and refuses altered names and ranges', () => {
  const bytes = Buffer.from('é foo');
  const evidence = { name: 'foo', startByte: 3, endByte: 6, nameStartByte: 3, nameEndByte: 6 };
  assert.deepEqual(verifySymbolSpans(bytes, [{ evidence }]), { verified: 1, failures: [] });
  assert.deepEqual(verifySymbolSpans(bytes, [{ evidence: { ...evidence, name: 'bar' } }]).failures, ['NAME_BYTES_MISMATCH']);
  assert.deepEqual(verifySymbolSpans(bytes, [{ evidence: { ...evidence, endByte: 99 } }]).failures, ['INVALID_SPAN']);
});
test('refuses traversal, duplicate sources and a changed query', () => {
  const report = { schema: 'atlas.query-top10-cheirank.v1', query: 'q', queryChecksum: sha('q'),
    results: [{ sourceRef: '../outside', alignment: { state: 'PROPOSAL_ONLY' } }] };
  assert.equal(verifyTop10(report, process.cwd())[0].state, 'FAILED');
  assert.throws(() => verifyTop10({ ...report, results: [...report.results, ...report.results] }, process.cwd()), /DUPLICATE_SOURCE/);
  assert.throws(() => verifyTop10({ ...report, query: 'other' }, process.cwd()), /INVALID_REPORT/);
});
