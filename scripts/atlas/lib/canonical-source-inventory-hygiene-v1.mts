import { createHash } from 'node:crypto';

export const SOURCE_INVENTORY_HYGIENE_POLICY_REVISION =
  'atlas.canonical-source-inventory-hygiene-policy.2026-12-05.v4' as const;

export type SourceInventoryClassification =
  | 'CANONICAL_SOURCE'
  | 'GENERATED_DERIVED_ARTIFACT'
  | 'BUILD_OUTPUT'
  | 'VENDORED_RUNTIME'
  | 'BACKUP_OR_ARCHIVE'
  | 'WORKTREE_DUPLICATE'
  | 'EXTERNAL_DEPENDENCY'
  | 'UNKNOWN';

export type SnapshotSourceLike = {
  repositoryId?: unknown;
  repositoryRelativePath?: unknown;
  sourceRef?: unknown;
  sourceIdentityKey?: unknown;
  sourceRevision?: unknown;
  contentDigest?: unknown;
  byteLength?: unknown;
};

export type ClassifiedSnapshotSource = {
  source: SnapshotSourceLike;
  sourceIdentityKey: string;
  repositoryRelativePath: string;
  classification: SourceInventoryClassification;
};

function sha256(value: string): string {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}

export function normalizeInventoryPath(value: unknown): string {
  return String(value ?? '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
}

function segments(path: string): string[] {
  return normalizeInventoryPath(path).toLowerCase().split('/').filter(Boolean);
}

function basename(path: string): string {
  const parts = segments(path);
  return parts[parts.length - 1] ?? '';
}

function hasSegment(path: string, names: readonly string[]): boolean {
  const set = new Set(names.map((name) => name.toLowerCase()));
  return segments(path).some((segment) => set.has(segment));
}

function looksLikeBackup(path: string): boolean {
  const parts = segments(path);
  return parts.some((segment) =>
    segment === '.archive'
    || segment === 'backup'
    || segment === 'backups'
    || segment === 'archive-copy'
    || segment === 'archive-copy-old'
    || /(?:^|[-_.])backup(?:[-_.]|$)/.test(segment)
    || /(?:^|[-_.])bak(?:[-_.]|$)/.test(segment)
    || /(?:^|[-_.])copy(?:[-_.]|$)/.test(segment) && segment.includes('archive'));
}

function looksLikeWorktreeDuplicate(path: string): boolean {
  const parts = segments(path);
  return parts.some((segment) =>
    segment === '.git'
    || segment === '.worktrees'
    || segment === 'worktrees'
    || segment === 'workspace-source-snapshots'
    || /^worktree[-_.]/.test(segment));
}

function looksLikePythonRuntime(path: string): boolean {
  return segments(path).slice(0, -1).some((segment) => /^\.venv[-_].+/.test(segment)) || hasSegment(path, [
    '.python311',
    'python311',
    '.venv',
    'venv',
    '__pycache__',
    '.pytest_cache',
  ]);
}

function looksLikeBuildOutput(path: string): boolean {
  return hasSegment(path, [
    'target',
    'dist',
    'build',
    'build-x64-cuda',
    'CMakeFiles',
    'coverage',
    '.svelte-kit',
    '.vite',
    '.next',
    '.cache',
    'out',
  ]);
}

function looksLikeExternalDependency(path: string): boolean {
  return hasSegment(path, [
    'node_modules',
  ]);
}

function looksLikeGeneratedArtifact(path: string): boolean {
  const name = basename(path);
  return /\.(?:gguf|safetensors|pt|pth|onnx|dll|exe|so|dylib|pyc|pyo)$/i.test(name)
    || hasSegment(path, ['generated', '.generated']);
}

export function classifyInventoryPath(path: string): SourceInventoryClassification {
  const normalized = normalizeInventoryPath(path);
  if (!normalized) return 'UNKNOWN';
  if (looksLikeWorktreeDuplicate(normalized)) return 'WORKTREE_DUPLICATE';
  if (looksLikePythonRuntime(normalized)) return 'VENDORED_RUNTIME';
  if (looksLikeBuildOutput(normalized)) return 'BUILD_OUTPUT';
  if (looksLikeExternalDependency(normalized)) return 'EXTERNAL_DEPENDENCY';
  if (looksLikeBackup(normalized)) return 'BACKUP_OR_ARCHIVE';
  if (looksLikeGeneratedArtifact(normalized)) return 'GENERATED_DERIVED_ARTIFACT';
  return 'CANONICAL_SOURCE';
}

export function sourceIdentityKey(source: SnapshotSourceLike): string {
  const repositoryId = normalizeInventoryPath(source.repositoryId || 'repo:root');
  const relative = normalizeInventoryPath(source.repositoryRelativePath ?? source.sourceRef);
  return normalizeInventoryPath(source.sourceIdentityKey) || `${repositoryId}:${relative}`;
}

export function classifySnapshotSources(sources: SnapshotSourceLike[]): ClassifiedSnapshotSource[] {
  return sources.map((source) => {
    const repositoryRelativePath = normalizeInventoryPath(source.repositoryRelativePath ?? source.sourceRef);
    return {
      source,
      sourceIdentityKey: sourceIdentityKey(source),
      repositoryRelativePath,
      classification: classifyInventoryPath(repositoryRelativePath),
    };
  });
}

export function canonicalInventoryRecords(classified: ClassifiedSnapshotSource[]) {
  return classified
    .filter((entry) => entry.classification === 'CANONICAL_SOURCE')
    .map((entry) => ({
      sourceIdentityKey: entry.sourceIdentityKey,
      sourceRevision: String(entry.source.sourceRevision ?? ''),
      contentDigest: String(entry.source.contentDigest ?? ''),
      byteLength: Number(entry.source.byteLength ?? 0),
    }))
    .sort((a, b) => a.sourceIdentityKey.localeCompare(b.sourceIdentityKey));
}

export function sourceInventoryChecksum(classified: ClassifiedSnapshotSource[]): string {
  return sha256(JSON.stringify(canonicalInventoryRecords(classified)));
}

export function sourceSelectionChecksum(classified: ClassifiedSnapshotSource[]): string {
  const keys = classified
    .filter((entry) => entry.classification === 'CANONICAL_SOURCE')
    .map((entry) => entry.sourceIdentityKey)
    .sort();
  return sha256(JSON.stringify(keys));
}

export function excludedCountsByReason(classified: ClassifiedSnapshotSource[]) {
  const counts: Record<Exclude<SourceInventoryClassification, 'CANONICAL_SOURCE'>, number> = {
    GENERATED_DERIVED_ARTIFACT: 0,
    BUILD_OUTPUT: 0,
    VENDORED_RUNTIME: 0,
    BACKUP_OR_ARCHIVE: 0,
    WORKTREE_DUPLICATE: 0,
    EXTERNAL_DEPENDENCY: 0,
    UNKNOWN: 0,
  };
  for (const entry of classified) {
    if (entry.classification !== 'CANONICAL_SOURCE') counts[entry.classification] += 1;
  }
  return counts;
}

export function knownJunkMatches(classified: ClassifiedSnapshotSource[]) {
  const canonicalPaths = classified
    .filter((entry) => entry.classification === 'CANONICAL_SOURCE')
    .map((entry) => entry.repositoryRelativePath);
  const count = (predicate: (path: string) => boolean) => canonicalPaths.filter(predicate).length;
  return {
    target: count((path) => hasSegment(path, ['target'])),
    pythonRuntime: count(looksLikePythonRuntime),
    backup: count(looksLikeBackup),
    generatedBuild: count((path) => looksLikeBuildOutput(path) || looksLikeGeneratedArtifact(path)),
    worktreeDuplicate: count(looksLikeWorktreeDuplicate),
  };
}

export type AtlasSourceClass =
  | 'APPLICATION_CODE'
  | 'DOCUMENTATION'
  | 'FILMCRAFT_SEED'
  | 'SCENE_ASSET'
  | 'MEDIA_ASSET'
  | 'DEPENDENCY'
  | 'GENERATED_ARTIFACT'
  | 'RESEARCH'
  | 'TEST_FIXTURE'
  | 'BINARY'
  | 'UNKNOWN';

export type AtlasIndexingState =
  | 'DISCOVERED'
  | 'METADATA_INDEXED'
  | 'EXTRACTED'
  | 'CHUNKED'
  | 'EMBEDDED'
  | 'PROJECTED'
  | 'DEFERRED'
  | 'BLOCKED'
  | 'MISSING_ON_DISK';

export interface AtlasSourceInventoryRecord {
  repositoryId: string;
  sourceRef: string;
  sourceRevision: string | null;
  relativePath: string;
  extension: string;
  mimeType: string | null;
  byteLength: number;
  sourceSha256: string | null;
  sourceClass: AtlasSourceClass;
  indexingState: AtlasIndexingState;
  exclusionReason: string | null;
  chunkCount: number;
  eg2QualifiedCount: number;
  preserveOriginal: true;
}

const MEDIA_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg',
  '.mp3', '.wav', '.ogg', '.flac',
  '.mp4', '.webm', '.mov',
]);

