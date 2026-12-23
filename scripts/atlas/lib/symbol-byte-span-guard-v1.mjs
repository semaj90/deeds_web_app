// Refuses a symbol span that does not select its declaration from the exact source bytes.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bare = (v) => String(v ?? '').replace(/^sha256:/, '');
const HISTORY = Symbol('git-history');
const HEX = /^(?:sha256:)?[a-f0-9]{64}$/;
// A repository-relative POSIX path with no empty, "." or ".." segments.
const safeRef = (ref) => typeof ref === 'string' && !/[\\\0:]/.test(ref)
  && ref.split('/').every((part) => part && part !== '.' && part !== '..');

// Finds the exact revision in git history when the worktree file has since changed.
export function fromHistory(root, paths, revision, cache) {
  const git = (args, input) => execFileSync('git', ['-C', root, ...args], { input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'ignore'] });
  if (!cache.has(HISTORY)) {
    const byPath = new Map();
    try {
      for (const line of git(['rev-list', '--all', '--objects']).toString('utf8').split('\n')) {
        const p = line.slice(41);
        if (p) (byPath.get(p) ?? byPath.set(p, []).get(p)).push(line.slice(0, 40));
      }
    } catch { /* not a git repository */ }
    cache.set(HISTORY, byPath);
  }
  const ids = paths.flatMap((p) => cache.get(HISTORY).get(p) ?? []);
  if (!ids.length) return null;
  const out = git(['cat-file', '--batch'], `${ids.join('\n')}\n`);
  for (let at = 0; at < out.length;) {
    const nl = out.indexOf(10, at);
    const size = Number(out.subarray(at, nl).toString().split(' ')[2]);
    const blob = out.subarray(nl + 1, nl + 1 + size);
    if (sha(blob) === revision) return blob;
    const crlf = Buffer.from(blob.toString('utf8').replace(/\r?\n/g, '\r\n'), 'utf8');
    if (sha(crlf) === revision) return crlf;
    at = nl + 2 + size;
  }
  return null;
}

/** `cache` is a caller-owned Map so each source file is read once per run. */
export function checkSymbolByteSpanV1({ root, sourceRef, sourceRevision, startByte, endByte, declarationHash }, cache = new Map()) {
  if (!safeRef(sourceRef)) return 'SOURCE_PATH_INVALID';
  if (!HEX.test(String(sourceRevision))) return 'SOURCE_REVISION_INVALID';
  if (!HEX.test(String(declarationHash))) return 'DECLARATION_HASH_INVALID';
  const key = `${sourceRef}\0${bare(sourceRevision)}`;
  if (!cache.has(key)) {
    let found = null;
    const paths = [sourceRef, `sveltekit-frontend/${sourceRef}`];
    for (const relative of paths) {
      try {
        const buf = fs.readFileSync(path.join(root, relative));
        if (sha(buf) === bare(sourceRevision)) { found = buf; break; }
      } catch { /* try the next location */ }
    }
    cache.set(key, found ?? fromHistory(root, paths, bare(sourceRevision), cache));
  }
  const bytes = cache.get(key);
  if (!bytes) return 'SOURCE_BYTES_UNAVAILABLE';
  // Number(null) is 0, so a missing offset must be refused before conversion.
  const given = (v) => v !== null && v !== undefined && v !== '';
  const start = given(startByte) ? Number(startByte) : NaN, end = given(endByte) ? Number(endByte) : NaN;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > bytes.length) return 'SPAN_OUT_OF_RANGE';
  return sha(bytes.subarray(start, end)) === bare(declarationHash) ? 'VERIFIED' : 'SPAN_HASH_MISMATCH';
}
