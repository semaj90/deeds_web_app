/**
 * Retention planner for `.tmp/workspace-source-snapshots/<sha256>` materialized roots.
 *
 * Each distinct admitted snapshotRevision materializes a full source copy (~0.5 GiB, ~33k files).
 * Without retention every workspace revision change adds another copy, and an interrupted run leaves
 * a `<sha256>.partial-<pid>` stage directory behind. Materialized roots are derived, rebuildable
 * scratch (the sealed manifest in docs/reports/workspace-source-snapshots stays untouched).
 *
 * `planSnapshotRetentionV1` is read-only. `applySnapshotRetentionV1` deletes only the planned
 * entries, and only when the caller passes `apply: true`.
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT_NAME = /^[a-f0-9]{64}$/;
const PARTIAL_NAME = /^[a-f0-9]{64}\.partial-\d+$/;
export const SNAPSHOT_PARTIAL_MIN_AGE_MS = 60 * 60 * 1000;

function sizeBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) { try { total += statSync(full).size; } catch { /* ignore */ } }
    }
  }
  return total;
}

export function planSnapshotRetentionV1({
  snapshotsRoot,
  keepRevision,
  keepLatest = 2,
  nowMs = Date.now(),
  partialMinAgeMs = SNAPSHOT_PARTIAL_MIN_AGE_MS,
  measure = true,
}) {
  if (!snapshotsRoot) throw new Error('SNAPSHOT_RETENTION_ROOT_REQUIRED');
  if (!Number.isInteger(keepLatest) || keepLatest < 1) throw new Error('SNAPSHOT_RETENTION_KEEP_INVALID');
  const keepName = typeof keepRevision === 'string' ? keepRevision.replace(/^sha256:/, '') : null;
  if (!existsSync(snapshotsRoot)) return { keep: [], prune: [], reclaimBytes: 0 };

  const entries = readdirSync(snapshotsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && (ROOT_NAME.test(entry.name) || PARTIAL_NAME.test(entry.name)))
    .map((entry) => {
      const full = path.join(snapshotsRoot, entry.name);
      return { name: entry.name, full, mtimeMs: statSync(full).mtimeMs, partial: PARTIAL_NAME.test(entry.name) };
    });

  const roots = entries.filter((entry) => !entry.partial).sort((a, b) => b.mtimeMs - a.mtimeMs);
  const keepRoots = new Set(roots.slice(0, keepLatest).map((entry) => entry.name));
  if (keepName) keepRoots.add(keepName);

  const keep = [];
  const prune = [];
  for (const entry of entries) {
    if (entry.partial) {
      if (nowMs - entry.mtimeMs >= partialMinAgeMs) prune.push({ ...entry, reason: 'STALE_PARTIAL_STAGE' });
      else keep.push({ ...entry, reason: 'PARTIAL_TOO_RECENT' });
    } else if (keepRoots.has(entry.name)) {
      keep.push({ ...entry, reason: entry.name === keepName ? 'CURRENT_ADMITTED_REVISION' : 'RECENT_ROOT' });
    } else {
      prune.push({ ...entry, reason: 'SUPERSEDED_MATERIALIZED_ROOT' });
    }
  }
  let reclaimBytes = 0;
  if (measure) for (const entry of prune) { entry.bytes = sizeBytes(entry.full); reclaimBytes += entry.bytes; }
  return { keep, prune, reclaimBytes };
}

export function applySnapshotRetentionV1(plan, { apply = false, snapshotsRoot } = {}) {
  const resolvedRoot = path.resolve(snapshotsRoot ?? '');
  const removed = [];
  if (!apply) return { applied: false, removed };
  for (const entry of plan.prune) {
    const resolved = path.resolve(entry.full);
    if (path.dirname(resolved) !== resolvedRoot) throw new Error('SNAPSHOT_RETENTION_PATH_ESCAPE');
    rmSync(resolved, { recursive: true, force: true });
    removed.push(entry.name);
  }
  return { applied: true, removed };
}