const SCENE_EXTENSIONS = new Set([
  '.gltf', '.glb', '.obj', '.mtl', '.fbx', '.glsl', '.wgsl', '.vert', '.frag',
]);

const BINARY_EXTENSIONS = new Set([
  '.pt', '.pth', '.safetensors', '.onnx', '.gguf', '.engine', '.bin', '.dll', '.so', '.exe', '.wasm', '.node',
]);

const DOC_EXTENSIONS = new Set([
  '.md', '.mdx', '.txt', '.rst', '.pdf', '.obo',
]);

const CODE_EXTENSIONS = new Set([
  '.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.svelte', '.py', '.go', '.rs', '.cpp', '.c', '.h', '.hpp', '.cu', '.cuh', '.sql', '.json', '.yaml', '.yml', '.toml',
]);

export function classifyAtlasSourceAssetV1(relativePath: string, extension?: string): {
  sourceClass: AtlasSourceClass;
  defaultState: AtlasIndexingState;
  exclusionReason: string | null;
} {
  const norm = normalizeInventoryPath(relativePath);
  const lower = norm.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = (extension ?? (dotIdx >= 0 ? lower.slice(dotIdx) : '')).toLowerCase();

  if (hasSegment(norm, ['node_modules'])) {
    return { sourceClass: 'DEPENDENCY', defaultState: 'DEFERRED', exclusionReason: 'DEPENDENCY_TREE:node_modules' };
  }
  if (hasSegment(norm, ['.venv', '.venv-cu130', '.venv-eg2-gpu', '.venv_turbovec', '.venv-gemma4', '.python311', '__pycache__', '.git'])) {
    return { sourceClass: 'DEPENDENCY', defaultState: 'DEFERRED', exclusionReason: 'RUNTIME_OR_VCS_TREE' };
  }
  if (lower.includes('filmcraft') && (ext === '.json' || lower.includes('seed') || lower.includes('storyboard'))) {
    return { sourceClass: 'FILMCRAFT_SEED', defaultState: 'DISCOVERED', exclusionReason: null };
  }
  if (SCENE_EXTENSIONS.has(ext) || (lower.includes('scene') && (ext === '.json' || lower.includes('camera')))) {
    return { sourceClass: 'SCENE_ASSET', defaultState: 'METADATA_INDEXED', exclusionReason: null };
  }
  if (MEDIA_EXTENSIONS.has(ext)) {
    return { sourceClass: 'MEDIA_ASSET', defaultState: 'METADATA_INDEXED', exclusionReason: 'BINARY_MEDIA_METADATA_ONLY' };
  }
  if (BINARY_EXTENSIONS.has(ext)) {
    return { sourceClass: 'BINARY', defaultState: 'METADATA_INDEXED', exclusionReason: 'BINARY_ARTIFACT_METADATA_ONLY' };
  }
  if (lower.includes('.spec.') || lower.includes('.test.') || hasSegment(norm, ['tests', '__tests__', 'fixtures'])) {
    return { sourceClass: 'TEST_FIXTURE', defaultState: 'DISCOVERED', exclusionReason: null };
  }
  if (DOC_EXTENSIONS.has(ext) || hasSegment(norm, ['docs', 'openspec', '.okf'])) {
    return { sourceClass: 'DOCUMENTATION', defaultState: 'DISCOVERED', exclusionReason: null };
  }
  if (hasSegment(norm, ['dist', 'build', '.svelte-kit', 'target'])) {
    return { sourceClass: 'GENERATED_ARTIFACT', defaultState: 'DEFERRED', exclusionReason: 'GENERATED_BUILD_OUTPUT' };
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return { sourceClass: 'APPLICATION_CODE', defaultState: 'DISCOVERED', exclusionReason: null };
  }
  return { sourceClass: 'UNKNOWN', defaultState: 'METADATA_INDEXED', exclusionReason: null };
}

