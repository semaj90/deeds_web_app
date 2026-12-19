/** Recall against an ordered exact oracle, allowing ties at the cutoff. */
export function tieAwareRecallV1(exact, actualIds, k, tolerance = 1e-6) {
  if (!Number.isSafeInteger(k) || k < 1 || exact.length < k || !Number.isFinite(tolerance) || tolerance < 0
    || new Set(exact.map(r => r.id)).size !== exact.length || new Set(actualIds).size !== actualIds.length
    || exact.some(r => !r.id || !Number.isFinite(Number(r.distance)))
    || exact.some((r, i) => i > 0 && Number(r.distance) < Number(exact[i - 1].distance))) {
    throw new Error('RANKING_ORACLE_INVALID');
  }
  const cutoff = Number(exact[k - 1].distance);
  const strict = new Set(exact.filter(r => Number(r.distance) < cutoff - tolerance).map(r => r.id));
  const tied = new Set(exact.filter(r => Math.abs(Number(r.distance) - cutoff) <= tolerance).map(r => r.id));
  const selected = actualIds.slice(0, k);
  const strictHits = selected.filter(id => strict.has(id)).length;
  const tieHits = selected.filter(id => tied.has(id)).length;
  return (strictHits + Math.min(k - strict.size, tieHits)) / k;
}
