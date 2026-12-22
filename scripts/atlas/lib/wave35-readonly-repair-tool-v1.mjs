import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// The caller supplies the expected digest from its frozen request envelope.
export function createWave35ReadOnlyRepairToolV1({ tool, z, expectedSha256, onRead = () => {} }) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw Error('REPAIR_DIGEST_REQUIRED');
  const path = '.tmp/atlas/wave35-openspec-triage-repair-v2/execution-readback.json';
  return tool(async (_, config) => {
    if (config?.signal?.aborted) throw Error('REPAIR_LOOKUP_CANCELLED');
    const bytes = readFileSync(path);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== expectedSha256) throw Error('REPAIR_RECEIPT_STALE');
    const r = JSON.parse(bytes.toString('utf8'));
    onRead();
    return JSON.stringify({ taskKey: r.taskKey, patchSha256: r.patchSha256, tokens: r.tokens,
      taskClosed: r.taskClosed, receiptSha256: digest });
  }, { name: 'read_repair_receipt', description: 'Read the pinned diagnostic repair receipt.', schema: z.object({}) });
}
