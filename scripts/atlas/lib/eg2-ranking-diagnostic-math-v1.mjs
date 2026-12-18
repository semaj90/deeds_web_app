export function cosineV1(a,b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) throw Error('VECTOR_SHAPE');
  let ab=0, aa=0, bb=0;
  for (let i=0;i<a.length;i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw Error('VECTOR_NONFINITE');
    ab+=a[i]*b[i]; aa+=a[i]*a[i]; bb+=b[i]*b[i];
  }
  if (!aa || !bb) throw Error('VECTOR_ZERO');
  return ab / Math.sqrt(aa*bb);
}
export function recallV1(reference, actual) {
  if (!reference.length || new Set(reference).size !== reference.length || new Set(actual).size !== actual.length)
    throw Error('RANKING_INVALID');
  const expected = new Set(reference);
  return actual.filter(id=>expected.has(id)).length / expected.size;
}
