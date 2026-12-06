import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Formats a repository-relative locator (`workspace:<relPath>`).
 * Explicitly NOT canonical identity or admission on its own.
 */
export function formatWorkspaceLocatorV1(root, inputPath) {
  const cleaned = String(inputPath ?? '').replace(/^workspace:/, '').replaceAll('\\', '/').trim();
  if (!cleaned || /^https?:/i.test(cleaned) || path.isAbsolute(cleaned)) return null;
  const resolved = path.resolve(root, cleaned);
  const rel = path.relative(root, resolved).replaceAll('\\', '/');
  if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
  return {
    filePath: rel,
    locator: `workspace:${rel}`,
    absolutePath: resolved,
  };
}

/**
 * Fail-closed canonical sourceRef resolver against `atlas_workspace_source_bindings`.
 * Never promotes `filePath` or `workspace:<path>` into `sourceRef` by assumption.
 */
export async function resolveCanonicalSourceRefV1(root, inputPath, lookupBindingsFn) {
  const loc = formatWorkspaceLocatorV1(root, inputPath);
  if (!loc) {
    return { qualified: false, status: 'INVALID_OR_ESCAPING_PATH', filePath: null, locator: null, sourceRef: null, sourceRevision: null, workspaceRevision: null };
  }
  let realFile;
  let realRoot;
  try {
    [realFile, realRoot] = await Promise.all([realpath(loc.absolutePath), realpath(root)]);
  } catch {
    return { qualified: false, status: 'FILE_NOT_FOUND', filePath: loc.filePath, locator: loc.locator, sourceRef: null, sourceRevision: null, workspaceRevision: null };
  }
  const realRel = path.relative(realRoot, realFile).replaceAll('\\', '/');
  if (!realRel || realRel === '..' || realRel.startsWith('../') || path.isAbsolute(realRel)) {
    return { qualified: false, status: 'SYMLINK_ESCAPES_ROOT', filePath: loc.filePath, locator: loc.locator, sourceRef: null, sourceRevision: null, workspaceRevision: null };
  }

  const bytes = await readFile(realFile);
  const contentDigest = sha256Hex(bytes);
  const sourceRevision = `sha256:${contentDigest}`;

  const candidates = await lookupBindingsFn(loc.locator, loc.filePath);
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { qualified: false, status: 'UNQUALIFIED_NO_BINDING', filePath: loc.filePath, locator: loc.locator, sourceRef: null, sourceRevision, workspaceRevision: null };
  }

  const distinctRefs = [...new Set(candidates.map((c) => c.canonical_source_ref).filter(Boolean))];
  if (distinctRefs.length !== 1) {
    return { qualified: false, status: 'UNQUALIFIED_AMBIGUOUS_SOURCE_REF', filePath: loc.filePath, locator: loc.locator, sourceRef: null, sourceRevision, workspaceRevision: null };
  }
  const canonicalSourceRef = distinctRefs[0];

  const exactMatch = candidates.find((c) => {
    const dbDigest = String(c.content_digest ?? '').replace(/^sha256:/, '');
    const dbRev = String(c.source_revision ?? '');
    return c.canonical_source_ref === canonicalSourceRef &&
      (dbDigest === contentDigest || dbRev === sourceRevision) &&
      Boolean(c.repo_id) &&
      Boolean(c.workspace_revision);
  });

  if (!exactMatch) {
    return {
      qualified: false,
      status: 'UNQUALIFIED_STALE_OR_INCOMPLETE_BINDING',
      filePath: loc.filePath,
      locator: loc.locator,
      sourceRef: null,
      candidateSourceRef: canonicalSourceRef,
      sourceRevision,
      workspaceRevision: null,
    };
  }

  return {
    qualified: true,
    status: 'QUALIFIED_ADMITTED_BINDING',
    filePath: loc.filePath,
    locator: loc.locator,
    sourceRef: exactMatch.canonical_source_ref,
    repoId: exactMatch.repo_id,
    workspaceRevision: exactMatch.workspace_revision,
    sourceRevision,
    contentDigest,
    bindingChecksum: exactMatch.binding_checksum ?? null,
  };
}
