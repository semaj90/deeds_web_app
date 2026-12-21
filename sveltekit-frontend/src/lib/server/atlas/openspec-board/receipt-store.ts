/**
 * Append-only store for TaskAttemptReceiptV1 (WORKBOARD-05, parent-atlas-retrieval-staging-planes).
 *
 * One JSON object per line in `task-attempt-receipts-v1.jsonl` inside the OpenSpec reports
 * directory (the same directory `readOpenSpecBoardSnapshot()` reads). Advisory bookkeeping only:
 * receipts never mark a task done and never touch tasks.md.
 *
 * `logicalTaskKey` should be the board task's `stableKey` (see `openspec:workboard_recommend`).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  TaskAttemptReceiptV1Schema,
  type TaskAttemptReceiptV1,
} from '../contracts/task-attempt-receipt-v1.js';
import { createHash } from 'node:crypto';
import { DEFAULT_MAX_NDJSON_TOTAL_BYTES, parseNdjsonTypedEvidenceStream } from '../indexing/simdjson-typed-evidence-bridge.js';
import { resolveOpenSpecReportDirectory } from './report-reader.js';

export const TASK_ATTEMPT_RECEIPTS_FILE = 'task-attempt-receipts-v1.jsonl';

async function receiptsPath(dir?: string): Promise<string> {
  return path.join(dir ?? (await resolveOpenSpecReportDirectory()), TASK_ATTEMPT_RECEIPTS_FILE);
}

/** Validates (throws on an invalid receipt) then appends one line. Returns the stored receipt. */
export async function appendTaskAttemptReceipt(
  input: unknown,
  dir?: string,
): Promise<TaskAttemptReceiptV1> {
  const receipt = TaskAttemptReceiptV1Schema.parse(input);
  await fs.appendFile(await receiptsPath(dir), JSON.stringify(receipt) + '\n', 'utf8');
  return receipt;
}

/** Latest receipt per logicalTaskKey. Missing file or malformed lines are ignored (fail open). */
export async function readLastTaskAttemptReceipts(
  dir?: string,
): Promise<Map<string, TaskAttemptReceiptV1>> {
  const last = new Map<string, TaskAttemptReceiptV1>();
  for await (const receipt of readAttemptReceipts(dir)) last.set(receipt.logicalTaskKey, receipt);
  return last;
}

async function* readAttemptReceipts(dir?: string) {
  const artifactRef = await receiptsPath(dir);
  let file: Awaited<ReturnType<typeof fs.open>>;
  try {
    file = await fs.open(artifactRef, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  try {
    if ((await file.stat()).size > DEFAULT_MAX_NDJSON_TOTAL_BYTES) throw new RangeError('NDJSON_TOTAL_BYTES_EXCEEDED');
    async function* readChunks(hash: ReturnType<typeof createHash>) {
      let position = 0;
      while (true) {
        const buffer = Buffer.allocUnsafe(64 * 1024);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
        if (!bytesRead) return;
        position += bytesRead;
        if (position > DEFAULT_MAX_NDJSON_TOTAL_BYTES) throw new RangeError('NDJSON_TOTAL_BYTES_EXCEEDED');
        const chunk = buffer.subarray(0, bytesRead);
        hash.update(chunk);
        yield chunk;
      }
    }
    const firstHash = createHash('sha256');
    for await (const _chunk of readChunks(firstHash)) { /* compute artifact identity */ }
    const digest = firstHash.digest('hex');
    const secondHash = createHash('sha256');
    const accepted: TaskAttemptReceiptV1[] = [];
    for await (const record of parseNdjsonTypedEvidenceStream({
      artifactRef, artifactRevision: 'sha256:' + digest, chunks: readChunks(secondHash),
      payloadSchema: TaskAttemptReceiptV1Schema, payloadSchemaId: 'atlas.task-attempt-receipt.v1'
    })) {
      if (record.status === 'ACCEPTED') accepted.push(record.payload);
    }
    if (secondHash.digest('hex') !== digest) throw new Error('TASK_RECEIPT_ARTIFACT_CHANGED');
    // Release evidence only after the complete artifact has been revalidated.
    yield* accepted;
  } finally {
    await file.close();
  }
}

/** Preserve an older matching attempt when a later append belongs to a different revision. */
export async function readTaskAttemptReceiptForRevision(keys: readonly string[], revision: string, dir?: string) {
  const aliases = new Set(keys);
  let current: TaskAttemptReceiptV1 | null = null;
  let staleCount = 0;
  for await (const receipt of readAttemptReceipts(dir)) {
    if (!aliases.has(receipt.logicalTaskKey)) continue;
    if (receipt.taskRevision === revision) current = receipt;
    else staleCount++;
  }
  return { current, staleCount };
}
