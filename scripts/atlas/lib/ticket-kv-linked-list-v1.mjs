/**
 * Flat-array intrusive KV linked-list index for OpenSpec / Kanban tickets.
 * Mirrors python/atlas_compute/radix_kv_linked_list_v1.py using Int32Array
 * head/tail/next links (-1 sentinel) for cache-friendly O(1) bucket lookup and
 * collision-free multi-core shard partitioning.
 *
 * Strictly read-only / non-authoritative: canonicalAuthority=false, writesPerformed=false.
 */

export const MAX_TICKET_INDEX_ITEMS_V1 = 50_000;

export function classifyTicketRootV1(sourceRef) {
  const s = String(sourceRef ?? '').replaceAll('\\', '/');
  if (s.startsWith('legal/openspec/')) return 'legal/openspec/';
  if (s.startsWith('sveltekit-frontend/openspec/')) return 'sveltekit-frontend/openspec/';
  if (s.startsWith('docs/phase-110-agentic-indexing/openspec/')) return 'docs/phase-110-agentic-indexing/openspec/';
  if (s.startsWith('parent_atlas_tensor_residency_integration_v2/openspec/')) return 'parent_atlas_tensor_residency_integration_v2/openspec/';
  if (s.startsWith('openspec/specs/openspec/')) return 'openspec/specs/openspec/';
  if (s.startsWith('openspec/')) return 'openspec/';
  return 'other';
}

export function buildTicketKvIndexV1(tasks, { keyFn } = {}) {
  if (!Array.isArray(tasks)) throw new TypeError('tasks must be an array');
  if (tasks.length > MAX_TICKET_INDEX_ITEMS_V1) {
    throw new RangeError(`task count ${tasks.length} exceeds cap ${MAX_TICKET_INDEX_ITEMS_V1}`);
  }

  const getKey =
    keyFn ??
    ((t) => {
      const root = classifyTicketRootV1(t.source ?? t.sourcePath ?? t.taskRef);
      const change = String(t.change ?? 'unknown').trim() || 'unknown';
      const state = String(t.status ?? t.executionState ?? t.classification ?? 'UNKNOWN').trim();
      return `${root}|${change}|${state}`;
    });

  const n = tasks.length;
  const nextIdx = new Int32Array(n).fill(-1);
  const bucketHead = new Map();
  const bucketTail = new Map();
  const bucketCount = new Map();

  for (let i = 0; i < n; i++) {
    const key = getKey(tasks[i]);
    if (!bucketHead.has(key)) {
      bucketHead.set(key, i);
      bucketTail.set(key, i);
      bucketCount.set(key, 1);
    } else {
      const tail = bucketTail.get(key);
      nextIdx[tail] = i;
      bucketTail.set(key, i);
      bucketCount.set(key, bucketCount.get(key) + 1);
    }
  }

  function* iterBucket(key) {
    let cur = bucketHead.has(key) ? bucketHead.get(key) : -1;
    while (cur !== -1) {
      yield { index: cur, key, value: tasks[cur] };
      cur = nextIdx[cur];
    }
  }

  function quickHits(key, limit = 10) {
    if (!Number.isInteger(limit) || limit < 0) throw new RangeError('limit must be a non-negative integer');
    const out = [];
    for (const item of iterBucket(key)) {
      if (out.length >= limit) break;
      out.push(item);
    }
    return out;
  }

  /**
   * Longest-processing-time (LPT) greedy bin packing by (root|change) group so no
   * two worker shards ever touch the same change's tasks.md concurrently.
   */
  function partitionForWorkers(workerCount = 4, { onlyState = null } = {}) {
    if (!Number.isInteger(workerCount) || workerCount < 1 || workerCount > 64) {
      throw new RangeError('workerCount must be an integer in 1..64');
    }

    const changeBuckets = new Map();
    for (const [key, count] of bucketCount.entries()) {
      const parts = key.split('|');
      const state = parts[2] ?? '';
      if (onlyState && state !== onlyState) continue;
      const changeKey = `${parts[0]}|${parts[1]}`;
      if (!changeBuckets.has(changeKey)) {
        changeBuckets.set(changeKey, { changeKey, count: 0, bucketKeys: [] });
      }
      const entry = changeBuckets.get(changeKey);
      entry.count += count;
      entry.bucketKeys.push(key);
    }

    const sortedGroups = [...changeBuckets.values()].sort(
      (a, b) => b.count - a.count || a.changeKey.localeCompare(b.changeKey)
    );

    const shards = Array.from({ length: workerCount }, (_, workerId) => ({
      workerId,
      totalTasks: 0,
      changes: [],
      bucketKeys: [],
    }));

    for (const group of sortedGroups) {
      // Pick lightest shard (deterministic tie-break on lowest workerId)
      let target = shards[0];
      for (let i = 1; i < shards.length; i++) {
        if (shards[i].totalTasks < target.totalTasks) target = shards[i];
      }
      target.totalTasks += group.count;
      target.changes.push(group.changeKey);
      target.bucketKeys.push(...group.bucketKeys);
    }

    return {
      schema: 'atlas.ticket-kv-worker-shards.v1',
      workerCount,
      onlyState,
      totalTasks: shards.reduce((sum, s) => sum + s.totalTasks, 0),
      canonicalAuthority: false,
      writesPerformed: false,
      shards,
    };
  }

  return {
    schema: 'atlas.ticket-kv-linked-list.v1',
    itemCount: n,
    bucketCount: bucketHead.size,
    nextIdx,
    canonicalAuthority: false,
    writesPerformed: false,
    keys: () => [...bucketHead.keys()].sort(),
    sizeOf: (key) => bucketCount.get(key) ?? 0,
    iterBucket,
    quickHits,
    partitionForWorkers,
  };
}
