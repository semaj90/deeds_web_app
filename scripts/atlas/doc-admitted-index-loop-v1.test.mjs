import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { descendingKey, loadConfig, rank, recordRunEvidence, sha256, verifyEnvelope } from './doc-admitted-index-loop-v1.mjs';

test('the .okf contract parses and stays proposal-only', async () => {
  const cfg = await loadConfig();
  assert.equal(cfg.writes, 'files_under_tmp_only');
});

test('radix keys order float32 scores from high to low, including negatives and zero', () => {
  const scores = [0.9, 0.5, 1e-7, 0, -1e-7, -0.5, -1];
  const keys = scores.map(descendingKey);
  for (let i = 1; i < keys.length; i += 1) assert.ok(keys[i - 1] < keys[i], `${scores[i - 1]} before ${scores[i]}`);
  assert.equal(descendingKey(-0), descendingKey(0));
  assert.throws(() => descendingKey(Number.NaN), /SCORE_NOT_FINITE/);
});

test('ties keep the lower ordinal first', () => {
  assert.deepEqual(rank([[0, 1], [1, 0], [1, 0]], [1, 0], 3).map((h) => h.ordinal), [1, 2, 0]);
});

test('a changed chunk or a shifted span is refused', () => {
  const page = Buffer.from('héllo world');
  const chunk = { ordinal: 0, text: 'héllo', startByte: 0, endByte: 6, chunkChecksum: sha256('héllo') };
  assert.equal(verifyEnvelope({ chunks: [chunk] }, page).length, 1);
  assert.throws(() => verifyEnvelope({ chunks: [{ ...chunk, text: 'hello' }] }, page), /CHECKSUM/);
  assert.throws(() => verifyEnvelope({ chunks: [{ ...chunk, endByte: 5 }] }, page), /SPAN/);
});

test('a run becomes evidence receipts once, and only returned, unchanged passages are cited', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'run-evidence-'));
  mkdirSync(path.join(root, 'doc'));
  writeFileSync(path.join(root, 'doc/page.md'), 'intro\nsend a POST request\nend\n');
  const text = 'send a POST request\n';
  const receipt = { eventId: 'a'.repeat(64), source: { envelopes: 'doc/envelopes.json' }, emptyCodeBlocks: 2,
    chunks: [{ startByte: 6, endByte: 6 + text.length, textSha256: sha256(text) }],
    hits: [{ query: 'how to send?', top: [{ ordinal: 0 }] }] };
  const agent = { question: 'how to send?', cited: [0, 7], returned: [0] };

  const first = recordRunEvidence(root, receipt, agent);
  assert.deepEqual(first.claims, ['[x] Q1', '[~] A1', '[ ] G1']);
  assert.equal(first.appended, 3);
  assert.equal(recordRunEvidence(root, receipt, agent).appended, 0);

  writeFileSync(path.join(root, 'doc/page.md'), 'intro\nsend a PUT request!\nend\n');
  assert.deepEqual(recordRunEvidence(root, receipt).claims, ['[ ] Q1', '[ ] G1']);
});
