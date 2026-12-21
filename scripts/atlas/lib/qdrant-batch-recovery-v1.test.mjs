import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  assertAllowedCollectionV1,
  assertCheckpointResumeCompatibleV1,
  CHECKPOINT_STATES_V1,
  fetchWithRetryV1,
  parseBatchSizeV1,
  parseRetryAfterMsV1,
  verifyDenseVectorReadbackV1,
  writeCheckpointAtomicV1,
} from './qdrant-batch-recovery-v1.mjs';

test('fetchWithRetryV1 creates a fresh AbortSignal per attempt and retries TimeoutError', async () => {
  const seenSignals = [];
  let calls = 0;
  const delays = [];
  const res = await fetchWithRetryV1(
    'http://127.0.0.1:6333/collections/x/points',
    { method: 'PUT' },
    {
      maxAttempts: 3,
      timeoutMs: 5000,
      replaySafe: true,
      randomFn: () => 0,
      sleepImpl: async (ms) => { delays.push(ms); },
      fetchImpl: async (_url, init) => {
        calls++;
        seenSignals.push(init.signal);
        if (calls === 1) {
          const e = new Error('timeout');
          e.name = 'TimeoutError';
          throw e;
        }
        return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.notEqual(seenSignals[0], seenSignals[1]);
  assert.equal(seenSignals[1].aborted, false);
  assert.deepEqual(delays, [1000]);
});

test('fetchWithRetryV1 retries 429 honoring Retry-After and stops on 400', async () => {
  let calls = 0;
  const delays = [];
  let cancelled = false;
  const res = await fetchWithRetryV1(
    'http://127.0.0.1:6333/test',
    { method: 'PUT' },
    {
      maxAttempts: 4,
      replaySafe: true,
      randomFn: () => 0,
      sleepImpl: async (ms) => { delays.push(ms); },
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          return {
            ok: false,
            status: 429,
            headers: new Headers({ 'retry-after': '2' }),
            body: { cancel: async () => { cancelled = true; } },
          };
        }
        return new Response('ok', { status: 200 });
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(cancelled, true);
  assert.deepEqual(delays, [2000]);

  let badCalls = 0;
  await assert.rejects(
    () => fetchWithRetryV1('http://127.0.0.1:6333/bad', { method: 'PUT' }, {
      maxAttempts: 3,
      replaySafe: true,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        badCalls++;
        return new Response('bad request', { status: 400 });
      },
    }),
    /HTTP_400/,
  );
  assert.equal(badCalls, 1);
});

test('fetchWithRetryV1 refuses retries when replaySafe is false or caller aborts', async () => {
  let calls = 0;
  await assert.rejects(
    () => fetchWithRetryV1('http://127.0.0.1:6333/x', { method: 'POST' }, {
      maxAttempts: 3,
      replaySafe: false,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        calls++;
        return new Response('err', { status: 503 });
      },
    }),
    /HTTP_503/,
  );
  assert.equal(calls, 1);

  const ac = new AbortController();
  ac.abort(new Error('operator stop'));
  await assert.rejects(
    () => fetchWithRetryV1('http://127.0.0.1:6333/x', { method: 'PUT', signal: ac.signal }, {
      maxAttempts: 3,
      replaySafe: true,
      sleepImpl: async () => {},
      fetchImpl: async () => new Response('ok', { status: 200 }),
    }),
  );
});

test('collection allowlist, batch size, retry-after, vector readback, and atomic checkpoint', () => {
  assert.equal(assertAllowedCollectionV1('atlas_codebase_eg2_mrl_v1'), 'atlas_codebase_eg2_mrl_v1');
  assert.throws(() => assertAllowedCollectionV1('arbitrary_collection'), /NOT_ALLOWED/);
  assert.equal(parseBatchSizeV1(undefined), 128);
  assert.equal(parseBatchSizeV1('64'), 64);
  assert.throws(() => parseBatchSizeV1('512'), /BATCH_SIZE_INVALID/);
  assert.equal(parseRetryAfterMsV1('5'), 5000);
  assert.equal(parseRetryAfterMsV1('999'), 30_000);

  const v256 = Array(256).fill(0.0625);
  const v768 = Array(768).fill(0.036);
  assert.deepEqual(verifyDenseVectorReadbackV1({ eg2_256: v256, eg2_768: v768 }, { eg2_256: v256, eg2_768: v768 }), { ok: true, reason: null });
  const bad = verifyDenseVectorReadbackV1({ eg2_256: v256, eg2_768: v768 }, { eg2_256: v256.map((x, i) => (i === 0 ? x + 0.01 : x)), eg2_768: v768 });
  assert.equal(bad.ok, false);

  const dir = mkdtempSync(path.join(os.tmpdir(), 'atlas-ckpt-'));
  try {
    const ckptPath = path.join(dir, 'checkpoint.json');
    const ckpt = {
      schema: 'atlas.eg2-projection-checkpoint.v1',
      collection: 'atlas_codebase_eg2_mrl_v1',
      manifestSha256: 'sha256:aaa',
      workspaceRevision: 'sha256:bbb',
      batchOrdinal: 1,
      acknowledgedPoints: 128,
      status: 'CHECKPOINT_SEALED',
    };
    writeCheckpointAtomicV1(ckptPath, ckpt);
    const parsed = JSON.parse(readFileSync(ckptPath, 'utf8'));
    assert.equal(parsed.acknowledgedPoints, 128);
    assert.equal(CHECKPOINT_STATES_V1.length, 6);
    assert.equal(assertCheckpointResumeCompatibleV1(parsed, { collection: 'atlas_codebase_eg2_mrl_v1', manifestSha256: 'sha256:aaa', workspaceRevision: 'sha256:bbb' }), true);
    assert.throws(() => assertCheckpointResumeCompatibleV1(parsed, { collection: 'atlas_codebase_eg2_mrl_v1', manifestSha256: 'sha256:zzz', workspaceRevision: 'sha256:bbb' }), /MANIFEST_CHECKSUM_MISMATCH/);
    assert.throws(() => assertCheckpointResumeCompatibleV1(parsed, { collection: 'atlas_codebase_eg2_mrl_v1', manifestSha256: 'sha256:aaa', workspaceRevision: 'sha256:zzz' }), /WORKSPACE_REVISION_MISMATCH/);
    assert.throws(() => assertCheckpointResumeCompatibleV1(parsed, { collection: 'other_col', manifestSha256: 'sha256:aaa', workspaceRevision: 'sha256:bbb' }), /COLLECTION_MISMATCH/);
    assert.equal(assertCheckpointResumeCompatibleV1({ ...parsed, status: 'ACKNOWLEDGED' }, { collection: 'atlas_codebase_eg2_mrl_v1', manifestSha256: 'sha256:aaa', workspaceRevision: 'sha256:bbb' }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fetchWithRetryV1 retries ECONNRESET on replay-safe upsert', async () => {
  let calls = 0;
  const res = await fetchWithRetryV1(
    'http://127.0.0.1:6333/collections/x/points?wait=true',
    { method: 'PUT' },
    {
      maxAttempts: 3,
      replaySafe: true,
      randomFn: () => 0,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        calls++;
        if (calls === 1) {
          const e = new TypeError('fetch failed');
          e.cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
          throw e;
        }
        return new Response(JSON.stringify({ result: { status: 'completed' } }), { status: 200 });
      },
    },
  );
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});
