#!/usr/bin/env tsx
// Scratch-only stable workspace snapshot capture plus byte readback. Admits nothing,
// writes no database rows, and writes only exclusive files under .tmp/atlas/workspace-snapshot-scratch-v1/.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureStableSnapshot, validateSnapshot } from './lib/workspace-snapshot-capture-v1.mts';
import { DEFAULT_SOURCE_EXTENSIONS } from '../../sveltekit-frontend/src/lib/server/atlas/indexing/workspace-revision-origin-runtime-v1.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z');
const runId = `scratch-snapshot-${stamp}`;
const workspaceId = process.env.ATLAS_WORKSPACE_ID ?? '625743d2-092b-4fa8-abe0-9dc094920c80';
const outDir = path.join(root, '.tmp/atlas/workspace-snapshot-scratch-v1', runId);
mkdirSync(outDir, { recursive: true });
const digestCachePath = path.join(outDir, 'digest-cache.json');

function explicitOkfSourceRefsFromPlan(planPath: string) {
  const absolutePlanPath = path.resolve(root, planPath);
  const scratchRoot = path.join(root, '.tmp', 'atlas') + path.sep;
  if (!absolutePlanPath.startsWith(scratchRoot)) throw new Error('OKF_PLAN_MUST_BE_IN_ATLAS_SCRATCH');
  const plan = JSON.parse(readFileSync(absolutePlanPath, 'utf8')) as Record<string, any>;
  if (plan.schema !== 'atlas.okf-chunk-plan.v1' || String(plan.scanRoot).replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '') !== '.okf'
      || !Array.isArray(plan.sources) || plan.sources.length < 1 || plan.sources.length > 5000) {
    throw new Error('OKF_PLAN_SCHEMA_OR_SCOPE_INVALID');
  }
  const refs: string[] = [];
  const expectedRevisions = new Map<string, string>();
  const extensions = new Set(DEFAULT_SOURCE_EXTENSIONS);
  for (const row of plan.sources) {
    const relativePath = String(row.relativePath ?? '').replaceAll('\\', '/');
    const absoluteSourcePath = path.resolve(root, '.okf', relativePath);
    const repoRelativePath = path.relative(root, absoluteSourcePath).replaceAll('\\', '/');
    const expected = String(row.sourceRevision ?? '').replace(/^sha256:/i, '').toLowerCase();
    if (!relativePath || path.isAbsolute(relativePath) || relativePath.split('/').some((part) => part === '..')
        || !repoRelativePath.startsWith('.okf/') || !/^[a-f0-9]{64}$/.test(expected)) {
      throw new Error(`OKF_PLAN_SOURCE_IDENTITY_INVALID:${relativePath}`);
    }
    const actual = createHash('sha256').update(readFileSync(absoluteSourcePath)).digest('hex');
    if (actual !== expected) throw new Error(`OKF_PLAN_SOURCE_REVISION_STALE:${relativePath}`);
    if (expectedRevisions.has(repoRelativePath)) throw new Error(`OKF_PLAN_DUPLICATE_SOURCE:${relativePath}`);
    expectedRevisions.set(repoRelativePath, `sha256:${expected}`);
    refs.push(repoRelativePath);
    const extension = path.extname(relativePath).toLowerCase();
    if (extension) extensions.add(extension);
  }
  return { refs: refs.sort(), expectedRevisions, extensions, planSha256: `sha256:${createHash('sha256').update(readFileSync(absolutePlanPath)).digest('hex')}` };
}

function assertCapturedOkfPlanRevisions(snapshot: unknown, expectedRevisions: ReadonlyMap<string, string>) {
  const sources = (snapshot as { sources?: Array<{ sourceRef?: string; sourceRevision?: string; repositoryPath?: string }> }).sources;
  if (!Array.isArray(sources)) throw new Error('OKF_PLAN_CAPTURE_SOURCE_MANIFEST_MISSING');
  const captured = new Map<string, string>();
  for (const source of sources) {
    if (source.repositoryPath !== '') continue;
    const sourceRef = String(source.sourceRef ?? '').replaceAll('\\', '/');
    if (!sourceRef.startsWith('.okf/')) continue;
    if (captured.has(sourceRef)) throw new Error(`OKF_PLAN_CAPTURE_DUPLICATE_SOURCE:${sourceRef}`);
    captured.set(sourceRef, String(source.sourceRevision ?? ''));
  }
  for (const [sourceRef, expectedRevision] of expectedRevisions) {
    const actualRevision = captured.get(sourceRef);
    if (!actualRevision) throw new Error(`OKF_PLAN_SOURCE_NOT_CAPTURED:${sourceRef}`);
    if (actualRevision !== expectedRevision) throw new Error(`OKF_PLAN_CAPTURE_REVISION_MISMATCH:${sourceRef}`);
  }
}

const okfPlanArg = process.argv.find((arg) => arg.startsWith('--include-okf-plan='))?.slice('--include-okf-plan='.length);
const okfPlan = okfPlanArg ? explicitOkfSourceRefsFromPlan(okfPlanArg) : null;

const scans: Array<{ reused: number; rehashed: number }> = [];
const snapshot = captureStableSnapshot(root, workspaceId, {
  digestCachePath,
  includeIgnoredSourceRefs: okfPlan?.refs,
  sourceExtensions: okfPlan?.extensions,
  onDigestStats: (stats) => scans.push(...stats),
});
if (okfPlan) assertCapturedOkfPlanRevisions(snapshot, okfPlan.expectedRevisions);
writeFileSync(path.join(outDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });

const readback = validateSnapshot(snapshot, { sourceReadRoot: root, digestCachePath: undefined });
writeFileSync(path.join(outDir, 'readback.json'), JSON.stringify(readback, null, 2) + '\n', { flag: 'wx' });

const summary = {
  runId,
  workspaceId,
  admitted: false,
  databaseWrites: 0,
  snapshotRevision: (snapshot as { snapshotRevision?: string }).snapshotRevision,
  captureAttempts: (snapshot as { captureAttempts?: number }).captureAttempts,
  transientDriftObserved: (snapshot as { transientDriftObserved?: boolean }).transientDriftObserved,
  readback,
  scanStats: scans,
  explicitlyIncludedOkfPlanSha256: okfPlan?.planSha256 ?? null,
  explicitlyIncludedOkfSourceCount: okfPlan?.refs.length ?? 0,
  outDir: path.posix.join('.tmp/atlas/workspace-snapshot-scratch-v1', runId),
};
writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ runId, snapshotRevision: summary.snapshotRevision, readbackStatus: (readback as { status?: string }).status ?? 'see readback.json', outDir: summary.outDir }, null, 2));
