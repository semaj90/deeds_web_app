import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSnapshotPathsV1 } from './ast-declaration-path-selection-v1.mjs';

const rev = (c) => `sha256:${c.repeat(64)}`;
const snapshot = { snapshotRevision: rev('f'), sources: [
  { repositoryId: 'repo:root', sourceRef: 'src/a.ts', sourceRevision: rev('a') },
  { repositoryId: 'repo:root', sourceRef: 'src/b.mjs', sourceRevision: rev('b') },
  { repositoryId: 'repo:root', sourceRef: 'src/c.py', sourceRevision: rev('c') },
  { repositoryId: 'repo:other', sourceRef: 'src/d.ts', sourceRevision: rev('d') },
] };

test('binds each path to its exact snapshot revision, in stable order', () => {
  assert.deepEqual(selectSnapshotPathsV1({ paths: ['src/b.mjs', 'src/a.ts'], snapshot }),
    [{ p: 'src/a.ts', revisions: [rev('a')] }, { p: 'src/b.mjs', revisions: [rev('b')] }]);
});
test('fails closed instead of skipping', () => {
  const pick = (paths, extra = {}) => () => selectSnapshotPathsV1({ paths, snapshot, ...extra });
  assert.throws(pick([]), /PATH_LIST_REQUIRED/);
  assert.throws(pick(['src/missing.ts']), /PATH_NOT_IN_SNAPSHOT/);
  assert.throws(pick(['../src/a.ts']), /PATH_NOT_IN_SNAPSHOT/);
  assert.throws(pick(['src/d.ts']), /PATH_NOT_IN_SNAPSHOT/);
  assert.throws(pick(['src/c.py']), /PATH_LANGUAGE_UNSUPPORTED/);
  assert.throws(pick(['src/a.ts', 'SRC/A.ts']), /PATH_LIST_DUPLICATE/);
  assert.throws(pick(['src/a.ts', 'src/b.mjs'], { maxPaths: 1 }), /PATH_LIST_TOO_LARGE/);
  assert.throws(pick(['src/a.ts'], { snapshot: { sources: [] } }), /SNAPSHOT_REVISION_REQUIRED/);
});
