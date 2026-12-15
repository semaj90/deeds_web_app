import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { validateSnapshot } from './lib/workspace-snapshot-capture-v1.mjs';
import { resolveAdmissionSnapshotManifestPathV1 } from './lib/admission-snapshot-manifest-path-v1.mjs';

// Read-only diagnostic. Never restores working files or promotes a snapshot.
const root = process.cwd();
const admission = JSON.parse(readFileSync(resolve(root, 'docs/reports/workspace-revision-tournament-admission-v1.json'), 'utf8'));
const { manifestPath } = resolveAdmissionSnapshotManifestPathV1(root, admission);
const snapshot = JSON.parse(readFileSync(manifestPath, 'utf8'));
const readback = validateSnapshot(snapshot);
const details = readback.violationDetails;
const priorPath = process.argv.find((arg) => arg.startsWith('--prior='))?.slice(8);
const prior = priorPath ? JSON.parse(readFileSync(resolve(root, priorPath), 'utf8')) : null;
if (prior && prior.snapshotRevision !== snapshot.snapshotRevision) throw new Error('PRIOR_SNAPSHOT_MISMATCH');
const priorMatches = new Map<string, { blob: string; transform: 'RAW' | 'LF_TO_CRLF' }>(
  (prior?.rows ?? []).filter((r: any) => r.gitRecovery).map((r: any) => [r.sourceRef, r.gitRecovery]),
);
const git = (args: string[], input?: string) => {
  const result = spawnSync('git', args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`GIT_DIAGNOSTIC_FAILED:${result.error?.message ?? result.stderr.toString('utf8').slice(0, 300)}`);
  return result.stdout;
};
const eligible = details.filter((d) => !d.repositoryPath && !priorMatches.has(d.sourceRef) && !/[\r\n\t]/.test(d.repositoryRelativePath));
const paths = [...new Set(eligible.map((d) => d.repositoryRelativePath))];
const blobs = new Map<string, Set<string>>();
if (paths.length) {
  const historyLimit = prior ? 5000 : 500;
  const history = git(['-c', 'core.quotePath=false', 'log', '--all', `--max-count=${historyLimit}`, '--format=', '--raw', '--no-renames', '--no-abbrev', '--', ...paths]).toString('utf8');
  for (const line of history.split(/\r?\n/)) {
    const match = /^:\d+ \d+ ([a-f0-9]+) ([a-f0-9]+) [A-Z]\t(.+)$/.exec(line);
    if (!match) continue;
    const entries = blobs.get(match[3]) ?? new Set<string>();
    for (const id of [match[1], match[2]]) if (!/^0+$/.test(id)) entries.add(id);
    blobs.set(match[3], entries);
  }
  const index = git(['-c', 'core.quotePath=false', 'ls-files', '--stage', '-z', '--', ...paths]).toString('utf8');
  for (const line of index.split('\0')) {
    const match = /^\d+ ([a-f0-9]+) 0\t(.+)$/.exec(line);
    if (!match) continue;
    const entries = blobs.get(match[2]) ?? new Set<string>();
    entries.add(match[1]);
    blobs.set(match[2], entries);
  }
}
const wanted = new Map(eligible.map((d) => [d.repositoryRelativePath, d]));
const recovered = new Map<string, { blob: string; transform: 'RAW' | 'LF_TO_CRLF' }>(priorMatches);
const digestCache = new Map<string, { digest: string; length: number; transform: 'RAW' | 'LF_TO_CRLF' }[]>();
const ids = [...new Set([...blobs.values()].flatMap((values) => [...values]))];
for (let offset = 0; offset < ids.length; offset += 16) {
  const batch = ids.slice(offset, offset + 16);
  const output = git(['cat-file', '--batch'], `${batch.join('\n')}\n`);
  let pos = 0;
  for (const id of batch) {
    const newline = output.indexOf(10, pos);
    const header = output.subarray(pos, newline).toString('ascii').split(' ');
    if (newline < 0 || header[0] !== id || header[1] !== 'blob' || !/^\d+$/.test(header[2] ?? '')) throw new Error('GIT_BATCH_HEADER_INVALID');
    const length = Number(header[2]);
    const bytes = output.subarray(newline + 1, newline + 1 + length);
    if (bytes.length !== length || output[newline + 1 + length] !== 10) throw new Error('GIT_BATCH_LENGTH_INVALID');
    pos = newline + 2 + length;
    const variants: { bytes: Buffer; transform: 'RAW' | 'LF_TO_CRLF' }[] = [{ bytes, transform: 'RAW' }];
    if (!bytes.includes(0) && !bytes.includes(Buffer.from('\r\n'))) {
      const text = bytes.toString('utf8');
      if (Buffer.from(text).equals(bytes)) variants.push({ bytes: Buffer.from(text.replaceAll('\n', '\r\n')), transform: 'LF_TO_CRLF' });
    }
    digestCache.set(id, variants.map((v) => ({ digest: `sha256:${createHash('sha256').update(v.bytes).digest('hex')}`, length: v.bytes.length, transform: v.transform })));
  }
}
for (const [path, ids] of blobs) {
  const expected = wanted.get(path);
  if (!expected) continue;
  for (const id of ids) {
    const match = digestCache.get(id)?.find((info) => info.digest === expected.expectedSourceRevision && info.length === expected.expectedByteLength);
    if (match) {
      recovered.set(path, { blob: id, transform: match.transform });
      break;
    }
  }
}
const report = {
  schema: 'atlas.admitted-snapshot-git-recovery-diagnostic.v1',
  snapshotRevision: snapshot.snapshotRevision, readbackStatus: readback.status,
  sourceCount: readback.sourceCount, exactMatches: readback.exactMatches,
  violationCounts: readback.violationCounts, historyCommitLimit: prior ? 5000 : 500,
  rootPathsSearched: paths.length, exactGitBlobMatches: recovered.size,
  unresolved: details.filter((d) => !recovered.has(d.sourceRef) && !recovered.has(d.repositoryRelativePath)).length,
  rows: details.map((d) => ({ sourceRef: d.sourceRef, code: d.code, gitRecovery: recovered.get(d.sourceRef) ?? recovered.get(d.repositoryRelativePath) ?? null })),
  canonicalAuthority: false, datastoreWritesPerformed: false, workingTreeWritesPerformed: false,
};
writeFileSync(resolve(root, `.tmp/review/goal-admitted-snapshot-git-recovery-${prior ? 'deep' : 'v1'}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ...report, rows: undefined }));