export function buildAtlasSourceInventoryRecordV1(input: {
  repositoryId: string;
  sourceRef: string;
  sourceRevision: string | null;
  relativePath: string;
  mimeType?: string | null;
  byteLength: number;
  sourceSha256: string | null;
  indexingState?: AtlasIndexingState;
  exclusionReason?: string | null;
  chunkCount?: number;
  eg2QualifiedCount?: number;
}): AtlasSourceInventoryRecord {
  const norm = normalizeInventoryPath(input.relativePath);
  const dotIdx = norm.lastIndexOf('.');
  const extension = dotIdx >= 0 ? norm.slice(dotIdx).toLowerCase() : '';
  const classified = classifyAtlasSourceAssetV1(norm, extension);
  return {
    repositoryId: input.repositoryId,
    sourceRef: input.sourceRef,
    sourceRevision: input.sourceRevision,
    relativePath: norm,
    extension,
    mimeType: input.mimeType ?? null,
    byteLength: input.byteLength,
    sourceSha256: input.sourceSha256,
    sourceClass: classified.sourceClass,
    indexingState: input.indexingState ?? classified.defaultState,
    exclusionReason: input.exclusionReason !== undefined ? input.exclusionReason : classified.exclusionReason,
    chunkCount: input.chunkCount ?? 0,
    eg2QualifiedCount: input.eg2QualifiedCount ?? 0,
    preserveOriginal: true,
  };
}

