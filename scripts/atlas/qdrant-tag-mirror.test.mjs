import test from 'node:test';
import assert from 'node:assert/strict';
import { applySingleQdrantPatchV1, createQdrantTagMirrorClientV1 } from './qdrant-tag-mirror.mjs';

test('64-bit numeric point IDs are sent verbatim without Number() rounding', async () => {
  const largeId = '1844674407370955161'; // exceeds Number.MAX_SAFE_INTEGER (9007199254740991)
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init.body });
    if (url.endsWith('/points')) {
      return new Response(`{"result":[{"id":${largeId},"payload":{"packet_key":"old"}}],"status":"ok"}`, { status: 200 });
    }
    return new Response('{"result":{"status":"completed"},"status":"ok"}', { status: 200 });
  };
  const client = createQdrantTagMirrorClientV1({ url: 'http://127.0.0.1:6333', fetchImpl });
  const outcome = await applySingleQdrantPatchV1({
    client,
    collection: 'codebase_chunks_eg2_768_turbo8',
    pointId: largeId,
    patch: { packet_key: 'pkt:1' },
  });

  assert.deepEqual(outcome, { status: 'PATCHED', pointId: largeId });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.includes(`"ids":[${largeId}]`), `read body lost precision: ${calls[0].body}`);
  assert.ok(calls[1].body.includes(`"points":[${largeId}]`), `write body lost precision: ${calls[1].body}`);
});

test('missing Qdrant points are skipped as POINT_MISSING and never trigger setPayload', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init.body });
    return new Response('{"result":[],"status":"ok"}', { status: 200 });
  };
  const client = createQdrantTagMirrorClientV1({ url: 'http://127.0.0.1:6333', fetchImpl });
  const outcome = await applySingleQdrantPatchV1({
    client,
    collection: 'codebase_chunks_eg2_768_turbo8',
    pointId: '1844674407370955161',
    patch: { packet_key: 'pkt:1' },
  });

  assert.deepEqual(outcome, { status: 'POINT_MISSING', pointId: '1844674407370955161' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/points'));
});
