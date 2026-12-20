/** Compare a requested document pin to live database versions. */
export function assessExternalDocRuntimeVersionV1(product, version, runtime) {
  const actual = product === 'postgresql' ? runtime.postgresql
    : product === 'pgvector' ? runtime.pgvector : null;
  if (typeof actual !== 'string' || typeof version !== 'string') {
    return { status: 'UNVERIFIED', actual: actual ?? null };
  }
  if (version === actual) return { status: 'EXACT_MATCH', actual };
  if (product === 'postgresql' && /^\d+$/.test(version) && actual.split('.')[0] === version) {
    return { status: 'MAJOR_MATCH', actual };
  }
  return { status: 'MISMATCH', actual };
}
