import test from 'node:test';
import assert from 'node:assert/strict';
import { checkHistory } from './ldr-daily-check-v1.mjs';

const env = { LDR_BASE_URL:'http://127.0.0.1:5000' };
test('daily LDR reads only bounded history and returns no history data', async () => {
  const calls = [];
  const result = await checkHistory('.', env, async url => {
    calls.push(String(url));
    return Response.json({items:[{query:'private'}]});
  });
  assert.deepEqual(calls,['http://127.0.0.1:5000/history/api?limit=1']);
  assert.equal(result,'HISTORY_READABLE');
});
test('remote endpoint refused before network access',async () => {
  assert.equal(await checkHistory('.', {LDR_BASE_URL:'https://example.org'},()=>assert.fail()),'REFUSED_ENDPOINT');
});
test('login wall and malformed history are not health proofs',async () => {
  await assert.rejects(checkHistory('.',env,async()=>new Response(null,{status:302})),/AUTH_REQUIRED/);
  assert.equal(await checkHistory('.',env,async()=>Response.json({})),'INVALID_HISTORY');
});
