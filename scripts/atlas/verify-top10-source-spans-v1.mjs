import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function verifySymbolSpans(bytes, symbols) {
  let verified = 0;
  const failures = [];
  for (const symbol of symbols) {
    const e = symbol.evidence;
    if (!e || ![e.startByte, e.endByte, e.nameStartByte, e.nameEndByte].every(Number.isSafeInteger) ||
        e.startByte < 0 || e.startByte > e.nameStartByte || e.nameStartByte >= e.nameEndByte ||
        e.nameEndByte > e.endByte || e.endByte > bytes.length) {
      failures.push('INVALID_SPAN');
      continue;
    }
    if (typeof e.name !== 'string' || !bytes.subarray(e.nameStartByte, e.nameEndByte).equals(Buffer.from(e.name, 'utf8'))) {
      failures.push('NAME_BYTES_MISMATCH');
      continue;
    }
    verified++;
  }
  return { verified, failures };
}

function sourceBytes(root, ref) {
  if (typeof ref !== 'string' || path.isAbsolute(ref) || ref.split(/[\\/]/).includes('..')) throw Error('INVALID_SOURCE_REF');
  // Alignment resolves references relative to the repository root, including root src/.
  const resolved = realpathSync(path.join(root, ref));
  const rel = path.relative(realpathSync(root), resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !existsSync(resolved)) throw Error('SOURCE_OUTSIDE_ROOT');
  return readFileSync(resolved);
}

export function verifyTop10(report, root) {
  if (report.schema !== 'atlas.query-top10-cheirank.v1' || !Array.isArray(report.results) || report.results.length > 10 ||
      sha(Buffer.from(report.query, 'utf8')) !== report.queryChecksum) throw Error('INVALID_REPORT');
  const seen = new Set();
  return report.results.map(row => {
    if (seen.has(row.sourceRef)) throw Error('DUPLICATE_SOURCE');
    seen.add(row.sourceRef);
    if (row.alignment?.state !== 'PROPOSAL_ONLY') return { sourceRef: row.sourceRef, state: 'UNVERIFIED' };
    try {
      const bytes = sourceBytes(root, row.sourceRef);
      if (`sha256:${sha(bytes)}` !== row.alignment.sourceRevision) throw Error('SOURCE_REVISION_MISMATCH');
      const spans = verifySymbolSpans(bytes, row.alignment.symbols ?? []);
      return { sourceRef: row.sourceRef, state: spans.failures.length ? 'FAILED' : 'SOURCE_BYTES_VERIFIED', ...spans };
    } catch (e) {
      return { sourceRef: row.sourceRef, state: 'FAILED', reason: e.message };
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INPUT_AND_SCRATCH_OUTPUT_REQUIRED');
  const bytes = readFileSync(input);
  const rows = verifyTop10(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')), process.cwd());
  const receipt = { schema: 'atlas.top10-source-span-readback.v1', inputSha256: sha(bytes), rows,
    workspaceAdmission: 'UNPROVEN', graphAdmission: 'UNPROVEN', canonicalAuthority: false, productionAdmission: false };
  writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ rows: rows.length, failed: rows.filter(r => r.state === 'FAILED').length,
    verifiedSpans: rows.reduce((n, r) => n + (r.verified ?? 0), 0) }));
  if (rows.some(r => r.state === 'FAILED')) process.exitCode = 1;
}
