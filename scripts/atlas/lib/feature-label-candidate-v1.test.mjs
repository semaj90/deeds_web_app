import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { proposeFunctionalLabelsV1, pickFeatureLabelV1 } from './feature-label-candidate-v1.mjs';
import { sampleInventory, evaluateInventory } from '../feature-label-tournament-dryrun-v1.mjs';
import { signalMaskV1 } from './feature-label-evidence-row-v1.mjs';

const entries = [{ key: 'retrieval', aliases: ['search'] }, { key: 'graph', aliases: ['topology'] }];
const source = 'sveltekit-frontend/src/lib/server/atlas/prompt-mapper.ts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const identity = {
  packet_key: 'packet:example', source_ref: source, workspace_revision_key: 'sha256:' + sha('fixture'),
  source_revision: 'sha256:' + sha(readFileSync(new URL('../../../' + source, import.meta.url))),
};

test('proxies and filenames never nominate a label', () => {
  const aliases = ['title', 'search', 'proto', '42'];
  assert.deepEqual(proposeFunctionalLabelsV1({ SYMBOL: 'Search.ts|src/search|title:search|title-deadbeef|proto:search|42' },
    [{ key: 'retrieval', aliases }], source), []);
});

test('two independent candidates tie regardless of order, casing and duplicate votes', () => {
  const select = SYMBOL => pickFeatureLabelV1({ packet_key: identity.packet_key, source_ref: source,
    candidates: proposeFunctionalLabelsV1({ SYMBOL, IMPORT: 'search' }, entries, source) });
  const result = select('search|Search|topology');
  assert.deepEqual(result, select('topology|Search|search|Search'));
  assert.equal(result.status, 'TIE');
  assert.equal(result.confidence, null);
  assert.deepEqual(result.topK.map(c => [c.label, c.score]), [['graph', 0.5], ['retrieval', 0.5]]);
});

test('historical preview rejects stale bytes and duplicate identities', async () => {
  const stale = { ...identity, source_revision: 'sha256:' + sha('other') };
  assert.equal((await sampleInventory([stale])).excluded.REVISION_MISMATCH, 1);
  await assert.rejects(sampleInventory([identity, identity]), /DUPLICATE_PACKET_KEY/);
  const sample = await sampleInventory([identity]);
  const bytes = readFileSync(new URL('../../../' + source, import.meta.url));
  assert.ok(sample.packets[0].witnesses.length);
  for (const w of sample.packets[0].witnesses) assert.equal(sha(bytes.subarray(w.byteStart, w.byteEnd)), w.spanSha256);
});

test('preview separates absence from support and refuses cross-workspace joins', () => {
  const fixture = { identity, witnesses: [{ field: 'SYMBOL', value: 'search' }] };
  const run = packets => evaluateInventory({ packets, excluded: {} });
  const receipt = run([fixture]);
  assert.equal(receipt.admitted || receipt.trainingEligible || receipt.writesPerformed, false);
  const { row, mask } = receipt.results[0].evidence[0];
  assert.equal(mask, signalMaskV1(row.features));
  assert.equal(row.features.ast_symbol_support, 1);
  assert.equal(row.features.eg2_label_cosine, null);
  assert.equal(row.null_reasons.eg2_label_cosine, 'NOT_ADMITTED');
  assert.throws(() => run([fixture, { identity: { ...identity, packet_key: 'packet:b', workspace_revision_key: 'sha256:' + sha('b') } }]),
    /MIXED_WORKSPACE_REVISIONS/);
});
