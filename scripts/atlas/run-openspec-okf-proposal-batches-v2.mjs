#!/usr/bin/env node
/** Bounded local driver for the existing OpenSpec proposal and .okf evidence owners. */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((value) => value.startsWith('--')).map((value) => {
  const [key, ...rest] = value.slice(2).split('=');
  return [key, rest.join('=') || true];
}));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const deterministic = args.has('deterministic');
const runId = deterministic
  ? `det-${sha256(Buffer.from([...args.entries()].filter(([key]) => !['out-dir', 'workers', 'batch-workers'].includes(key)).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('\n'))).slice(0, 16)}`
  : new Date().toISOString().replace(/[-:.]/g, '');
const batchSize = Number(args.get('batch-size') ?? 128);
const maxBatches = Number(args.get('max-batches') ?? 1);
const startOffset = Number(args.get('start-offset') ?? 0);
const batchWorkers = Number(args.get('batch-workers') ?? args.get('workers') ?? 4);
const assignmentWorkers = Number(args.get('assignment-workers') ?? 1);
const kClusters = Number(args.get('k') ?? 12);
const evidenceTopK = Number(args.get('top-k') ?? 4);
const workboardPath = path.resolve(ROOT, String(args.get('workboard') ?? '.tmp/atlas/openspec-workboard-current-bound-20261203.json'));
const planPath = path.resolve(ROOT, String(args.get('plan') ?? '.tmp/atlas/okf-root-chunk-plan-20261203-v2.json'));
const outputDir = path.resolve(ROOT, String(args.get('out-dir') ?? `.tmp/atlas/openspec-okf-proposal-batches-${runId}`));
const scratchRoot = path.resolve(ROOT, '.tmp/atlas');
const tsxCliPath = path.join(ROOT, 'sveltekit-frontend/node_modules/tsx/dist/cli.mjs');
const taskBuilderPath = path.join(ROOT, 'scripts/atlas/build-openspec-dag-kag-ace-packets-v1.mts');
const evidenceBuilderPath = path.join(ROOT, 'scripts/atlas/build-openspec-okf-evidence-proposals-v1.mjs');

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function relative(candidate) {
  return path.relative(ROOT, candidate).replaceAll('\\', '/');
}

function runNode(scriptPath, scriptArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [relative(tsxCliPath), relative(scriptPath), ...scriptArgs], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code !== 0) reject(new Error(`BATCH_CHILD_FAILED:${path.basename(scriptPath)}:${code}:${stderr.slice(-4000)}${stdout.slice(-1000)}`));
      else resolve({ stdout, stderr });
    });
  });
}

