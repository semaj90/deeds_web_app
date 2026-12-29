import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalPublishBlockerV1,
  isExplicitlyExcludedIndexDirectoryV1,
  isSvelteKitSourcePathV1,
  isWithinIndexedFileSizeLimitV1,
  MAX_INDEXED_JSON_BYTES_V1,
} from './index-codebase-fast-contract-v1.mjs';

test('G15 includes frontend sources when scanning the parent repository', () => {
  assert.equal(isSvelteKitSourcePathV1('sveltekit-frontend/src/routes/+server.ts'), true);
  assert.equal(isSvelteKitSourcePathV1('src/routes/+server.ts'), true);
  assert.equal(isSvelteKitSourcePathV1('services/api/main.go'), false);
});

test('canonical publication requires full scope and a workspace revision', () => {
  assert.equal(canonicalPublishBlockerV1({ requested: false, canonicalScope: false, workspaceRevision: null }), null);
  assert.equal(canonicalPublishBlockerV1({ requested: true, canonicalScope: false, workspaceRevision: 'abc' }), 'CANONICAL_SCOPE_REQUIRED');
  assert.equal(canonicalPublishBlockerV1({ requested: true, canonicalScope: true, workspaceRevision: null }), 'WORKSPACE_REVISION_REQUIRED');
  assert.equal(canonicalPublishBlockerV1({ requested: true, canonicalScope: true, workspaceRevision: '  ' }), 'WORKSPACE_REVISION_REQUIRED');
  assert.equal(canonicalPublishBlockerV1({ requested: true, canonicalScope: true, workspaceRevision: 'snapshot:sha256:abc' }), null);
});

test('report, legacy backup, and retired obsidian-vault trees are explicitly excluded from index discovery', () => {
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('docs/reports'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('docs/reports/graph-probes'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('sveltekit-frontend\\docs\\reports'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('scripts/api-cleanup/reports'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('scripts/api-cleanup/reports/backup-2025-12-14T20-51-26-276Z'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('sveltekit-frontend/scripts/phase104-backups'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('docs/obsidian-vault'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('sveltekit-frontend/docs/obsidian-vault/Files'), true);
  assert.equal(isExplicitlyExcludedIndexDirectoryV1('docs/architecture'), false);
});

test('large JSON files are rejected before their contents are read', () => {
  assert.equal(isWithinIndexedFileSizeLimitV1('data.json', MAX_INDEXED_JSON_BYTES_V1), true);
  assert.equal(isWithinIndexedFileSizeLimitV1('data.json', MAX_INDEXED_JSON_BYTES_V1 + 1), false);
  assert.equal(isWithinIndexedFileSizeLimitV1('data.json', Number.NaN), false);
  assert.equal(isWithinIndexedFileSizeLimitV1('large.ts', MAX_INDEXED_JSON_BYTES_V1 + 1), true);
});
