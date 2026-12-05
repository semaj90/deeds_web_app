import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { deriveCodeSourceRevisionV1 } from '../identity/code-source-revision-v1.js';
import {
  buildWorkspaceRevisionRecordV1,
  buildWorkspaceSourceBindingsV1,
  type WorkspaceRevisionRecordV1,
  type WorkspaceSourceBindingV1,
  type WorkspaceSourceManifestEntryV1,
} from '../identity/workspace-source-binding-v1.js';

export const WORKSPACE_REVISION_ORIGIN_RUNTIME_REVISION = 'atlas.workspace-revision-origin-runtime.2026-12-02.v2' as const;

export const DEFAULT_SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.svelte',
  '.py', '.go', '.rs', '.java', '.kt', '.kts', '.cs',
  '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp',
  '.sql', '.proto', '.graphql', '.gql',
  '.json', '.jsonl', '.yaml', '.yml', '.toml', '.md', '.mdx',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1',
]);

// Generated receipts are evidence about a workspace, not workspace source.
// Including them would make every audit/report write change workspaceRevision
// and prevent a stable current-source cohort from converging.
const DEFAULT_GENERATED_SOURCE_PREFIXES = ['docs/reports/'] as const;

export type WorkspaceRevisionOriginRuntimeV1 = {
  record: WorkspaceRevisionRecordV1;
  bindings: WorkspaceSourceBindingV1[];
  skipped: Array<{ sourceRef: string; reason: string }>;
  gitChangedPaths: string[];
  runtimeRevision: typeof WORKSPACE_REVISION_ORIGIN_RUNTIME_REVISION;
};

/**
 * Optional per-file digest cache (WSR-03). An entry is reused only when path, byte size and
 * mtime (ns) are all unchanged AND the mtime is older than RACY_MTIME_GUARD_MS at observation
 * time, so a same-size edit inside the filesystem timestamp granularity can never be served
 * from cache. The cache holds derived facts only and is never authority; omit it for the
 * original byte-reading behaviour.
 */
export type WorkspaceDigestCacheEntryV1 = {
  size: number;
  mtimeNs: string;
  sourceRevision: string;
  contentDigest: string;
  byteLength: number;
};
export type WorkspaceDigestCacheV1 = Map<string, WorkspaceDigestCacheEntryV1>;
export const WORKSPACE_DIGEST_CACHE_RACY_MTIME_GUARD_MS = 2000;

