import { createHash } from 'node:crypto';
import { normalizeTaskTitle } from './wfu-metadata.mjs';

// Diagnostic crosswalk only. The card's own revision and identity remain authoritative.
export function bindOpenSpecTaxonomyCardsV1({ bytes, expectedSha256, cards, taskFileHashes }) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (!/^[a-f0-9]{64}$/.test(expectedSha256) || digest !== expectedSha256)
    throw new Error('TAXONOMY_EXPORT_CHECKSUM_MISMATCH');
  const rows = bytes.toString('utf8').trimEnd().split(/\r?\n/).map(JSON.parse);
  const byLocation = new Map(), ids = new Set();
  for (const row of rows) {
    if (!row.taskId || ids.has(row.taskId) || !row.sourceRef || !Number.isSafeInteger(row.line)
      || !row.sourceSha256 || !/^em:0[0-9]$/.test(row.cluster_id)) throw new Error('TAXONOMY_EXPORT_IDENTITY_INVALID');
    ids.add(row.taskId);
    const key = JSON.stringify([row.sourceRef, row.line, row.sourceSha256]);
    if (byLocation.has(key)) throw new Error('TAXONOMY_LOCATION_AMBIGUOUS');
    byLocation.set(key, row);
  }
  return cards.map(card => {
    const found = byLocation.get(JSON.stringify([card.sourcePath, card.sourceLine, taskFileHashes[card.sourcePath]]));
    // The export's line revision and the card's block revision use different recipes.
    const row = found && normalizeTaskTitle(found.text ?? '') === normalizeTaskTitle(card.claim ?? '') ? found : null;
    return { stableKey: card.stableKey, taskRevision: card.taskRevision,
      taxonomyTaskId: row?.taskId ?? null, cluster: row?.cluster_id ?? null,
      status: row ? 'PROPOSAL_ONLY' : 'UNBOUND', canonicalAuthority: false };
  });
}
