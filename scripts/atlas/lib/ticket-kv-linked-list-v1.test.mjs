import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTicketKvIndexV1, classifyTicketRootV1 } from './ticket-kv-linked-list-v1.mjs';

test('classifies roots deterministically', () => {
  assert.equal(classifyTicketRootV1('legal/openspec/changes/a/tasks.md'), 'legal/openspec/');
  assert.equal(classifyTicketRootV1('openspec/changes/b/tasks.md'), 'openspec/');
  assert.equal(classifyTicketRootV1('openspec/specs/openspec/changes/s/tasks.md'), 'openspec/specs/openspec/');
  assert.equal(classifyTicketRootV1('sveltekit-frontend/openspec/changes/c/tasks.md'), 'sveltekit-frontend/openspec/');
  assert.equal(
    classifyTicketRootV1('docs/phase-110-agentic-indexing/openspec/changes/d/tasks.md'),
    'docs/phase-110-agentic-indexing/openspec/'
  );
  assert.equal(
    classifyTicketRootV1('parent_atlas_tensor_residency_integration_v2/openspec/changes/e/tasks.md'),
    'parent_atlas_tensor_residency_integration_v2/openspec/'
  );
  assert.equal(classifyTicketRootV1('random/path/tasks.md'), 'other');
});

test('intrusive Int32Array linked list preserves FIFO order and quickHits bounds', () => {
  const tasks = [
    { source: 'openspec/changes/alpha/tasks.md', change: 'alpha', status: 'ACTIONABLE', id: 1 },
    { source: 'legal/openspec/changes/crime/tasks.md', change: 'crime', status: 'ACTIONABLE', id: 2 },
    { source: 'openspec/changes/alpha/tasks.md', change: 'alpha', status: 'ACTIONABLE', id: 3 },
    { source: 'openspec/changes/alpha/tasks.md', change: 'alpha', status: 'ACTIONABLE', id: 4 },
  ];
  const idx = buildTicketKvIndexV1(tasks);
  assert.equal(idx.canonicalAuthority, false);
  assert.equal(idx.writesPerformed, false);
  assert.equal(idx.itemCount, 4);
  assert.equal(idx.bucketCount, 2);

  const key = 'openspec/|alpha|ACTIONABLE';
  assert.equal(idx.sizeOf(key), 3);
  assert.deepEqual(idx.quickHits(key, 2).map((x) => x.value.id), [1, 3]);
  assert.deepEqual([...idx.iterBucket(key)].map((x) => x.value.id), [1, 3, 4]);
  assert.deepEqual(idx.quickHits('missing|key|X', 5), []);
});

test('partitionForWorkers assigns disjoint change groups balanced by LPT', () => {
  const tasks = [
    ...Array.from({ length: 10 }, () => ({ source: 'legal/openspec/changes/c1/tasks.md', change: 'c1', status: 'ACTIONABLE' })),
    ...Array.from({ length: 6 }, () => ({ source: 'openspec/changes/c2/tasks.md', change: 'c2', status: 'ACTIONABLE' })),
    ...Array.from({ length: 5 }, () => ({ source: 'openspec/changes/c3/tasks.md', change: 'c3', status: 'ACTIONABLE' })),
    ...Array.from({ length: 99 }, () => ({ source: 'openspec/changes/c4/tasks.md', change: 'c4', status: 'DONE' })),
  ];
  const idx = buildTicketKvIndexV1(tasks);
  const plan = idx.partitionForWorkers(2, { onlyState: 'ACTIONABLE' });
  assert.equal(plan.totalTasks, 21);
  assert.equal(plan.canonicalAuthority, false);
  const seen = new Set();
  for (const s of plan.shards) {
    for (const c of s.changes) {
      assert.equal(seen.has(c), false, `duplicate change ${c} across shards`);
      seen.add(c);
    }
  }
  assert.deepEqual(plan.shards.map((s) => s.totalTasks), [10, 11]);
});
