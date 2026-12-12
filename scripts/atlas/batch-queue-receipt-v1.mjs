// Scratch-only batch queue for the OpenSpec workboard → Kanban preview → ACE packet preview.
// Read-only: reads docs/reports/openspec-workboard-v1.json, writes ONLY a receipt under .tmp/atlas/.
// Never writes Postgres, Valkey, Qdrant, Neo4j or tracked files. Fail-closed on missing task identity.
// Run: node scripts/atlas/batch-queue-receipt-v1.mjs [--limit=6] [--pool=2]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAceEvidenceBlocks } from './agentic-recommendation-workflow.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKBOARD = resolve(ROOT, 'docs/reports/openspec-workboard-v1.json');
const POOL_MAX = 3;
const RECEIPT_SCHEMA = 'atlas.batch-queue-receipt.v1';
const PACKET_SCHEMA = 'atlas.ace-task-packet-preview.v1';

const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split('=')[1]) : dflt;
};
const LIMIT = Math.max(1, Math.min(arg('limit', 6), 50));
const POOL = Math.max(1, Math.min(arg('pool', 2), POOL_MAX));

const sha256 = (text) => 'sha256:' + createHash('sha256').update(text).digest('hex');

// Exact identity only: a task must carry a taskKey and a blockHash; otherwise it is blocked.
export function buildTaskPacketPreview(task, aceContext = null) {
  if (!task || typeof task.taskKey !== 'string' || task.taskKey.length === 0) {
    return { ok: false, error: 'TASK_ID_MISSING' };
  }
  if (typeof task.blockHash !== 'string' || !task.blockHash.startsWith('sha256:')) {
    return { ok: false, error: 'BLOCK_HASH_MISSING' };
  }
  if (typeof task.source !== 'string' || typeof task.line !== 'number') {
    return { ok: false, error: 'SOURCE_LOCATOR_MISSING' };
  }
  const kv = {
    task_id: task.taskKey,
    change: task.change ?? null,
    source: task.source,
    line: task.line,
    block_hash: task.blockHash,
    lane: task.lane ?? null,
    declared_source_ref: task.declaredSourceRef ?? null,
    declared_source_revision: task.declaredSourceRevision ?? null,
  };
  const aceEvidence = aceContext
    ? { status: aceContext.status ?? 'UNKNOWN', ...buildAceEvidenceBlocks(aceContext) }
    : { status: 'NOT_PROVIDED' };
  const integrityPayload = {
    schema: PACKET_SCHEMA,
    mode: 'PREVIEW_ONLY',
    canonicalAuthority: false,
    dispatchable: false,
    keyValuePairs: kv,
    aceEvidence,
  };
  const packet = { ...integrityPayload, checksum: sha256(JSON.stringify(integrityPayload)) };
  return { ok: true, packet };
}

// Bounded pool: at most `size` items in flight; results keep input order.
export async function runBoundedPool(items, size, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(lanes);
  return results;
}

function selectQueue(inventory, limit) {
  return inventory
    .filter((t) => t.executionState === 'ACTIONABLE' && t.state !== 'DONE')
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || String(a.taskKey).localeCompare(String(b.taskKey)))
    .slice(0, limit);
}

async function main() {
  if (!existsSync(WORKBOARD)) throw new Error('WORKBOARD_PROJECTION_MISSING');
  const raw = readFileSync(WORKBOARD, 'utf8');
  const board = JSON.parse(raw);
  const queue = selectQueue(board.taskInventory ?? [], LIMIT);
  const aceArg = process.argv.find((a) => a.startsWith('--ace-context='));
  const aceContext = aceArg ? JSON.parse(readFileSync(aceArg.split('=').slice(1).join('='), 'utf8')) : null;

  const outcomes = await runBoundedPool(queue, POOL, async (task, index) => {
    const built = buildTaskPacketPreview(task, aceContext);
    return {
      order: index,
      taskKey: task.taskKey ?? null,
      status: built.ok ? 'PREVIEW_BUILT' : 'BLOCKED',
      error: built.ok ? null : built.error,
      packet: built.ok ? built.packet : null,
    };
  });

  const receipt = {
    schema: RECEIPT_SCHEMA,
    generatedAt: new Date().toISOString(),
    workboardSha256: sha256(raw),
    limit: LIMIT,
    poolSize: POOL,
    poolMax: POOL_MAX,
    queued: queue.length,
    previewBuilt: outcomes.filter((o) => o.status === 'PREVIEW_BUILT').length,
    blocked: outcomes.filter((o) => o.status === 'BLOCKED').length,
    writesPerformed: 0,
    outcomes,
  };
  receipt.receiptSha256 = sha256(JSON.stringify(receipt));

  const dir = resolve(ROOT, '.tmp/atlas');
  mkdirSync(dir, { recursive: true });
  const stamp = receipt.generatedAt.replace(/[:.]/g, '-');
  const out = resolve(dir, `batch-queue-receipt-v1.${stamp}.json`);
  writeFileSync(out, JSON.stringify(receipt, null, 2), { encoding: 'utf8', flag: 'wx' });
  console.log(JSON.stringify({ receipt: out, queued: receipt.queued, previewBuilt: receipt.previewBuilt, blocked: receipt.blocked, writesPerformed: 0 }, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