function git(workspaceRoot: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd: workspaceRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

function gitMaybe(workspaceRoot: string, args: string[]): string | null {
  try {
    const value = git(workspaceRoot, args);
    return value || null;
  } catch {
    return null;
  }
}

function normalizeSourceRef(value: string): string {
  return value.replaceAll('\\', '/').replace(/^\.\//, '');
}

function isSourceFile(relativePath: string, extensions: ReadonlySet<string>): boolean {
  const normalized = normalizeSourceRef(relativePath);
  if (!normalized || normalized.startsWith('.git/')) return false;
  return extensions.has(path.extname(normalized).toLowerCase());
}

function isGeneratedSourceArtifact(relativePath: string): boolean {
  const normalized = normalizeSourceRef(relativePath).toLowerCase();
  // Tracked CMake output is still generated output. Its configure logs change
  // during builds and must not invalidate the admitted source population.
  const segments = normalized.split('/');
  return DEFAULT_GENERATED_SOURCE_PREFIXES.some((prefix) => normalized.startsWith(prefix))
    || segments.includes('build-x64-cuda')
    || segments.includes('cmakefiles');
}

export function materializeWorkspaceRevisionOriginV1(input: {
  workspaceRoot: string;
  repositoryId: string;
  producerRevision: string;
  generatedAt?: string;
  maxSourceBytes?: number;
  sourceExtensions?: ReadonlySet<string>;
  sourceRefs?: readonly string[];
  /** Include only these explicit sourceRefs even when Git ignores them. */
  includeIgnoredSourceRefs?: readonly string[];
  sourceBytesByRef?: ReadonlyMap<string, Uint8Array>;
  onProgress?: (progress: { completed: number; total: number; sourceRef: string }) => void;
  digestCache?: WorkspaceDigestCacheV1;
  /** Optional counters (observability only; not part of any checksum). */
  digestStats?: { reused: number; rehashed: number };
}): WorkspaceRevisionOriginRuntimeV1 {
  const workspaceRoot = path.resolve(input.workspaceRoot);
  const maxSourceBytes = input.maxSourceBytes ?? 5 * 1024 * 1024;
  const extensions = input.sourceExtensions ?? DEFAULT_SOURCE_EXTENSIONS;
  const gitObjectFormatRaw = git(workspaceRoot, ['rev-parse', '--show-object-format']);
  if (gitObjectFormatRaw !== 'sha1' && gitObjectFormatRaw !== 'sha256') {
    throw new Error(`WORKSPACE_REVISION_UNSUPPORTED_GIT_OBJECT_FORMAT:${gitObjectFormatRaw}`);
  }
  const gitObjectFormat = gitObjectFormatRaw;
  const baseCommitOid = git(workspaceRoot, ['rev-parse', 'HEAD']);
  const baseTreeOid = git(workspaceRoot, ['rev-parse', 'HEAD^{tree}']);
  const gitHeadRef = gitMaybe(workspaceRoot, ['symbolic-ref', '-q', 'HEAD']);

  const requestedSourceRefs = input.sourceRefs === undefined
    ? null
    : [...new Set(input.sourceRefs.map(normalizeSourceRef))];
  const suppliedBytes = input.sourceBytesByRef === undefined
    ? null
    : new Map([...input.sourceBytesByRef].map(([sourceRef, bytes]) => [normalizeSourceRef(sourceRef), bytes]));
  const literalPathspecs = requestedSourceRefs?.map((sourceRef) => `:(literal)${sourceRef}`) ?? [];
  const trackedOutput = git(workspaceRoot, [
    'ls-tree', '-r', '-z', 'HEAD', ...(requestedSourceRefs ? ['--', ...literalPathspecs] : []),
  ]);
  const trackedBlobByPath = new Map<string, string>();
  for (const record of trackedOutput.split('\0').filter(Boolean)) {
    const separator = record.indexOf('\t');
    if (separator < 0) continue;
    const metadata = record.slice(0, separator).split(/\s+/);
    const sourceRef = normalizeSourceRef(record.slice(separator + 1));
    const blobOid = metadata[2];
    if (sourceRef && blobOid) trackedBlobByPath.set(sourceRef, blobOid);
  }
  const trackedAtHead = new Set(trackedBlobByPath.keys());
  const dirtyOutput = git(workspaceRoot, [
    'diff', '--name-only', '-z', 'HEAD', ...(requestedSourceRefs ? ['--', ...literalPathspecs] : []),
  ]);
  const dirtyPaths = new Set(dirtyOutput.split('\0').filter(Boolean).map(normalizeSourceRef));
  const untrackedOutput = git(workspaceRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
  const explicitlyIncludedUntracked = (input.includeIgnoredSourceRefs ?? [])
    .map(normalizeSourceRef)
    .filter((sourceRef) => {
      const absolute = path.resolve(workspaceRoot, sourceRef);
      return !trackedAtHead.has(sourceRef)
        && absolute !== workspaceRoot
        && absolute.startsWith(`${workspaceRoot}${path.sep}`)
        && existsSync(absolute);
    });
  const gitChangedPaths = [...new Set([
    ...dirtyPaths,
    ...untrackedOutput.split('\0').filter(Boolean).map(normalizeSourceRef),
    ...explicitlyIncludedUntracked,
  ])]
    // Generated receipts are excluded from the source manifest above. Keep them out of
    // the checksum-bearing dirty-path metadata too, otherwise writing the admission receipt
    // changes the next snapshot revision even though no admitted source bytes changed.
    .filter((sourceRef) => !isGeneratedSourceArtifact(sourceRef))
    .sort();
  // A repository is source-dirty only when an in-scope source path changed. Git's global
  // porcelain status also includes generated receipts, which are deliberately excluded above.
  const dirty = gitChangedPaths.length > 0;
  const currentOutput = git(workspaceRoot, [
    'ls-files', '--cached', '--others', '--exclude-standard', '-z', ...(requestedSourceRefs ? ['--', ...literalPathspecs] : []),
  ]);
  const listedFiles = currentOutput
    .split('\0')
    .filter(Boolean)
    .map(normalizeSourceRef);
  const explicitlyIncluded = (input.includeIgnoredSourceRefs ?? []).map(normalizeSourceRef);
  const files = [...new Set([...listedFiles, ...explicitlyIncluded]
    .filter((sourceRef) => !isGeneratedSourceArtifact(sourceRef))
    .filter((sourceRef) => isSourceFile(sourceRef, extensions))
    .filter((sourceRef) => requestedSourceRefs === null || requestedSourceRefs.includes(sourceRef)))]
    .sort();

  const entries: WorkspaceSourceManifestEntryV1[] = [];
  const tracked = new Map<string, boolean>();
  const dirtyByPath = new Map<string, boolean>();
  const skipped: Array<{ sourceRef: string; reason: string }> = [];

  for (const [index, sourceRef] of files.entries()) {
    const absolute = path.resolve(workspaceRoot, sourceRef);
    if (absolute !== workspaceRoot && !absolute.startsWith(`${workspaceRoot}${path.sep}`)) {
      skipped.push({ sourceRef, reason: 'PATH_OUTSIDE_REPOSITORY' });
      continue;
    }
    try {
      const info = statSync(absolute, { bigint: true });
      if (!info.isFile()) {
        skipped.push({ sourceRef, reason: 'NOT_REGULAR_FILE' });
        continue;
      }
      if (Number(info.size) > maxSourceBytes) {
        skipped.push({ sourceRef, reason: 'SOURCE_TOO_LARGE' });
        continue;
      }
      const mtimeNs = String(info.mtimeNs);
      const supplied = suppliedBytes?.get(sourceRef);
      const cached = supplied ? undefined : input.digestCache?.get(absolute);
      let revision: { sourceRevision: string; contentDigest: string; byteLength: number };
      if (cached && cached.size === Number(info.size) && cached.mtimeNs === mtimeNs) {
        revision = { sourceRevision: cached.sourceRevision, contentDigest: cached.contentDigest, byteLength: cached.byteLength };
        if (input.digestStats) input.digestStats.reused += 1;
      } else {
        if (input.digestStats) input.digestStats.rehashed += 1;
        const bytes = supplied ? Buffer.from(supplied) : readFileSync(absolute);
        if (bytes.length !== Number(info.size)) {
          skipped.push({ sourceRef, reason: 'SOURCE_BYTES_CHANGED_DURING_OBSERVATION' });
          continue;
        }
        const sourceText = bytes.toString('utf8');
        if (!Buffer.from(sourceText, 'utf8').equals(bytes)) {
          skipped.push({ sourceRef, reason: 'NOT_VALID_UTF8_SOURCE' });
          continue;
        }
        revision = deriveCodeSourceRevisionV1(sourceText);
        const settled = Date.now() - Number(info.mtimeMs) > WORKSPACE_DIGEST_CACHE_RACY_MTIME_GUARD_MS;
        if (input.digestCache && settled && bytes.length === Number(info.size)) {
          input.digestCache.set(absolute, {
            size: Number(info.size), mtimeNs,
            sourceRevision: revision.sourceRevision, contentDigest: revision.contentDigest, byteLength: revision.byteLength,
          });
        }
      }
      const isTracked = trackedAtHead.has(sourceRef);
      const gitBlobOid = trackedBlobByPath.get(sourceRef) ?? null;
      entries.push({
        sourceRef,
        sourceRevision: revision.sourceRevision,
        contentDigest: revision.contentDigest,
        byteLength: revision.byteLength,
        gitBlobOid,
      });
      tracked.set(sourceRef, isTracked);
      dirtyByPath.set(sourceRef, !isTracked || dirtyPaths.has(sourceRef));
    } catch (error) {
      skipped.push({ sourceRef, reason: error instanceof Error ? error.message : String(error) });
    }
    input.onProgress?.({ completed: index + 1, total: files.length, sourceRef });
  }

  if (entries.length === 0) throw new Error('WORKSPACE_REVISION_NO_INDEXABLE_SOURCE_FILES');

  const built = buildWorkspaceRevisionRecordV1({
    repositoryId: input.repositoryId,
    gitObjectFormat,
    baseCommitOid,
    baseTreeOid,
    gitHeadRef,
    dirty,
    entries,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    producerRevision: input.producerRevision,
  });
  const bindings = buildWorkspaceSourceBindingsV1({
    record: built.record,
    entries: built.entries,
    trackedAtBaseCommit: tracked,
    dirtyRelativeToBaseCommit: dirtyByPath,
    producerRevision: input.producerRevision,
  });

  return {
    record: built.record,
    bindings,
    skipped,
    gitChangedPaths,
    runtimeRevision: WORKSPACE_REVISION_ORIGIN_RUNTIME_REVISION,
  };
}
