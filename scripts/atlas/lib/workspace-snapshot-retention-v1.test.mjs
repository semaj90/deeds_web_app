import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applySnapshotRetentionV1, planSnapshotRetentionV1 } from './workspace-snapshot-retention-v1.mjs';

const h = (c) => c.repeat(64);

function seed(root, name, ageMs) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'f.txt'), 'x'.repeat(100));
  const t = new Date(Date.now() - ageMs);
  utimesSync(dir, t, t);
  return dir;
}

test('keeps current + latest roots, prunes superseded roots and stale partials only on apply', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'snap-ret-'));
  try {
    const current = seed(root, h('a'), 5_000);
    seed(root, h('b'), 10_000);
    const old = seed(root, h('c'), 9_000_000);
    const stalePartial = seed(root, `${h('d')}.partial-123`, 2 * 60 * 60 * 1000);
    const freshPartial = seed(root, `${h('e')}.partial-456`, 1_000);

    const plan = planSnapshotRetentionV1({ snapshotsRoot: root, keepRevision: `sha256:${h('a')}`, keepLatest: 2 });
    assert.deepEqual(plan.prune.map((e) => e.name).sort(), [h('c'), `${h('d')}.partial-123`].sort());
    assert.ok(plan.reclaimBytes >= 200);

    const dry = applySnapshotRetentionV1(plan, { apply: false, snapshotsRoot: root });
    assert.equal(dry.applied, false);
    assert.ok(existsSync(old) && existsSync(stalePartial));

    const real = applySnapshotRetentionV1(plan, { apply: true, snapshotsRoot: root });
    assert.equal(real.removed.length, 2);
    assert.ok(existsSync(current) && existsSync(freshPartial));
    assert.ok(!existsSync(old) && !existsSync(stalePartial));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('never prunes the current admitted revision even when it is the oldest', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'snap-ret-'));
  try {
    seed(root, h('a'), 9_000_000);
    seed(root, h('b'), 1_000);
    seed(root, h('c'), 2_000);
    const plan = planSnapshotRetentionV1({ snapshotsRoot: root, keepRevision: h('a'), keepLatest: 1 });
    assert.ok(plan.keep.some((e) => e.name === h('a') && e.reason === 'CURRENT_ADMITTED_REVISION'));
    assert.ok(!plan.prune.some((e) => e.name === h('a')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
