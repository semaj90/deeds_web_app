import { createHash } from 'node:crypto';

/** Identity for the actual displayed order of one retrieval run. */
export function buildRankedListIdentityV1(
  runId: string,
  packets: readonly { packet_key?: string; chunk_id: string; source_ref?: string | null;
    source_revision?: string | null; workspace_revision?: string | null }[],
): string | null {
  if (!runId.trim() || !packets.length) return null;
  const rows = packets.map(p => [p.packet_key ?? p.chunk_id, p.source_ref ?? null,
    p.source_revision ?? null, p.workspace_revision ?? null]);
  if (rows.some(r => !r[0] || !r[1]) || new Set(rows.map(r => r[0])).size !== rows.length) return null;
  return createHash('sha256').update(JSON.stringify(['atlas.ranked-list.v1', runId, rows])).digest('hex');
}