/**
 * Non-destructive ingestion invariant: S_after === S_before for all original source paths
 * and byte checksums (no deletion or silent mutation of preserved sources).
 */
export function assertNonDestructiveInventoryInvariantV1(
  before: readonly Pick<AtlasSourceInventoryRecord, 'sourceRef' | 'sourceSha256' | 'preserveOriginal'>[],
  after: readonly Pick<AtlasSourceInventoryRecord, 'sourceRef' | 'sourceSha256' | 'preserveOriginal'>[],
): void {
  const afterByRef = new Map(after.map((rec) => [rec.sourceRef, rec]));
  for (const prev of before) {
    if (prev.preserveOriginal !== true) {
      throw new Error(`SOURCE_PRESERVATION_FLAG_FALSE:${prev.sourceRef}`);
    }
    const curr = afterByRef.get(prev.sourceRef);
    if (!curr) {
      throw new Error(`NON_DESTRUCTIVE_INVARIANT_MISSING_SOURCE:${prev.sourceRef}`);
    }
    if (curr.preserveOriginal !== true) {
      throw new Error(`SOURCE_PRESERVATION_FLAG_FALSE:${curr.sourceRef}`);
    }
    if (curr.sourceSha256 !== prev.sourceSha256) {
      throw new Error(`NON_DESTRUCTIVE_INVARIANT_CHECKSUM_DRIFT:${prev.sourceRef}`);
    }
  }
}
