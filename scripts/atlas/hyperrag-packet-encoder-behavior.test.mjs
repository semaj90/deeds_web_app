import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeHyperragPacketV1, buildHyperragMsgpackPayloadV1, verifyHyperragMsgpackBundleV1 } from './lib/hyperrag-packet-encoder-v1.mjs';

const mk = (key, extra = {}) => ({ packet_key: key, source_ref: 'a.ts', feature_id: 'f', used_concepts: ['ATLASDOM:x', 'OBO:y', 'OBO:z'],
  ast_symbols: ['s1', 's2'], acp: { trace_id: `t-${key}` }, provenance: { source_revision: 'sha256:abc' }, ...extra });
const sha = (b) => createHash('sha256').update(b).digest('hex');
function bundle(keys) {
  const enc = keys.map((k) => encodeHyperragPacketV1(mk(k)));
  let off = 0;
  const manifest = enc.map((e, i) => { const m = { packet_key: keys[i], offset: off, length: e.msgpackBytes.length, checksum_sha256: e.checksum }; off += e.msgpackBytes.length; return m; });
  return { buf: Buffer.concat(enc.map((e) => e.msgpackBytes)), manifest };
}

test('multi-packet bundle round-trips with member lists preserved', () => {
  const { buf, manifest } = bundle(['p1', 'p2', 'p3']);
  const v = verifyHyperragMsgpackBundleV1(buf, manifest);
  assert.equal(v.verifiedCount, 3);
  assert.deepEqual(v.decodedPackets[1].used_concepts, ['ATLASDOM:x', 'OBO:y', 'OBO:z']);
});

test('encoding is deterministic and drops fields outside the contract', () => {
  const a = encodeHyperragPacketV1(mk('p1', { hiddenThoughts: 'x', kv_cache: [1], tensor: [2] }));
  const b = encodeHyperragPacketV1(mk('p1'));
  assert.equal(a.checksum, b.checksum);
  const keys = Object.keys(buildHyperragMsgpackPayloadV1(mk('p1', { hiddenThoughts: 'x' })));
  for (const banned of ['hiddenThoughts', 'chainOfThought', 'kv_cache', 'tensor']) assert.ok(!keys.includes(banned));
});

test('truncated payload is rejected', () => {
  const { buf, manifest } = bundle(['p1', 'p2']);
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf.subarray(0, buf.length - 3), manifest), /OUT_OF_BOUNDS/);
});

test('corrupted byte is rejected by checksum', () => {
  const { buf, manifest } = bundle(['p1']);
  const bad = Buffer.from(buf); bad[5] ^= 0xff;
  assert.throws(() => verifyHyperragMsgpackBundleV1(bad, manifest), /CHECKSUM_MISMATCH/);
});

test('trailing bytes, offset gap, duplicate key and empty manifest are rejected', () => {
  const { buf, manifest } = bundle(['p1', 'p2']);
  assert.throws(() => verifyHyperragMsgpackBundleV1(Buffer.concat([buf, Buffer.from([0])]), manifest), /TRAILING_BYTES/);
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf, [manifest[0], { ...manifest[1], offset: manifest[1].offset + 1 }]), /OFFSET_GAP_OR_OVERLAP/);
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf, [manifest[0], { ...manifest[1], packet_key: 'p1' }]), /DUPLICATE_OR_EMPTY_KEY/);
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf, []), /ENTRIES_REQUIRED/);
  assert.throws(() => verifyHyperragMsgpackBundleV1(new Uint8Array(buf), manifest), /BUFFER_REQUIRED/);
});

test('manifest naming a different packet than the bytes is rejected', () => {
  const { buf, manifest } = bundle(['p1']);
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf, [{ ...manifest[0], packet_key: 'other' }]), /IDENTITY_MISMATCH/);
});

test('swapped segments fail identity or checksum, never decode silently', () => {
  const { buf, manifest } = bundle(['p1', 'p2']);
  const swapped = [{ ...manifest[0], packet_key: 'p2' }, { ...manifest[1], packet_key: 'p1' }];
  assert.throws(() => verifyHyperragMsgpackBundleV1(buf, swapped), /IDENTITY_MISMATCH/);
});
