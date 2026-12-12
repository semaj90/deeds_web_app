/**
 * Read the SQL window count on each LEFT JOIN row instead of treating the
 * placeholder row for a missing binding as an actual binding.
 */
export function bindingCountsByChunkFromLeftJoinV1(rows) {
  const counts = new Map();
  for (const row of rows) {
    const id = String(row?.id ?? '');
    if (!id) throw new Error('BINDING_AUDIT_CHUNK_ID_MISSING');
    const rawCount = row.binding_row_count;
    if (!(typeof rawCount === 'number' && Number.isSafeInteger(rawCount)
      || typeof rawCount === 'string' && /^\d+$/.test(rawCount))) {
      throw new Error('BINDING_AUDIT_COUNT_INVALID');
    }
    const count = Number(rawCount);
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('BINDING_AUDIT_COUNT_INVALID');
    counts.set(id, count);
  }
  return counts;
}
