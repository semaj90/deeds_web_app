import { createHash } from 'node:crypto';

/** Names and statuses from `python -m unittest -v` output. Warnings can print between "..." and the status. */
export function parseUnittestOutput(output) {
  const tests = [...output.matchAll(/^(test\w+) \([^)]*\)[\s\S]*?\.\.\. (?:[^\n]*\n)*?(ok|FAIL|ERROR|skipped)\b/gm)]
    .map((m) => ({ name: m[1], status: m[2] === 'ok' ? 'passed' : m[2].toLowerCase() }));
  const ran = Number(output.match(/^Ran (\d+) tests?/m)?.[1]);
  return { tests, complete: tests.length > 0 && tests.length === ran };
}

/** Newest PASS receipt per task block. A later non-PASS receipt withdraws an earlier PASS. */
export function latestPassReceipts(rows) {
  const latest = new Map();
  for (const row of rows) {
    const seen = latest.get(row.task_hash);
    if (!seen || new Date(row.validated_at) >= new Date(seen.validated_at)) latest.set(row.task_hash, row);
  }
  return [...latest.values()].filter((r) => r.result === 'PASS');
}

/**
 * Splits newest PASS receipts into current and stale task hashes. Current means the receipt file still has the
 * stored digest and every file it tested is unchanged. `read(path)` returns the file bytes, or null.
 * A receipt that lists no implementation files (an absence check) has nothing to go stale.
 */
export function passFreshness(rows, read) {
  const digest = (bytes) => (bytes === null ? null : `sha256:${createHash('sha256').update(bytes).digest('hex')}`);
  const current = new Set(); const stale = new Set();
  for (const row of latestPassReceipts(rows)) {
    const bytes = read(row.receipt_path);
    const intact = bytes !== null && digest(bytes) === row.receipt_sha256
      && JSON.parse(bytes).implementation.every((file) => digest(read(file.path)) === file.sha256);
    (intact ? current : stale).add(row.task_hash);
  }
  return { current, stale };
}
