import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, realpathSync, lstatSync, mkdtempSync, writeFileSync, utimesSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { captureStableSnapshot, createSymlinkProbeV1, createDigestCacheContext, hash, observeSnapshot, loadDigestCache, saveDigestCache, validateSnapshot } from './workspace-snapshot-capture-v1.mts';
import { DEFAULT_SOURCE_EXTENSIONS, materializeWorkspaceRevisionOriginV1 } from '../../../sveltekit-frontend/src/lib/server/atlas/indexing/workspace-revision-origin-runtime-v1.js';
import type { WorkspaceDigestCacheV1 } from '../../../sveltekit-frontend/src/lib/server/atlas/indexing/workspace-revision-origin-runtime-v1.js';
import { buildIncrementalWorkspaceSourceInventoryV1 } from './incremental-workspace-source-inventory-v1.mjs';
import { collectRepositorySourceGitDeltaV1 } from './workspace-source-git-delta-v1.mjs';

// WSR-03/05 digest cache: derived facts only; byte output must be identical with or without it.
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'wsr-cache-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 't');
  writeFileSync(path.join(root, '.gitignore'), '.tmp/\n');
  const old = new Date(Date.now() - 60_000);
  for (const [name, body] of [['a.ts', 'export const a = 1;\n'], ['b.md', '# b\n'], ['c.py', 'value = 3\n']]) {
    writeFileSync(path.join(root, name), body);
    utimesSync(path.join(root, name), old, old);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'init');
  return root;
}
const ids = (s: ReturnType<typeof observeSnapshot>) => s.sources.map((x) => [x.sourceRef, x.sourceRevision, x.byteLength]);

