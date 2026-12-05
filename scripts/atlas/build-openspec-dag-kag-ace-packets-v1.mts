#!/usr/bin/env tsx
/**
 * OpenSpec DAG/KAG Task Proposal Bundle + Deterministic KMeans Grouper (v1)
 *
 * Read-only offline generator:
 *  - Scans `openspec/changes/**\/tasks.md` for OpenSpec task tuples
 *  - Extracts DAG/KAG helper bindings (`dag_prefill`, `kag_retrieval`, `ace_context`, `eg2_embedding`, `gpu_compute`, `verification_gate`)
 *  - Computes deterministic L2-normalized feature vectors and runs seeded KMeans clustering
 *  - Emits proposal records (`atlas.openspec-dag-kag-proposal.v1`); these are not ACE ContextManifest packets.
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `clusterIsIdentityOrAuthority: false`
 *  - Never fabricates sourceRevision, workspaceRevision, or evidence receipts.
 */
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assignCosineCentroidsParallelV1,
  assertProposalOutputPathsV1,
  parseOpenSpecTaskFileV1,
  resolveCurrentAdmittedWorkspaceV1,
  resolveWorkboardTaskBindingV1,
} from './lib/openspec-task-proposal-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function argValue(name: string): string | undefined {
  const inline = process.argv.slice(2).find((v) => v.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function argValues(name: string): string[] {
  return process.argv.slice(2)
    .filter((value) => value.startsWith(`${name}=`))
    .map((value) => value.slice(name.length + 1))
    .filter(Boolean);
}

const kClusters = Math.max(2, Math.min(64, Number(argValue('--k') ?? '12') || 12));
const limit = Math.max(1, Number(argValue('--limit') ?? '500') || 500);
const offset = Number(argValue('--offset') ?? '0');
const workerCount = Math.max(1, Math.min(8, Number(argValue('--workers') ?? '4') || 4));
const includeArchived = process.argv.includes('--include-archived');
const includeChecked = process.argv.includes('--include-checked');
const requestedTaskIds = [...new Set(argValues('--task-id'))];
const workboardPath = path.resolve(ROOT, argValue('--workboard') ?? 'docs/reports/openspec-workboard-v1.json');
const runId = new Date().toISOString().replace(/[-:.]/g, '');
const defaultOut = `.tmp/atlas/openspec-dag-kag-proposals-${runId}.json`;
const outJsonPath = path.resolve(ROOT, argValue('--out') ?? defaultOut);
const outNdjsonPath = path.resolve(ROOT, argValue('--ndjson') ?? defaultOut.replace(/\.json$/, '.ndjson'));

export type DagKagHelperLane =
  | 'dag_prefill'
  | 'kag_retrieval'
  | 'ace_context'
  | 'eg2_embedding'
  | 'gpu_compute'
  | 'verification_gate';

const HELPER_LANES: readonly DagKagHelperLane[] = [
  'dag_prefill',
  'kag_retrieval',
  'ace_context',
  'eg2_embedding',
  'gpu_compute',
  'verification_gate',
];

const HELPER_KEYWORDS: Record<DagKagHelperLane, RegExp> = {
  dag_prefill: /\b(dag|kanban|prefill|workboard|topological|dependency|cohort)\b/i,
  kag_retrieval: /\b(kag|search|qdrant|pgvector|bm25|rrf|rerank|turbovec|hybrid|graph|pagerank)\b/i,
  ace_context: /\b(ace|context|manifest|packet|engram|valkey|redis|bitfrost|compaction)\b/i,
  eg2_embedding: /\b(eg2|embeddinggemma|semantic_768|mrl|halfvec|18094|8094|embed)\b/i,
  gpu_compute: /\b(cuda|gpu|cuvs|cuml|cugraph|cutile|tensorrt|trt|rtx|vram|kmeans|som)\b/i,
  verification_gate: /\b(test|vitest|audit|verify|readback|receipt|gate|smoke|check)\b/i,
};

const FILE_REF_RE = /(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/g;

async function collectTasksFiles(dir: string, acc: string[] = []): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!includeArchived && entry.name === 'archive') continue;
      await collectTasksFiles(full, acc);
    } else if (entry.isFile() && entry.name === 'tasks.md') {
      acc.push(full);
    }
  }
  return acc;
}

