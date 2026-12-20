import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveExactIndexFileTargetV1, resolveIndexFileListV1 } from './exact-index-file-target-v1.mjs';
import { shouldSkipDirectory } from './repo-scan-roots.mjs';

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const indexableExtensions = new Set(['.mjs', '.md']);
const resolve = (relativePath) => resolveExactIndexFileTargetV1({
  workspaceRoot,
  relativePath,
  indexableExtensions,
  skipPath: shouldSkipDirectory,
});

test('resolves one exact indexable source path under the workspace', () => {
  const result = resolve('scripts/agent/ace-assembler-recommendations.mjs');
  assert.equal(result.relativePath, 'scripts/agent/ace-assembler-recommendations.mjs');
  assert.equal(path.isAbsolute(result.absolutePath), true);
});

test('rejects absolute and parent-traversal paths', () => {
  assert.throws(() => resolve(path.join(workspaceRoot, 'scripts/agent/ace-assembler-recommendations.mjs')), /WORKSPACE_RELATIVE/);
  assert.throws(() => resolve('../deeds-web-app/scripts/agent/ace-assembler-recommendations.mjs'), /PATH_INVALID/);
});

test('rejects ignored paths and non-indexable files', () => {
  assert.throws(() => resolve('.tmp/atlas/symbol-toc-stale-chunk-dry-run-20261011.json'), /EXCLUDED/);
  assert.throws(() => resolve('sveltekit-frontend/memory/runs/2026-10-29/run.json'), /EXCLUDED/);
  assert.throws(() => resolve('package.json'), /EXTENSION_UNSUPPORTED/);
});

test('skips the generated run-artifact tree without skipping source memory paths', () => {
  assert.equal(shouldSkipDirectory('sveltekit-frontend/memory/runs'), true);
  assert.equal(shouldSkipDirectory('sveltekit-frontend/memory/runs/2026-10-29/run.json'), true);
  assert.equal(shouldSkipDirectory('sveltekit-frontend/src/lib/server/memory/runs.ts'), false);
  assert.equal(shouldSkipDirectory('sveltekit-frontend/memory/atlas'), false);
});

test('rejects missing paths and directories', () => {
  assert.throws(() => resolve('scripts/agent/not-present.mjs'));
  assert.throws(() => resolve('scripts/agent'));
});

test('resolves a file list once per file and rejects the whole list on one bad entry', () => {
  const run = (list) => resolveIndexFileListV1({
    listText: JSON.stringify(list), workspaceRoot, indexableExtensions, skipPath: shouldSkipDirectory,
  });
  const file = 'scripts/agent/ace-assembler-recommendations.mjs';
  assert.equal(run([file, file]).length, 1);
  assert.throws(() => run([file, '../outside.mjs']), /PATH_INVALID/);
  assert.throws(() => run([]), /LIST_REQUIRED/);
  assert.throws(() => run({ file }), /LIST_REQUIRED/);
});
