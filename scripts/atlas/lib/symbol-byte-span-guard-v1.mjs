// Refuses a symbol span that does not select its declaration from the exact source bytes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bare = (v) => String(v ?? '').replace(/^sha256:/, '');

/** `cache` is a caller-owned Map so each source file is read once per run. */
export function checkSymbolByteSpanV1({ root, sourceRef, sourceRevision, startByte, endByte, declarationHash }, cache = new Map()) {
  const key = `${sourceRef}\0${bare(sourceRevision)}`;
  if (!cache.has(key)) {
    let found = null;
    for (const relative of [sourceRef, `sveltekit-frontend/${sourceRef}`]) {
      try {
        const buf = fs.readFileSync(path.join(root, relative));
        if (sha(buf) === bare(sourceRevision)) { found = buf; break; }
      } catch { /* try the next location */ }
    }
    cache.set(key, found);
  }
  const bytes = cache.get(key);
  if (!bytes) return 'SOURCE_BYTES_UNAVAILABLE';
  const start = Number(startByte), end = Number(endByte);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > bytes.length) return 'SPAN_OUT_OF_RANGE';
  return sha(bytes.subarray(start, end)) === bare(declarationHash) ? 'VERIFIED' : 'SPAN_HASH_MISMATCH';
}