function sha256(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')}`;
}

function classifyHelpers(text: string): DagKagHelperLane[] {
  const matched = HELPER_LANES.filter((lane) => HELPER_KEYWORDS[lane].test(text));
  return matched.length > 0 ? matched : ['verification_gate'];
}

function featurizeTuple(text: string, helpers: readonly DagKagHelperLane[], dim = 64): number[] {
  const vec = new Array<number>(dim).fill(0);
  // 0..5: helper lane indicators
  for (let i = 0; i < HELPER_LANES.length; i++) {
    if (helpers.includes(HELPER_LANES[i])) vec[i] = 1.5;
  }
  // 6..63: deterministic character 3-gram + token hashing
  const tokens = text.toLowerCase().replace(/[^a-z0-9_./-]+/g, ' ').trim().split(/\s+/);
  for (const tok of tokens) {
    if (!tok) continue;
    const h = createHash('sha256').update(tok).digest();
    const idx = 6 + (h.readUInt16BE(0) % (dim - 6));
    const sign = (h[2] & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  let norm = 0;
  for (const v of vec) norm += v * v;
  norm = Math.sqrt(norm) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function dot(a: readonly number[], b: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

async function runDeterministicKmeans(vectors: readonly number[][], k: number, workers: number, maxIter = 20): Promise<{
  assignments: number[];
  centroids: number[][];
}> {
  const n = vectors.length;
  if (n === 0) return { assignments: [], centroids: [] };
  const actualK = Math.min(k, n);
  const dim = vectors[0].length;
  // Deterministic evenly-spaced seed selection
  const centroids: number[][] = [];
  for (let c = 0; c < actualK; c++) {
    const idx = Math.floor((c * n) / actualK);
    centroids.push([...vectors[idx]]);
  }
  let assignments = new Array<number>(n).fill(0);

  for (let iter = 0; iter < maxIter; iter++) {
    const nextAssignments = await assignCosineCentroidsParallelV1(vectors, centroids, workers);
    let changed = 0;
    for (let i = 0; i < n; i++) {
      if (assignments[i] !== nextAssignments[i]) {
        changed++;
      }
    }
    assignments = nextAssignments;
    if (changed === 0 && iter > 0) break;

    const sums = Array.from({ length: actualK }, () => new Array<number>(dim).fill(0));
    const counts = new Array<number>(actualK).fill(0);
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c]++;
      for (let d = 0; d < dim; d++) sums[c][d] += vectors[i][d];
    }
    for (let c = 0; c < actualK; c++) {
      if (counts[c] === 0) continue;
      let norm = 0;
      for (let d = 0; d < dim; d++) norm += sums[c][d] * sums[c][d];
      norm = Math.sqrt(norm) || 1;
      for (let d = 0; d < dim; d++) centroids[c][d] = Number((sums[c][d] / norm).toFixed(6));
    }
  }
  return { assignments, centroids };
}

async function readWorkspaceAdmissionState() {
  try {
    const [admissionRaw, candidateRaw] = await Promise.all([
      readFile(path.join(ROOT, 'docs/reports/workspace-revision-tournament-admission-v1.json'), 'utf8'),
      readFile(path.join(ROOT, 'docs/reports/workspace-revision-from-sealed-multi-repo-snapshot-v1.json'), 'utf8'),
    ]);
    return resolveCurrentAdmittedWorkspaceV1(JSON.parse(admissionRaw), JSON.parse(candidateRaw));
  } catch {
    return { workspaceRevision: null, status: 'BLOCKED_ADMISSION_REPORT_UNAVAILABLE' };
  }
}

async function readCurrentWorkboard() {
  try {
    const bytes = await readFile(workboardPath);
    const workboard = JSON.parse(bytes.toString('utf8'));
    if (workboard?.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory)) return null;
    return { workboard, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch {
    return null;
  }
}

const files = (await collectTasksFiles(path.join(ROOT, 'openspec/changes'))).sort();
const admission = await readWorkspaceAdmissionState();
const workspaceRevision = admission.workspaceRevision;
const workboardSnapshot = await readCurrentWorkboard();

interface RawTuple {
  changeId: string;
  workboardTaskKey: string;
  stableKey: string;
  logicalTaskKey: string | null;
  taskRevision: string;
  taskIdentityBasis: string;
  sourcePath: string;
  lineNumber: number;
  utf8ByteStart: number;
  utf8ByteEnd: number;
  lineSha256: string;
  fileSha256: string;
  checked: boolean;
  checkboxMarker: string;
  taskMarkerDisposition: string;
  sourceCheckboxState: string;
  title: string;
  sourceLocatorRefs: string[];
  helpers: DagKagHelperLane[];
  featureVector: number[];
}

const tuples: RawTuple[] = [];
const reviewQueue: Array<Record<string, unknown>> = [];
for (const file of files) {
  const relPath = path.relative(ROOT, file).replace(/\\/g, '/');
  const changeId = relPath.split('/')[2] ?? 'unknown';
  const parsed = parseOpenSpecTaskFileV1({ bytes: await readFile(file), filePath: relPath, changeId, includeChecked });
  reviewQueue.push(...parsed.reviewQueue);
  for (const row of parsed.rows) {
    const binding = resolveWorkboardTaskBindingV1({
      workboard: workboardSnapshot?.workboard,
      sourcePath: relPath,
      lineNumber: row.lineNumber,
      fileSha256: row.fileSha256,
      checkboxMarker: row.checkboxMarker,
    });
    if (binding.status !== 'BOUND_TO_CURRENT_WORKBOARD_ROW') {
      reviewQueue.push({ reason: binding.status, taskId: null, filePath: relPath, lineNumber: row.lineNumber,
        utf8ByteStart: row.utf8ByteStart, utf8ByteEnd: row.utf8ByteEnd, lineSha256: row.lineSha256,
        fileSha256: row.fileSha256, checkboxMarker: row.checkboxMarker });
      continue;
    }
    const boardTask = binding.task;
    const sourceLocatorRefs = [...new Set(row.title.match(FILE_REF_RE) ?? [])];
    const helpers = classifyHelpers(`${changeId} ${row.title}`);
    tuples.push({
      changeId,
      workboardTaskKey: boardTask.taskKey,
      stableKey: boardTask.stableKey,
      logicalTaskKey: boardTask.logicalTaskKey ?? null,
      taskRevision: boardTask.taskIdentity.taskRevision,
      taskIdentityBasis: boardTask.taskIdentity.basis,
      sourcePath: relPath,
      lineNumber: row.lineNumber,
      utf8ByteStart: row.utf8ByteStart,
      utf8ByteEnd: row.utf8ByteEnd,
      lineSha256: row.lineSha256,
      fileSha256: row.fileSha256,
      checked: row.checked,
      checkboxMarker: row.checkboxMarker,
      taskMarkerDisposition: row.taskMarkerDisposition,
      sourceCheckboxState: boardTask.sourceCheckboxState ?? 'UNKNOWN',
      title: row.title,
      sourceLocatorRefs,
      helpers,
      featureVector: featurizeTuple(`${changeId} ${row.title}`, helpers),
    });
  }
}

const tupleCounts = new Map<string, number>();
for (const tuple of tuples) tupleCounts.set(tuple.stableKey, (tupleCounts.get(tuple.stableKey) ?? 0) + 1);
const duplicateIds = new Set([...tupleCounts].filter(([, count]) => count > 1).map(([stableKey]) => stableKey));
for (const tuple of tuples) {
  if (duplicateIds.has(tuple.stableKey)) {
    reviewQueue.push({ reason: 'DUPLICATE_WORKBOARD_STABLE_KEY', stableKey: tuple.stableKey, sourcePath: tuple.sourcePath, lineNumber: tuple.lineNumber, utf8ByteStart: tuple.utf8ByteStart, utf8ByteEnd: tuple.utf8ByteEnd, fileSha256: tuple.fileSha256 });
  }
}
const uniqueTuples = tuples.filter((tuple) => !duplicateIds.has(tuple.stableKey));
const missingRequestedTaskIds = requestedTaskIds.filter((taskId) =>
  !uniqueTuples.some((tuple) => tuple.logicalTaskKey === taskId && !tuple.checked),
);
if (missingRequestedTaskIds.length > 0) {
  throw new Error(`REQUESTED_CURRENT_OPEN_TASK_IDS_NOT_FOUND:${missingRequestedTaskIds.join(',')}`);
}
const taskScopedTuples = requestedTaskIds.length > 0
  ? uniqueTuples.filter((tuple) => requestedTaskIds.includes(tuple.logicalTaskKey ?? '') && !tuple.checked)
  : uniqueTuples;
if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1) {
  throw new Error('TASK_PROPOSAL_BATCH_BOUNDS_INVALID');
}
const selectedTuples = taskScopedTuples.slice(offset, offset + limit);
const effectiveWorkerCount = Math.max(1, Math.min(workerCount, availableParallelism(), selectedTuples.length || 1));

const { assignments, centroids } = await runDeterministicKmeans(
  selectedTuples.map((t) => t.featureVector),
  kClusters,
  effectiveWorkerCount,
);

const packets = selectedTuples.map((t, idx) => {
  const clusterId = assignments[idx] ?? 0;
  const centroidSim = centroids[clusterId] ? Number(dot(t.featureVector, centroids[clusterId]).toFixed(6)) : 0;
  const basePacket = {
    schema: 'atlas.openspec-dag-kag-proposal.v1' as const,
    workboardTaskKey: t.workboardTaskKey,
    stableKey: t.stableKey,
    logicalTaskKey: t.logicalTaskKey,
    taskRevision: t.taskRevision,
    taskIdentityBasis: t.taskIdentityBasis,
    canonicalTaskIdentityAvailable: Boolean(t.logicalTaskKey) && !t.taskIdentityBasis.includes('AMBIGUOUS'),
    proposalDispatchAllowed: false as const,
    changeId: t.changeId,
    sourcePath: t.sourcePath,
    lineNumber: t.lineNumber,
    sourceSpan: {
      utf8ByteStart: t.utf8ByteStart,
      utf8ByteEnd: t.utf8ByteEnd,
      lineSha256: t.lineSha256,
      fileSha256: t.fileSha256,
      verification: 'LOCAL_CAPTURE_ONLY',
    },
    checked: t.checked,
    checkboxMarker: t.checkboxMarker,
    taskMarkerDisposition: t.taskMarkerDisposition,
    sourceCheckboxState: t.sourceCheckboxState,
    workspaceRevision,
    workspaceAdmissionStatus: admission.status,
    kmeansClusterId: clusterId,
    hashedFeatureCentroidSimilarity: centroidSim,
    dagKagHelpers: t.helpers,
    suggestedMcpToolNames: [
      ...(t.helpers.includes('dag_prefill') ? ['atlas.kanban_dag_prefill_recommendation', 'openspec.frontier'] : []),
      ...(t.helpers.includes('kag_retrieval') ? ['trace.kag_search', 'atlas.packet_dense_search'] : []),
      ...(t.helpers.includes('ace_context') ? ['context.build_ace_packet', 'engram.ace_packet_inject'] : []),
      ...(t.helpers.includes('verification_gate') ? ['ops.run_targeted_test', 'openspec.census'] : []),
    ],
    sourceLocatorRefs: t.sourceLocatorRefs.length > 0 ? t.sourceLocatorRefs : [t.sourcePath],
    summary: t.title.slice(0, 320),
    featureVector64: t.featureVector,
    featureRepresentation: 'DETERMINISTIC_HASHED_TEXT_NOT_EG2',
    authority: 'PROPOSAL_ONLY' as const,
    canonicalAuthority: false as const,
    clusterIsIdentityOrAuthority: false as const,
    canonicalWritesPerformed: false as const,
  };
  return { ...basePacket, packetSha256: sha256(basePacket) };
});

const clusterCounts: Record<number, number> = {};
for (const p of packets) {
  clusterCounts[p.kmeansClusterId] = (clusterCounts[p.kmeansClusterId] ?? 0) + 1;
}

const bundle = {
  schema: 'atlas.openspec-dag-kag-proposal-bundle.v1' as const,
  generatedAt: process.argv.includes('--deterministic') ? '1970-01-01T00:00:00.000Z' : new Date().toISOString(),
  workspaceRevision,
  kClusters: Math.min(kClusters, packets.length),
  cpuAssignmentWorkers: effectiveWorkerCount,
  packetCount: packets.length,
  batch: {
    offset,
    limit,
    eligibleTaskCount: taskScopedTuples.length,
    selectedTaskCount: selectedTuples.length,
    nextOffset: offset + selectedTuples.length,
    hasMoreTasks: offset + selectedTuples.length < taskScopedTuples.length,
  },
  scannedFiles: files.length,
  workboardSnapshotSha256: workboardSnapshot?.sha256 ?? null,
  workboardRowsBound: tuples.length,
  logicalTaskKeyMissingCount: tuples.filter((tuple) => !tuple.logicalTaskKey).length,
  ambiguousTaskIdentityCount: tuples.filter((tuple) => tuple.taskIdentityBasis.includes('AMBIGUOUS')).length,
  unresolvedTaskCount: reviewQueue.filter((row) => String(row.reason).startsWith('WORKBOARD_')).length,
  duplicateWorkboardStableKeyCount: duplicateIds.size,
  reviewQueue,
  workspaceAdmissionStatus: admission.status,
  clusterCounts,
  canonicalAuthority: false as const,
  clusterIsIdentityOrAuthority: false as const,
  canonicalWritesPerformed: false as const,
  localScratchWritesPerformed: true as const,
  aceContextManifestBuilt: false as const,
  sourceAuthorityVerified: false as const,
  llmCalled: false as const,
  packets,
};

const scratchRoot = path.resolve(ROOT, '.tmp/atlas');
assertProposalOutputPathsV1({ paths: [outJsonPath, outNdjsonPath], scratchRoot });
if (outJsonPath === outNdjsonPath) throw new Error('PROPOSAL_OUTPUT_PATHS_MUST_DIFFER');
await mkdir(path.dirname(outJsonPath), { recursive: true });
await Promise.all([outJsonPath, outNdjsonPath].map(async (target) => {
  try {
    await access(target);
    throw new Error('PROPOSAL_OUTPUT_ALREADY_EXISTS');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
}));
await writeFile(outJsonPath, `${JSON.stringify(bundle, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
await writeFile(outNdjsonPath, `${packets.map((p) => JSON.stringify(p)).join('\n')}\n`, { encoding: 'utf8', flag: 'wx' });

console.log(
  JSON.stringify(
    {
      schema: bundle.schema,
      packetCount: bundle.packetCount,
      batch: bundle.batch,
      kClusters: bundle.kClusters,
      cpuAssignmentWorkers: bundle.cpuAssignmentWorkers,
      scannedFiles: bundle.scannedFiles,
      clusterCounts: bundle.clusterCounts,
      outJsonPath: path.relative(ROOT, outJsonPath).replace(/\\/g, '/'),
      outNdjsonPath: path.relative(ROOT, outNdjsonPath).replace(/\\/g, '/'),
      unresolvedTaskCount: bundle.unresolvedTaskCount,
      logicalTaskKeyMissingCount: bundle.logicalTaskKeyMissingCount,
      ambiguousTaskIdentityCount: bundle.ambiguousTaskIdentityCount,
      duplicateWorkboardStableKeyCount: bundle.duplicateWorkboardStableKeyCount,
      workboardSnapshotSha256: bundle.workboardSnapshotSha256,
      workspaceAdmissionStatus: admission.status,
      canonicalAuthority: false,
      canonicalWritesPerformed: false,
      localScratchWritesPerformed: true,
    },
    null,
    2,
  ),
);
