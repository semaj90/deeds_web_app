import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPacketQuery, lookupTaskPackets, toPacketSummary } from './ace-packet-lookup-v1.mjs';

test('exactly one filter is required', () => {
  assert.throws(() => buildPacketQuery({}), /EXACTLY_ONE/);
  assert.throws(() => buildPacketQuery({ taskId: 'a', file: 'b' }), /EXACTLY_ONE/);
});

test('values are parameters, never part of the SQL text', () => {
  const q = buildPacketQuery({ file: "x'; DROP TABLE y; --", limit: 3 });
  assert.ok(!q.text.includes('DROP TABLE'));
  assert.equal(q.values.length, 3);
  assert.equal(q.values[2], 3);
});

test('the lookup runs inside a read-only transaction', async () => {
  const seen = [];
  const client = { query: async (sql) => { seen.push(String(sql).trim().split('\n')[0]); return { rows: [] }; }, release() {} };
  const result = await lookupTaskPackets({ keyword: 'Kanban' }, { pool: { connect: async () => client } });
  assert.deepEqual([seen[0], seen.at(-1), result.matched], ['BEGIN READ ONLY', 'ROLLBACK', 0]);
});

test('excerpt text is not returned', () => {
  const summary = toPacketSummary({ task_id: 'a', rows_for_task: '2', context_json: { excerpts: [{ path: 'p', text: 'secret' }] } });
  assert.ok(!JSON.stringify(summary).includes('secret'));
  assert.equal(summary.rowsForTask, 2);
});
