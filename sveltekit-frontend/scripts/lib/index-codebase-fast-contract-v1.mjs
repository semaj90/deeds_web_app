const EXCLUDED_RELATIVE_DIRECTORIES_V1 = new Set([
  'docs/reports',
  'sveltekit-frontend/docs/reports',
  'scripts/api-cleanup/reports',
  'sveltekit-frontend/scripts/phase104-backups',
  'docs/obsidian-vault',
  'sveltekit-frontend/docs/obsidian-vault',
]);

export const MAX_INDEXED_JSON_BYTES_V1 = 10 * 1024 * 1024;

export function isExplicitlyExcludedIndexDirectoryV1(relativePath) {
  const normalized = String(relativePath ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  for (const excluded of EXCLUDED_RELATIVE_DIRECTORIES_V1) {
    if (normalized === excluded || normalized.startsWith(`${excluded}/`)) return true;
  }
  return false;
}

export function isWithinIndexedFileSizeLimitV1(relativePath, sizeBytes) {
  const normalized = String(relativePath ?? '').replace(/\\/g, '/');
  if (normalized.toLowerCase().endsWith('.json')) {
    return Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 && sizeBytes <= MAX_INDEXED_JSON_BYTES_V1;
  }
  return true;
}

export function isSvelteKitSourcePathV1(relativePath) {
  return relativePath.startsWith('src/') || relativePath.startsWith('sveltekit-frontend/src/');
}

export function canonicalPublishBlockerV1({ requested, canonicalScope, workspaceRevision }) {
  if (!requested) return null;
  if (!canonicalScope) return 'CANONICAL_SCOPE_REQUIRED';
  if (typeof workspaceRevision !== 'string' || workspaceRevision.trim().length === 0) {
    return 'WORKSPACE_REVISION_REQUIRED';
  }
  return null;
}
