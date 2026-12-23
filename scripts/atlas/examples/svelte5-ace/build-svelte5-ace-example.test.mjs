import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildExample } from './build-svelte5-ace-example.mjs';
const sha = x => 'sha256:' + createHash('sha256').update(x).digest('hex');
const stable = x => JSON.stringify(x, (_k,v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k,v[k]])) : v);
const capture = Buffer.from('é\n## What is SvelteKit?\n<script>let a = $state(0)</script>');
const ontology = Buffer.from('[Term]\nid: ATLASDOM:frontend\n\n[Term]\nid: ATLASDOM:frontend.sveltekit\n');
const metadata = {raw_checksum:sha(capture).slice(7),requested_url:'https://svelte.dev/docs/kit/llms.txt'};
test('byte spans and deterministic packet checksum', () => {
  const x = buildExample(capture,ontology,metadata);
  for (const e of x.evidence) {
    assert.equal(capture.subarray(e.span.start,e.span.end).toString(),e.surface);
    assert.equal(sha(capture.subarray(e.span.start,e.span.end)),e.digest);
  }
  const {integrity,...body} = x.packet;
  assert.equal(integrity.packet_checksum,sha(stable(body)));
  assert.deepEqual(x,buildExample(capture,ontology,metadata));
  assert.ok(x.tuples.every(t => t.evidenceState === 'GATED'));
  assert.equal(x.productionAdmission,false);
});
test('reject changed capture and missing ontology term', () => {
  assert.throws(() => buildExample(Buffer.from('changed'),ontology,metadata), /CAPTURE_CHECKSUM_MISMATCH/);
  assert.throws(() => buildExample(capture,Buffer.from('missing'),metadata), /ONTOLOGY_ID_MISSING/);
});
test('shipped example packet integrity', () => {
  const x = JSON.parse(readFileSync(new URL('./example/svelte5-ace-proposal.json',import.meta.url)));
  const {integrity,...body} = x.packet;
  assert.equal(integrity.packet_checksum,sha(stable(body)));
  assert.equal(x.tuples.length,2);
  assert.equal(x.trainingEligible,false);
});
