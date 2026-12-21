import { createHash } from 'node:crypto';

/** SHA-256 of the exact little-endian FP32 components. */
export function eg2VectorSha256V1(vector: Float32Array): string {
  const bytes = new DataView(new ArrayBuffer(vector.length * 4));
  vector.forEach((value, index) => bytes.setFloat32(index * 4, value, true));
  return `sha256:${createHash('sha256').update(new Uint8Array(bytes.buffer)).digest('hex')}`;
}