test('cached observation equals uncached observation and a warm cache is populated', () => {
  const root = makeRepo();
  try {
    const cache: WorkspaceDigestCacheV1 = new Map();
    const plain = observeSnapshot(root, 'ws-test');
    const cold = observeSnapshot(root, 'ws-test', { digestCache: cache });
    assert.ok(cache.size >= 2);
    const warm = observeSnapshot(root, 'ws-test', { digestCache: cache });
    assert.deepEqual(ids(cold), ids(plain));
    assert.deepEqual(ids(warm), ids(plain));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('generated report changes do not alter the admitted source snapshot identity', () => {
  const root = makeRepo();
  try {
    const first = captureStableSnapshot(root, 'ws-test');
    mkdirSync(path.join(root, 'docs', 'reports'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'reports', 'admission-receipt.json'), '{"status":"ADMITTED"}\n');
    const afterReceipt = captureStableSnapshot(root, 'ws-test');
    assert.equal(afterReceipt.snapshotRevision, first.snapshotRevision);
    assert.equal(afterReceipt.repositories[0].gitChangedPaths.includes('docs/reports/admission-receipt.json'), false);
    assert.equal(validateSnapshot(afterReceipt).status, 'SNAPSHOT_BYTES_READBACK_PROVEN');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('tracked CMake configure output does not change the source snapshot identity', () => {
  const root = makeRepo();
  try {
    const generated = path.join(root, 'simd-bridge', 'cpp', 'build-x64-cuda', 'CMakeFiles', 'CMakeConfigureLog.yaml');
    mkdirSync(path.dirname(generated), { recursive: true });
    writeFileSync(generated, 'configure: first\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'tracked build output');
    const first = captureStableSnapshot(root, 'ws-test');
    assert.equal(first.sources.some((source) => source.sourceRef.endsWith('CMakeConfigureLog.yaml')), false);
    writeFileSync(generated, 'configure: second\n');
    const afterBuild = captureStableSnapshot(root, 'ws-test');
    assert.equal(afterBuild.snapshotRevision, first.snapshotRevision);
    assert.equal(afterBuild.repositories[0].gitChangedPaths.includes('simd-bridge/cpp/build-x64-cuda/CMakeFiles/CMakeConfigureLog.yaml'), false);
    assert.equal(validateSnapshot(afterBuild).status, 'SNAPSHOT_BYTES_READBACK_PROVEN');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('source owner can materialize an exact bounded path allowlist', () => {
  const root = makeRepo();
  try {
    const digestStats = { reused: 0, rehashed: 0 };
    const result = materializeWorkspaceRevisionOriginV1({
      workspaceRoot: root,
      repositoryId: 'ws-test',
      producerRevision: 'test-v1',
      sourceRefs: ['a.ts'],
      digestStats,
    });
    assert.deepEqual(result.bindings.map((row) => row.sourceRef), ['a.ts']);
    assert.equal(digestStats.rehashed, 1);
    assert.equal(digestStats.reused, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('source owner hashes caller-supplied bytes and rejects byte-length drift', () => {
  const root = makeRepo();
  try {
    const bytes = readFileSync(path.join(root, 'a.ts'));
    const accepted = materializeWorkspaceRevisionOriginV1({
      workspaceRoot: root,
      repositoryId: 'ws-test',
      producerRevision: 'test-v1',
      sourceRefs: ['a.ts'],
      sourceBytesByRef: new Map([['a.ts', bytes]]),
    });
    assert.equal(accepted.bindings.length, 1);
    assert.equal(accepted.skipped.length, 0);

    const rejected = materializeWorkspaceRevisionOriginV1({
      workspaceRoot: root,
      repositoryId: 'ws-test',
      producerRevision: 'test-v1',
      sourceRefs: ['a.ts', 'b.md'],
      sourceBytesByRef: new Map([
        ['a.ts', bytes],
        ['b.md', Buffer.from('stale')],
      ]),
    });
    assert.deepEqual(rejected.bindings.map((row) => row.sourceRef), ['a.ts']);
    assert.deepEqual(rejected.skipped, [{ sourceRef: 'b.md', reason: 'SOURCE_BYTES_CHANGED_DURING_OBSERVATION' }]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an explicit OKF plan allowlist includes ignored HTML and ontology files with exact byte readback', () => {
  const root = makeRepo();
  try {
    writeFileSync(path.join(root, '.gitignore'), '.tmp/\n.okf/\n');
    mkdirSync(path.join(root, '.okf'), { recursive: true });
    writeFileSync(path.join(root, '.okf', 'guide.html'), '<h1>Revision-bound docs</h1>\n');
    writeFileSync(path.join(root, '.okf', 'terms.obo'), '[Term]\nid: ATLAS:1\n');
    writeFileSync(path.join(root, '.okf', 'not-in-plan.md'), '# excluded\n');
    const include = ['.okf/guide.html', '.okf/terms.obo'];
    const extensions = new Set([...DEFAULT_SOURCE_EXTENSIONS, '.html', '.obo']);
    const snapshot = captureStableSnapshot(root, 'ws-test', {
      includeIgnoredSourceRefs: include,
      sourceExtensions: extensions,
    });
    const refs = snapshot.sources.map((row: any) => row.sourceRef);
    assert.ok(refs.includes('.okf/guide.html'));
    assert.ok(refs.includes('.okf/terms.obo'));
    assert.ok(!refs.includes('.okf/not-in-plan.md'));
    assert.equal(snapshot.status, 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK');
    assert.equal(validateSnapshot(snapshot, { sourceReadRoot: root }).status, 'SNAPSHOT_BYTES_READBACK_PROVEN');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('two-file Git delta merges to the same source set as a full capture', () => {
  const root = makeRepo();
  try {
    const previous = captureStableSnapshot(root, 'ws-test');
    const previousReadback = validateSnapshot(previous);
    assert.equal(previous.status, 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK');
    assert.equal(previousReadback.status, 'SNAPSHOT_BYTES_READBACK_PROVEN');

    writeFileSync(path.join(root, 'a.ts'), 'export const a = 22;\n');
    writeFileSync(path.join(root, 'b.md'), '# changed\n');
    const repository = previous.repositories.find((row: any) => row.relativePath === '');
    const delta = collectRepositorySourceGitDeltaV1({
      repositoryPath: root,
      baselineCommit: repository.head,
    });
    assert.equal(delta.status, 'GIT_DELTA_READY_NOT_ADMITTED');
    assert.equal(delta.changedCount, 2);

    const changedPaths = delta.changedPaths.map((row) => row.sourceRef);
    const materialized = materializeWorkspaceRevisionOriginV1({
      workspaceRoot: root,
      repositoryId: 'ws-test',
      producerRevision: 'test-v1',
      sourceRefs: changedPaths,
    });
    const changedObservations = materialized.bindings.map((binding) => {
      const sourceRef = binding.sourceRef.replaceAll('\\', '/');
      const source = {
        sourceRef,
        repositoryId: 'repo:root',
        repositoryRelativePath: sourceRef,
        sourceIdentityKey: `repo:root:${sourceRef}`,
        sourceRevision: binding.sourceRevision,
        contentDigest: binding.contentDigest,
        byteLength: binding.byteLength,
        repositoryPath: '',
      };
      return {
        sourceRef,
        status: 'SOURCE',
        source,
        bytes: readFileSync(path.join(root, sourceRef)),
      };
    });
    const incremental = buildIncrementalWorkspaceSourceInventoryV1({
      previousSnapshot: previous,
      previousReadback,
      repositoryDelta: delta,
      changedObservations,
    });
    assert.equal(incremental.status, 'INCREMENTAL_SOURCE_INVENTORY_PROPOSAL_NOT_ADMITTED');
    assert.equal(incremental.rehashedSourceCount, 2);
    assert.equal(incremental.reusedSourceCount, 1);

    const full = observeSnapshot(root, 'ws-test');
    assert.deepEqual(incremental.sources, full.sources);
    assert.equal(incremental.sourceMembershipChecksum, hash(full.sources
      .map((source) => source.sourceIdentityKey).sort()));
    assert.equal(incremental.sourceContentChecksum, hash(full.sources.map((source) => [
      source.sourceIdentityKey, source.sourceRevision, source.byteLength,
    ])));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a changed file invalidates its cache entry (size/mtime) and yields the new revision', () => {
  const root = makeRepo();
  try {
    const cache: WorkspaceDigestCacheV1 = new Map();
    const before = observeSnapshot(root, 'ws-test', { digestCache: cache });
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 22;\n');
    const old = new Date(Date.now() - 30_000);
    utimesSync(path.join(root, 'a.ts'), old, old);
    const after = observeSnapshot(root, 'ws-test', { digestCache: cache });
    const rev = (s: ReturnType<typeof observeSnapshot>) => s.sources.find((x) => x.sourceRef === 'a.ts')!.sourceRevision;
    assert.notEqual(rev(after), rev(before));
    assert.deepEqual(ids(after), ids(observeSnapshot(root, 'ws-test')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a just-written file is never cached (racy mtime guard)', () => {
  const root = makeRepo();
  try {
    writeFileSync(path.join(root, 'fresh.ts'), 'export const f = 1;\n');
    const cache: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: cache });
    assert.ok(![...cache.keys()].some((k) => k.endsWith('fresh.ts')));
    assert.ok([...cache.keys()].some((k) => k.endsWith('a.ts')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('persisted digest cache round-trips and any mismatch or corruption yields an empty cache', () => {
  const root = makeRepo();
  try {
    const cache: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: cache });
    const file = path.join(root, '.tmp', 'cache.json');
    const context = createDigestCacheContext(root, 'ws-test');
    saveDigestCache(file, cache, context);
    assert.deepEqual([...loadDigestCache(file, context).entries()], [...cache.entries()]);
    writeFileSync(file, '{not json');
    assert.equal(loadDigestCache(file, context).size, 0);
    writeFileSync(file, JSON.stringify({ schema: 'other', entries: { x: 1 } }));
    assert.equal(loadDigestCache(file, context).size, 0);
    assert.equal(loadDigestCache(path.join(root, 'missing.json'), context).size, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('persisted cache is scoped to workspace and repository-root fingerprints', () => {
  const root = makeRepo();
  try {
    const cache: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: cache });
    const file = path.join(root, '.tmp', 'cache.json');
    const context = createDigestCacheContext(root, 'ws-test');
    saveDigestCache(file, cache, context);
    assert.equal(loadDigestCache(file, createDigestCacheContext(root, 'other-workspace')).size, 0);
    assert.equal(loadDigestCache(file, { ...context, repositoryRootsChecksum: 'sha256:wrong' }).size, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('persisted cache rejects policy drift, checksum tampering, and malformed entries', () => {
  const root = makeRepo();
  try {
    const cache: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: cache });
    const file = path.join(root, '.tmp', 'cache.json');
    const context = createDigestCacheContext(root, 'ws-test');
    saveDigestCache(file, cache, context);
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    const { checksum: _checksum, ...body } = saved;
    const policyDrift = { ...body, policyRevision: 'sha256:changed' };
    writeFileSync(file, JSON.stringify({ ...policyDrift, checksum: hash(policyDrift) }));
    assert.equal(loadDigestCache(file, context).size, 0);
    saveDigestCache(file, cache, context);
    const tampered = JSON.parse(readFileSync(file, 'utf8'));
    tampered.entries[Object.keys(tampered.entries)[0]].contentDigest = 'b'.repeat(64);
    writeFileSync(file, JSON.stringify(tampered));
    assert.equal(loadDigestCache(file, context).size, 0);
    const malformed = JSON.parse(readFileSync(file, 'utf8'));
    const firstKey = Object.keys(malformed.entries)[0];
    malformed.entries[firstKey].mtimeNs = 'not-a-number';
    const { checksum, ...malformedBody } = malformed;
    writeFileSync(file, JSON.stringify({ ...malformedBody, checksum: hash(malformedBody) }));
    assert.equal(loadDigestCache(file, context).size, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('atomic persistence replaces only with a complete checksummed cache', () => {
  const root = makeRepo();
  try {
    const context = createDigestCacheContext(root, 'ws-test');
    const file = path.join(root, '.tmp', 'cache.json');
    const first: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: first });
    saveDigestCache(file, first, context);
    const previous = readFileSync(file, 'utf8');
    const second: WorkspaceDigestCacheV1 = new Map(first);
    second.set(path.join(root, 'extra.ts'), {
      size: 3, mtimeNs: '1', sourceRevision: `sha256:${'a'.repeat(64)}`,
      contentDigest: 'a'.repeat(64), byteLength: 3,
    });
    saveDigestCache(file, second, context);
    assert.notEqual(readFileSync(file, 'utf8'), previous);
    assert.equal(loadDigestCache(file, context).size, second.size);
    assert.deepEqual(readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('interrupted temp write leaves the previously committed cache intact', () => {
  const root = makeRepo();
  try {
    const context = createDigestCacheContext(root, 'ws-test');
    const file = path.join(root, '.tmp', 'cache.json');
    const original: WorkspaceDigestCacheV1 = new Map();
    observeSnapshot(root, 'ws-test', { digestCache: original });
    saveDigestCache(file, original, context);
    const previousBytes = readFileSync(file, 'utf8');
    const replacement: WorkspaceDigestCacheV1 = new Map(original);
    replacement.set(path.join(root, 'different.ts'), {
      size: 3, mtimeNs: '1', sourceRevision: `sha256:${'c'.repeat(64)}`,
      contentDigest: 'c'.repeat(64), byteLength: 3,
    });
    assert.throws(() => saveDigestCache(file, replacement, context, {
      beforeAtomicRename: () => { throw new Error('simulated_process_failure'); },
    }), /simulated_process_failure/);
    assert.equal(readFileSync(file, 'utf8'), previousBytes);
    assert.deepEqual(readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')), []);
    assert.equal(loadDigestCache(file, context).size, original.size);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('persisted cold and warm captures are timed and produce the same source frame', () => {
  const root = makeRepo();
  try {
    const cachePath = path.join(root, '.tmp', 'cache.json');
    const coldStarted = performance.now();
    const cold = captureStableSnapshot(root, 'ws-test', { digestCachePath: cachePath });
    const coldCaptureMs = performance.now() - coldStarted;
    const warmStarted = performance.now();
    const warm = captureStableSnapshot(root, 'ws-test', { digestCachePath: cachePath });
    const warmCaptureMs = performance.now() - warmStarted;
    assert.deepEqual(ids(warm), ids(cold));
    assert.equal(validateSnapshot(warm).status, 'SNAPSHOT_BYTES_READBACK_PROVEN');
    console.log(JSON.stringify({ coldCaptureMs: Number(coldCaptureMs.toFixed(2)), warmCaptureMs: Number(warmCaptureMs.toFixed(2)) }));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('snapshot readback rejects a tampered snapshot revision', () => {
  const root = makeRepo();
  try {
    const snapshot = captureStableSnapshot(root, 'ws-test');
    const tampered = { ...snapshot, snapshotRevision: `sha256:${'0'.repeat(64)}` };
    const readback = validateSnapshot(tampered);
    assert.equal(readback.status, 'SNAPSHOT_READBACK_BLOCKED');
    assert.ok(readback.violations.includes('MANIFEST_CHECKSUM_MISMATCH'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('snapshot byte drift readback records expected and observed source revisions', () => {
  const root = makeRepo();
  try {
    const snapshot = captureStableSnapshot(root, 'ws-test');
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 22;\n');
    const readback = validateSnapshot(snapshot);
    const drift = readback.violationDetails.find((row) => row.sourceRef === 'a.ts');
    assert.equal(drift?.code, 'SOURCE_BYTES_CHANGED');
    assert.notEqual(drift?.observedSourceRevision, drift?.expectedSourceRevision);
    assert.equal(drift?.observedByteLength, Buffer.byteLength('export const a = 22;\n'));
    assert.equal(drift?.repositoryId, 'repo:root');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('uncached byte oracle invalidates persisted cache after same-size same-mtime drift', () => {
  const root = makeRepo();
  try {
    const cachePath = path.join(root, '.tmp', 'cache.json');
    const snapshot = captureStableSnapshot(root, 'ws-test', { digestCachePath: cachePath });
    const target = path.join(root, 'a.ts');
    const before = statSync(target);
    writeFileSync(target, 'export const a = 2;\n');
    utimesSync(target, before.atime, before.mtime);
    const readback = validateSnapshot(snapshot, { digestCachePath: cachePath });
    assert.equal(readback.status, 'SNAPSHOT_READBACK_BLOCKED');
    assert.equal(readback.digestCacheInvalidated, true);
    assert.equal(existsSync(cachePath), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('WSR-03e per-directory symlink probe matches the legacy per-file realpath/lstat guard', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'wsr-probe-'));
  const root = realpathSync(base);
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'wsr-outside-')));
  try {
    mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(root, 'a', 'b', 'ok.ts'), 'x');
    writeFileSync(path.join(root, 'top.ts'), 'x');
    writeFileSync(path.join(outside, 'leak.ts'), 'x');
    let linked = false;
    try { symlinkSync(outside, path.join(root, 'junction'), 'junction'); linked = true; } catch { /* no link privilege */ }
    const legacy = (full: string) => !realpathSync(full).startsWith(root + path.sep) || lstatSync(full).isSymbolicLink();
    const probe = createSymlinkProbeV1(root);
    const files = [path.join(root, 'top.ts'), path.join(root, 'a', 'b', 'ok.ts')];
    if (linked) files.push(path.join(root, 'junction', 'leak.ts'));
    for (const file of files) assert.equal(probe(file), legacy(file), file);
    assert.equal(probe(path.join(root, 'top.ts')), false);
    if (linked) assert.equal(probe(path.join(root, 'junction', 'leak.ts')), true);
  } finally { rmSync(base, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});
