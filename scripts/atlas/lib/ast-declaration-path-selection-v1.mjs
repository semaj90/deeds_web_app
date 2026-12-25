/** Explicit path selection for the AST declaration writer: exact repo:root snapshot members only, fail closed. */
export const AST_DECLARATION_EXTENSIONS_V1 = /\.(ts|mts|cts|js|mjs|cjs)$/i;
export const MAX_AST_DECLARATION_PATHS_V1 = 200;

/** @returns {Array<{ p: string, revisions: string[] }>} the same row shape as the writer's EG2 selection query */
export function selectSnapshotPathsV1({ paths, snapshot, maxPaths = MAX_AST_DECLARATION_PATHS_V1 }) {
  if (!Array.isArray(paths) || !paths.length || paths.some((p) => typeof p !== 'string' || !p)) throw new Error('PATH_LIST_REQUIRED');
  if (paths.length > maxPaths) throw new Error(`PATH_LIST_TOO_LARGE:${paths.length}/${maxPaths}`);
  if (!/^sha256:[0-9a-f]{64}$/.test(snapshot?.snapshotRevision ?? '')) throw new Error('SNAPSHOT_REVISION_REQUIRED');
  // The AST table stores lower-cased paths, so two spellings of one path would collide there.
  if (new Set(paths.map((p) => p.toLowerCase())).size !== paths.length) throw new Error('PATH_LIST_DUPLICATE');
  const members = new Map(snapshot.sources.filter((s) => s.repositoryId === 'repo:root').map((s) => [s.sourceRef, s.sourceRevision]));
  return [...paths].sort().map((p) => {
    if (!AST_DECLARATION_EXTENSIONS_V1.test(p)) throw new Error(`PATH_LANGUAGE_UNSUPPORTED:${p}`);
    const revision = members.get(p);
    if (!/^sha256:[0-9a-f]{64}$/.test(revision ?? '')) throw new Error(`PATH_NOT_IN_SNAPSHOT:${p}`);
    return { p, revisions: [revision] };
  });
}
