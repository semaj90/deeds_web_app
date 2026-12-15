import { readFileSync, readdirSync, existsSync, lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = process.cwd();
const admission = JSON.parse(readFileSync(resolve(root, 'docs/reports/workspace-revision-tournament-admission-v1.json')));
const manifest = JSON.parse(readFileSync(resolve(root, `docs/reports/workspace-source-snapshots/${admission.snapshotRevision.slice(7)}.json`)));
const diagnostic = JSON.parse(readFileSync(resolve(root, '.tmp/review/goal-admitted-snapshot-git-recovery-deep.json')));
if (manifest.snapshotRevision !== diagnostic.snapshotRevision) throw new Error('SNAPSHOT_MISMATCH');
const base = resolve(root, '.tmp/workspace-source-snapshots');
const snapshots = existsSync(base) ? readdirSync(base, { withFileTypes: true }).filter(d => d.isDirectory() && /^[a-f0-9]{64}$/.test(d.name)).map(d => resolve(base, d.name)) : [];
const worktrees = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: root, encoding: 'utf8', windowsHide: true })
  .split('\0').filter(s => s.startsWith('worktree ')).map(s => resolve(s.slice(9)))
  .filter(dir => dir.toLowerCase() !== root.toLowerCase() && existsSync(dir));
const dirs = [...new Set([...snapshots, ...worktrees])];
const missing = new Set(diagnostic.rows.filter(r => !r.gitRecovery).map(r => r.sourceRef));
const rows = [];
for (const source of manifest.sources.filter(s => missing.has(s.sourceRef))) {
  let match = null;
  for (const dir of dirs) {
    const file = resolve(dir, source.sourceRef);
    const rel = relative(dir, file);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !existsSync(file)) continue;
    if (!lstatSync(file).isFile() || !realpathSync(file).startsWith(`${realpathSync(dir)}${sep}`)) continue;
    const bytes = readFileSync(file);
    if (bytes.length === source.byteLength && `sha256:${createHash('sha256').update(bytes).digest('hex')}` === source.sourceRevision) { match = file; break; }
  }
  rows.push({ sourceRef: source.sourceRef, retainedFile: match });
}
const report = { schema: 'atlas.admitted-snapshot-retained-bytes.v1', snapshotRevision: manifest.snapshotRevision, searchedRoots: dirs.length, unresolvedInput: missing.size, exactRetainedMatches: rows.filter(r => r.retainedFile).length, unresolved: rows.filter(r => !r.retainedFile).length, rows, canonicalAuthority: false, writesPerformed: false };
writeFileSync(resolve(root, '.tmp/review/goal-admitted-snapshot-retained-worktrees-v1.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, rows: undefined }));
