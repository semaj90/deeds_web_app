import { createHash } from 'node:crypto';

// Diagnostic comparison of FP32 reference and returned projection values.
// A close cosine or matching digest does not establish point provenance.
export function compareEg2ProjectionReadbackV1(reference, observed) {
  if (!Array.isArray(reference) || !Array.isArray(observed) || !reference.length
    || reference.length !== observed.length || [...reference, ...observed].some(x => !Number.isFinite(x)))
    throw new Error('PROJECTION_READBACK_INVALID');
  const digest = values => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((x, i) => bytes.writeFloatLE(x, i * 4));
    return createHash('sha256').update(bytes).digest('hex');
  };
  let dot = 0, aa = 0, bb = 0, squaredError = 0, maxAbsError = 0;
  for (let i = 0; i < reference.length; i++) {
    const a = Math.fround(reference[i]), b = Math.fround(observed[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('PROJECTION_READBACK_INVALID');
    const error = Math.abs(a - b);
    dot += a * b; aa += a * a; bb += b * b;
    squaredError += error * error; maxAbsError = Math.max(maxAbsError, error);
  }
  if (!aa || !bb) throw new Error('PROJECTION_READBACK_ZERO_NORM');
  const referenceSha256 = digest(reference), observedSha256 = digest(observed);
  return { referenceSha256, observedSha256, exactFloat32Match: referenceSha256 === observedSha256,
    cosine: dot / Math.sqrt(aa * bb), referenceNorm: Math.sqrt(aa), observedNorm: Math.sqrt(bb),
    rmsError: Math.sqrt(squaredError / reference.length), maxAbsError };
}