async function writeManifest(pathname, manifest) {
  const tempPath = `${pathname}.partial`;
  await writeFile(tempPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  await rename(tempPath, pathname);
}

async function writeNewJson(pathname, value) {
  await writeFile(pathname, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
}

async function mapLimit(items, concurrency, operation) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await operation(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function main() {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 128 ||
      !Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 64 ||
      !Number.isSafeInteger(startOffset) || startOffset < 0 ||
      !Number.isSafeInteger(batchWorkers) || batchWorkers < 1 || batchWorkers > 4 ||
      !Number.isSafeInteger(assignmentWorkers) || assignmentWorkers < 1 || assignmentWorkers > 8 ||
      !Number.isSafeInteger(kClusters) || kClusters < 2 || kClusters > 64 ||
      !Number.isSafeInteger(evidenceTopK) || evidenceTopK < 1 || evidenceTopK > 4) {
    throw new Error('BATCH_RUN_BOUNDS_INVALID');
  }
  if (!isWithin(scratchRoot, outputDir) || !isWithin(scratchRoot, workboardPath) || !isWithin(scratchRoot, planPath)) {
    throw new Error('BATCH_INPUTS_AND_OUTPUTS_MUST_STAY_IN_ATLAS_SCRATCH');
  }
  const [workboardBytes, planBytes] = await Promise.all([readFile(workboardPath), readFile(planPath)]);
  const workboard = JSON.parse(workboardBytes.toString('utf8'));
  const plan = JSON.parse(planBytes.toString('utf8'));
  if (workboard.schema !== 'atlas.openspec.workboard.v1' || !Array.isArray(workboard.taskInventory)) throw new Error('CURRENT_WORKBOARD_INVALID');
  if (plan.schema !== 'atlas.okf-chunk-plan.v1' || plan.canonicalAuthority !== false) throw new Error('OKF_CHUNK_PLAN_INVALID');
  await mkdir(path.dirname(outputDir), { recursive: true });
  try { await access(outputDir); throw new Error('BATCH_OUTPUT_DIRECTORY_ALREADY_EXISTS'); }
  catch (error) { if (error?.code !== 'ENOENT') throw error; }
  await mkdir(outputDir, { recursive: false });

  const workboardDigest = sha256(workboardBytes);
  const planDigest = sha256(planBytes);
  const workboardOpenRows = workboard.taskInventory.filter((row) => row.state === 'OPEN').length;
  const manifestPath = path.join(outputDir, 'batch-manifest.json');
  const cohortLimit = Math.min(workboardOpenRows - startOffset, batchSize * maxBatches);
  if (cohortLimit < 1) throw new Error('NO_OPEN_WORKBOARD_ROWS_AT_START_OFFSET');
  const globalTaskBundlePath = path.join(outputDir, 'global-task-cohort.json');
  const globalTaskNdjsonPath = path.join(outputDir, 'global-task-cohort.ndjson');
  const taskBuilderArgs = [
    `--workboard=${relative(workboardPath)}`,
    `--limit=${cohortLimit}`,
    `--offset=${startOffset}`,
    `--workers=${assignmentWorkers}`,
    `--k=${kClusters}`,
    `--out=${relative(globalTaskBundlePath)}`,
    `--ndjson=${relative(globalTaskNdjsonPath)}`,
  ];
  if (deterministic) taskBuilderArgs.push('--deterministic');
  await runNode(taskBuilderPath, taskBuilderArgs);
  const globalTaskBytes = await readFile(globalTaskBundlePath);
  const globalTaskBundle = JSON.parse(globalTaskBytes.toString('utf8'));
  if (globalTaskBundle.workboardSnapshotSha256 !== workboardDigest || globalTaskBundle.batch?.offset !== startOffset ||
      globalTaskBundle.batch?.selectedTaskCount !== globalTaskBundle.packetCount) throw new Error('GLOBAL_TASK_COHORT_BINDING_OR_OFFSET_MISMATCH');
  if (globalTaskBundle.packetCount < 1) throw new Error(`TASK_BATCH_MADE_NO_PROGRESS:${startOffset}`);
  const sourceBindingReviewQueue = (globalTaskBundle.reviewQueue ?? []).filter((row) =>
    String(row.reason ?? '').startsWith('WORKBOARD_') || row.reason === 'DUPLICATE_WORKBOARD_STABLE_KEY' ||
    row.reason === 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW');
  const batchesToBuild = [];
  for (let packetOffset = 0, index = 0; packetOffset < globalTaskBundle.packetCount; packetOffset += batchSize, index += 1) {
    const packets = globalTaskBundle.packets.slice(packetOffset, packetOffset + batchSize);
    const offset = startOffset + packetOffset;
    const nextOffset = offset + packets.length;
    const tag = `batch-${String(index + 1).padStart(3, '0')}-offset-${String(offset).padStart(6, '0')}`;
    const taskBundlePath = path.join(outputDir, `${tag}-tasks.json`);
    const taskNdjsonPath = path.join(outputDir, `${tag}-tasks.ndjson`);
    const taskBundle = {
      ...globalTaskBundle,
      generatedAt: deterministic ? '1970-01-01T00:00:00.000Z' : new Date().toISOString(),
      packetCount: packets.length,
      packets,
      batch: { offset, limit: packets.length, eligibleTaskCount: globalTaskBundle.batch.eligibleTaskCount,
        selectedTaskCount: packets.length, nextOffset, hasMoreTasks: nextOffset < globalTaskBundle.batch.eligibleTaskCount },
      parentCohortSha256: `sha256:${sha256(globalTaskBytes)}`,
    };
    await Promise.all([
      writeNewJson(taskBundlePath, taskBundle),
      writeFile(taskNdjsonPath, `${packets.map((packet) => JSON.stringify(packet)).join('\n')}\n`, { encoding: 'utf8', flag: 'wx' }),
    ]);
    batchesToBuild.push({ index: index + 1, offset, nextOffset, taskBundlePath, taskNdjsonPath, taskBundle });
  }
  const buildResults = await mapLimit(batchesToBuild, batchWorkers, async (batch) => {
    const tag = path.basename(batch.taskBundlePath, '-tasks.json');
    const recommendationPath = path.join(outputDir, `${tag}-recommendations.json`);
    const evidenceArgs = [
      `--tasks=${relative(batch.taskBundlePath)}`,
      `--plan=${relative(planPath)}`,
      `--workboard=${relative(workboardPath)}`,
      `--limit=${batch.taskBundle.packetCount}`,
      '--offset=0',
      `--top-k=${evidenceTopK}`,
      `--expected-plan-sha256=${planDigest}`,
      `--expected-workboard-sha256=${workboardDigest}`,
      `--out=${relative(recommendationPath)}`,
    ];
    if (deterministic) evidenceArgs.push('--deterministic');
    await runNode(evidenceBuilderPath, evidenceArgs);
    const [taskBytes, recommendationBytes] = await Promise.all([readFile(batch.taskBundlePath), readFile(recommendationPath)]);
    const recommendation = JSON.parse(recommendationBytes.toString('utf8'));
    if (recommendation.inputTasksSha256 !== `sha256:${sha256(taskBytes)}` ||
        recommendation.currentWorkboardSha256 !== `sha256:${workboardDigest}` ||
        recommendation.inputPlanSha256 !== `sha256:${planDigest}` || recommendation.canonicalAuthority !== false ||
        recommendation.canonicalWrites !== 0 || recommendation.dispatches !== 0) {
      throw new Error(`RECOMMENDATION_BINDING_OR_AUTHORITY_MISMATCH:${tag}`);
    }
    return {
      index: batch.index,
      offset: batch.offset,
      selectedTaskCount: batch.taskBundle.packetCount,
      nextOffset: batch.nextOffset,
      taskBundlePath: path.basename(batch.taskBundlePath),
      taskBundleSha256: `sha256:${sha256(taskBytes)}`,
      recommendationPath: path.basename(recommendationPath),
      recommendationSha256: `sha256:${sha256(recommendationBytes)}`,
      proposalCount: recommendation.candidateTaskCount,
      reviewQueueCount: recommendation.reviewQueueCount,
      status: recommendation.status,
    };
  });
  const batches = buildResults.sort((a, b) => a.index - b.index);
  const nextOffset = globalTaskBundle.batch.nextOffset;
  const hasMoreTasks = globalTaskBundle.batch.hasMoreTasks;
  const manifest = {
    schema: 'atlas.openspec-okf-proposal-batch-run.v2',
    runId,
    status: hasMoreTasks ? 'PARTIAL_BATCH_LIMIT' : 'COMPLETE_FOR_BOUND_OPEN_TASK_TUPLES',
    workboardPath: relative(workboardPath),
    workboardSha256: `sha256:${workboardDigest}`,
    workboardOpenRows,
    inputPlanPath: relative(planPath),
    inputPlanSha256: `sha256:${planDigest}`,
    globalTaskBundlePath: path.basename(globalTaskBundlePath),
    globalTaskBundleSha256: `sha256:${sha256(globalTaskBytes)}`,
    startOffset,
    nextOffset,
    hasMoreTasks,
    batchesCompleted: batches.length,
    boundTaskTupleCount: batches.reduce((sum, batch) => sum + batch.selectedTaskCount, 0),
    workboardBindingReviewCount: sourceBindingReviewQueue.length,
    workboardBindingReviewReasons: Object.fromEntries(sourceBindingReviewQueue.reduce((counts, row) => {
      counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
      return counts;
    }, new Map())),
    workboardBindingReviewQueue: sourceBindingReviewQueue,
    batchSize,
    kClusters,
    globalCohortKmeans: true,
    evidenceTopK,
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    canonicalWrites: 0,
    datastoreWrites: 0,
    modelCalls: 0,
    dispatches: 0,
    batches,
  };
  await writeManifest(manifestPath, manifest);
  const executionReceipt = {
    schema: 'atlas.openspec-okf-proposal-batch-execution.v1',
    runId,
    manifestSha256: `sha256:${sha256(await readFile(manifestPath))}`,
    batchWorkers,
    assignmentWorkers,
    deterministicArtifacts: deterministic,
    canonicalWrites: 0,
    generatedAt: new Date().toISOString(),
  };
  await writeNewJson(path.join(outputDir, 'execution-receipt.json'), executionReceipt);
  console.log(JSON.stringify({
    schema: manifest.schema,
    status: manifest.status,
    batchesCompleted: manifest.batchesCompleted,
    nextOffset: manifest.nextOffset,
    hasMoreTasks: manifest.hasMoreTasks,
    proposalCount: batches.reduce((sum, batch) => sum + batch.proposalCount, 0),
    reviewQueueCount: batches.reduce((sum, batch) => sum + batch.reviewQueueCount, 0),
    workboardOpenRows: manifest.workboardOpenRows,
    boundTaskTupleCount: manifest.boundTaskTupleCount,
    workboardBindingReviewCount: manifest.workboardBindingReviewCount,
    manifestPath: relative(manifestPath),
    batchWorkers,
    assignmentWorkers,
    canonicalWrites: 0,
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
