#!/usr/bin/env node
/**
 * run-graphify-daily-startup.mjs
 *
 * Wrapper for graphify:daily npm script.
 * Safe background launcher when invoked manually or by a task.
 * Signals partial/provisional progress via a stable "graphify:daily partial" pattern
 * for problemMatcher.
 */

import { createHash } from 'crypto';
import { execSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';

function writeFileSyncSafe(destPath, content, encoding = 'utf8') {
  try {
    writeFileSync(destPath, content, encoding);
  } catch (err) {
    if (err && (err.code === 'UNKNOWN' || String(err.message).includes('UNKNOWN') || err.code === 'EBUSY' || err.code === 'EPERM')) {
      const tmpPath = destPath + '.tmp.' + process.pid + '.' + Date.now();
      writeFileSync(tmpPath, content, encoding);
      try {
        renameSync(tmpPath, destPath);
      } catch {
        try {
          copyFileSync(tmpPath, destPath);
          unlinkSync(tmpPath);
        } catch {}
      }
    } else {
      throw err;
    }
  }
}
import path from 'path';
import { fileURLToPath } from 'url';
import { acquireStartupLock, releaseStartupLock } from './lib/graphify-startup-lock.mjs';
import { checkDailyLdr } from './lib/ldr-daily-check-v1.mjs';
import { resolveCompletedGraphifyRunV1 } from '../atlas/lib/graphify-run-source-readback-v1.mjs';
import { applySnapshotRetentionV1, planSnapshotRetentionV1 } from '../atlas/lib/workspace-snapshot-retention-v1.mjs';
import { assertGraphifyWorkflowRevisionMatchesAdmissionV1 } from './lib/graphify-workflow-revision-guard-v1.mjs';
import { closeFailedGraphifyExecutionV1 } from './lib/graphify-execution-failure-closer-v1.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
if (process.argv.includes('--ldr-check-only')) {
  const check = await checkDailyLdr(ROOT);
  console.log(JSON.stringify(check));
  process.exit(check.status === 'DEGRADED' ? 1 : 0);
}
const FRONTEND = path.resolve(ROOT, 'sveltekit-frontend');
const PARENT_ATLAS = path.resolve(ROOT, 'packages/parent-atlas');
const DAILY_CHAIN_APPLY_SCRIPT = 'npm run graphify:daily:chain';
const DAILY_CHAIN_TERMINAL_SCRIPT = 'npm run graphify:daily:dry';
const PROMOTION_ADMISSION_SCRIPT = 'node scripts/atlas/require-canonical-projection-admission-v1.mjs';
const STARTUP_LOCK_FILE = path.resolve(ROOT, '.graphify-daily-start.lock');

const quiet = process.env.GRAPHIFY_QUIET === '1';
const refreshFeatures = process.env.GRAPHIFY_FEATURE_RECOMMENDATIONS === '1';
const nativeStructural = process.env.GRAPHIFY_NATIVE_STRUCTURAL === '1';
const nativeStructuralApply = process.env.GRAPHIFY_NATIVE_STRUCTURAL_APPLY === '1';
const nativeStructuralAllowCreateSymbols = process.env.GRAPHIFY_NATIVE_STRUCTURAL_ALLOW_CREATE_SYMBOLS === '1';
const nativeStructuralLimit = process.env.GRAPHIFY_NATIVE_STRUCTURAL_LIMIT || '50';
const nativeStructuralInclude = process.env.GRAPHIFY_NATIVE_STRUCTURAL_INCLUDE || '';
const nativeStructuralReachabilityOut = process.env.GRAPHIFY_NATIVE_STRUCTURAL_REACHABILITY_OUT?.trim() || '';
const neuralPrefill = process.env.GRAPHIFY_NEURAL_PREFILL === '1';
const neuralPrefillShortlist = process.env.GRAPHIFY_NEURAL_PREFILL_SHORTLIST === '1';
const neuralPrefillBaselines = process.env.GRAPHIFY_NEURAL_PREFILL_BASELINES === '1';
const neuralPrefillOnly = process.env.GRAPHIFY_NEURAL_PREFILL_ONLY === '1';
const derivedContext = process.env.GRAPHIFY_DERIVED_CONTEXT === '1';
const dailyEmbeddingOptIn = process.env.GRAPHIFY_DAILY_EMBEDDING === '1';
const dailyEmbeddingBackend = String(process.env.GRAPHIFY_DAILY_EMBEDDING_BACKEND ?? 'eg2_cpu').trim().toLowerCase();
const dailyEmbeddingLimit = Math.max(1, Number.parseInt(process.env.GRAPHIFY_DAILY_EMBEDDING_LIMIT ?? '10', 10) || 10);
const nesPacketMaterialization = process.env.GRAPHIFY_NES_PACKET_MATERIALIZATION === '1';
const nesPacketApply = process.env.GRAPHIFY_NES_PACKET_APPLY === '1';
const nesPacketLimit = Math.max(1, Number.parseInt(process.env.GRAPHIFY_NES_PACKET_LIMIT ?? '128', 10) || 128);
let neuralPrefillStatus = 'NOT_RUN';
let neuralBaselineStatus = 'NOT_RUN';
let derivedContextStatus = 'NOT_RUN';
let dailyEmbeddingStatus = 'NOT_REQUESTED';
let nesPacketStatus = 'NOT_REQUESTED';
// Opt-in (GRAPHIFY_LIVE_EMBEDDER=1): real EmbeddingGemma 2 via the CPU worker on :8094, read-only. Default stays the
// deterministic hash smoke so the daily run does not depend on that worker being up.
// The dry step never invokes projection writers, so the default production-projection profile
// (which requires projection PROVEN) can never pass here. semantic-full keeps the validation and
// semantic checks; projection admission is enforced later by the admission gate.
const provenanceScript = process.env.GRAPHIFY_LIVE_EMBEDDER === '1'
  ? 'npm run atlas:phase109b:workflow:dry -- --live-embedder --profile=semantic-full'
  : 'npm run atlas:phase109b:workflow:dry -- --profile=semantic-full';
const TERMINAL_RUN_AUTHORIZATION = 'AUTHORIZE_GRAPHIFY_POST_PHASE16_TERMINAL_RUN_V1';
const ADMISSION_REPORT = path.resolve(ROOT, 'docs/reports/workspace-revision-tournament-admission-v1.json');
const ADMITTED_SNAPSHOT_DIR = path.resolve(ROOT, 'docs/reports/workspace-source-snapshots');

function readAdmittedSnapshotBinding() {
  if (!existsSync(ADMISSION_REPORT)) throw new Error('GRAPHIFY_ADMITTED_WORKSPACE_REVISION_MISSING');
  const admission = JSON.parse(readFileSync(ADMISSION_REPORT, 'utf8'));
  if (admission.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED'
    || admission.authority !== true
    || typeof admission.workspaceRevision !== 'string'
    || typeof admission.snapshotRevision !== 'string') {
    throw new Error('GRAPHIFY_ADMITTED_WORKSPACE_REVISION_INVALID');
  }
  const snapshotPath = path.resolve(ADMITTED_SNAPSHOT_DIR, `${admission.snapshotRevision.replace(/^sha256:/, '')}.json`);
  if (!existsSync(snapshotPath)) throw new Error('GRAPHIFY_ADMITTED_WORKSPACE_SNAPSHOT_MISSING');
  const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  if (snapshot.snapshotRevision !== admission.snapshotRevision || !Array.isArray(snapshot.sources) || snapshot.sources.length === 0) {
    throw new Error('GRAPHIFY_ADMITTED_WORKSPACE_SNAPSHOT_INVALID');
  }
  return { admission, snapshot, snapshotPath };
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function sha256(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : stable(value), 'utf8').digest('hex');
}

// The hygiene audit owns the admitted source selection. Re-run it read-only against the materialized
// bytes and fail closed unless its canonical count and selection checksum equal the admission's.
function readAdmittedSelectionBinding({ admission, snapshot, materializedRoot }) {
  const reportRelative = '.tmp/atlas/graphify-daily-selection-hygiene-v1.json';
  const readRootRelative = path.relative(ROOT, materializedRoot).replaceAll('\\', '/');
  const manifestRelative = path.relative(ROOT, path.resolve(ADMITTED_SNAPSHOT_DIR, `${admission.snapshotRevision.replace(/^sha256:/, '')}.json`)).replaceAll('\\', '/');
  execSync(`npx tsx ../scripts/atlas/audit-canonical-source-inventory-hygiene-v1.mts --manifest=${manifestRelative} --source-read-root=${readRootRelative} --report=${reportRelative}`, {
    cwd: FRONTEND,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 20 * 60 * 1000,
    shell: true,
  });
  const hygiene = JSON.parse(readFileSync(path.resolve(ROOT, reportRelative), 'utf8'));
  if (hygiene.status !== 'SOURCE_INVENTORY_HYGIENE_PASS' || (hygiene.blockers ?? []).length !== 0) {
    throw new Error(`GRAPHIFY_SELECTION_HYGIENE_NOT_PASS:${hygiene.status}`);
  }
  if (hygiene.canonicalSourceCount !== admission.sourceCount
    || hygiene.sourceSelectionChecksum !== admission.sourceSelectionChecksum) {
    throw new Error('GRAPHIFY_SELECTION_MISMATCH_WITH_ADMISSION');
  }
  const selectedKeys = new Set(hygiene.canonicalSources.map((source) => source.sourceIdentityKey));
  const selectedSources = snapshot.sources.filter((source) =>
    selectedKeys.has(source.sourceIdentityKey ?? `${source.repositoryId}:${source.repositoryRelativePath}`));
  if (selectedSources.length !== admission.sourceCount) {
    throw new Error('GRAPHIFY_SELECTION_SNAPSHOT_COUNT_MISMATCH');
  }
  return { reportRelative, selectedSources, selectionChecksum: hygiene.sourceSelectionChecksum };
}

// The derivation owner recomputes the workspace revision from the sealed snapshot against its
// materialized bytes. Fail closed unless it reproduces the admitted revision.
function readAdmittedDerivationBinding({ admission, snapshot, materializedRoot }) {
  const reportRelative = '.tmp/atlas/graphify-daily-derivation-v1.json';
  const readRootRelative = path.relative(ROOT, materializedRoot).replaceAll('\\', '/');
  const snapshotRelative = path.relative(ROOT, path.resolve(ADMITTED_SNAPSHOT_DIR, `${admission.snapshotRevision.replace(/^sha256:/, '')}.json`)).replaceAll('\\', '/');
  execSync(`npx tsx scripts/atlas/derive-workspace-revision-from-sealed-multi-repo-snapshot-v1.mts --snapshot=${snapshotRelative} --source-read-root=${readRootRelative} --report=${reportRelative}`, {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 20 * 60 * 1000,
    shell: true,
  });
  const derivation = JSON.parse(readFileSync(path.resolve(ROOT, reportRelative), 'utf8'));
  if (derivation.status !== 'WORKSPACE_REVISION_CANDIDATE_READY_FOR_ADMISSION' || (derivation.blockers ?? []).length !== 0) {
    throw new Error(`GRAPHIFY_DERIVATION_NOT_READY:${derivation.status}`);
  }
  if (derivation.workspaceRevisionCandidate !== admission.workspaceRevision || derivation.sourceCount !== snapshot.sources.length) {
    throw new Error('GRAPHIFY_DERIVATION_MISMATCH_WITH_ADMISSION');
  }
  return { workspaceRevision: derivation.workspaceRevisionCandidate, sourceCount: derivation.sourceCount, reportRelative };
}

function writeGraphifyExecutionSourceV2({ admission, snapshot, materializedRoot, selection }) {
  const repositoryRows = new Map();
  for (const source of selection.selectedSources) {
    const repositoryId = String(source.repositoryId ?? '');
    const repositoryRelativePath = String(source.repositoryRelativePath ?? source.sourceRef ?? '').replaceAll('\\', '/');
    const row = repositoryRows.get(repositoryId) ?? { repositoryId, paths: [] };
    row.paths.push(repositoryRelativePath);
    repositoryRows.set(repositoryId, row);
  }
  const repositories = [...repositoryRows.values()].sort((a, b) => a.repositoryId.localeCompare(b.repositoryId)).map((row) => ({
    repositoryId: row.repositoryId,
    sourceCount: row.paths.length,
    membershipChecksum: `sha256:${sha256([...row.paths].sort())}`,
  }));
  const descriptor = {
    schema: 'atlas.graphify-execution-source.v2',
    sourceKind: 'ADMITTED_WORKSPACE_SNAPSHOT',
    workspaceRevision: admission.workspaceRevision,
    snapshotRevision: admission.snapshotRevision,
    materializedRoot,
    snapshotSourceCount: snapshot.sources.length,
    sourceCount: selection.selectedSources.length,
    repositoryCount: repositories.length,
    sourceCohortChecksum: snapshot.sourceMembershipChecksum ?? null,
    selectionChecksum: selection.selectionChecksum,
    selectionReportRef: selection.reportRelative,
    repositories,
    admissionReceiptRef: 'docs/reports/workspace-revision-tournament-admission-v1.json',
  };
  const descriptorPath = path.resolve(ROOT, 'docs/reports/graphify-execution-source-v2.json');
  writeFileSyncSafe(descriptorPath, `${JSON.stringify(descriptor, null, 2)}\n`, 'utf8');
  return descriptorPath;
}

function writeNativeStructuralReachability(state) {
  if (!nativeStructuralReachabilityOut) return;
  const outputPath = path.isAbsolute(nativeStructuralReachabilityOut)
    ? nativeStructuralReachabilityOut
    : path.resolve(ROOT, nativeStructuralReachabilityOut);
  const payload = {
    schema: 'atlas.graphify-native-structural-reachability.v1',
    generatedAt: new Date().toISOString(),
    wrapper: 'scripts/startup/run-graphify-daily-startup.mjs',
    nativeStructuralEnabled: nativeStructural,
    applyRequested: nativeStructuralApply,
    allowCreateSymbolsRequested: nativeStructuralAllowCreateSymbols,
    limit: Number(nativeStructuralLimit),
    includePrefix: nativeStructuralInclude || null,
    ...state,
  };
  const receipt = { ...payload, outputChecksum: sha256(payload) };
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
}

function writeNeuralPrefillDailyReceipt(state) {
  const reportPaths = [
    'docs/reports/atlas-graphify-nlp-prefill-dry-v1.json',
    'docs/reports/atlas-neural-prefill-validation-v1.json',
    'docs/reports/ast-domain-baselines-dry-v1.json',
    'docs/reports/atlas-candidate-shortlist-receipt-v1.json',
    'docs/reports/atlas-derived-context-read-v1.json',
  ];
  const children = reportPaths.filter((relativePath) => existsSync(path.resolve(ROOT, relativePath))).map((relativePath) => {
    const content = readFileSync(path.resolve(ROOT, relativePath), 'utf8');
    return { path: relativePath, checksum: sha256(content) };
  });
  const payload = {
    schema: 'atlas.graphify-neural-prefill-daily-receipt.v1',
    generatedAt: new Date().toISOString(),
    wrapper: 'scripts/startup/run-graphify-daily-startup.mjs',
    optIn: neuralPrefill || neuralPrefillShortlist || neuralPrefillBaselines,
    shortlistOptIn: neuralPrefillShortlist,
    baselinesOptIn: neuralPrefillBaselines,
    baselineRequested: neuralPrefill || neuralPrefillBaselines,
    baselineStatus: neuralBaselineStatus,
    derivedContextOptIn: derivedContext,
    derivedContextStatus,
    readOnly: true,
    canonicalWrites: false,
    qdrantWrites: false,
    valkeyWrites: false,
    ...state,
    children,
  };
  const outputPath = path.resolve(ROOT, 'docs/reports/atlas-graphify-neural-prefill-daily-v1.json');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify({ ...payload, outputChecksum: sha256(payload) }, null, 2)}\n`, 'utf8');
}

function writeDailyEmbeddingReceipt(state) {
  const payload = {
    schema: 'atlas.graphify-daily-embedding-backend.v1',
    generatedAt: new Date().toISOString(),
    wrapper: 'scripts/startup/run-graphify-daily-startup.mjs',
    optIn: dailyEmbeddingOptIn,
    backend: dailyEmbeddingBackend,
    endpoint: dailyEmbeddingBackend === 'eg2_cpu'
      ? 'http://127.0.0.1:8094/embed'
      : process.env.EMBED_SERVER_URL ?? null,
    limit: dailyEmbeddingLimit,
    readOnly: true,
    canonicalWrites: false,
    qdrantWrites: false,
    postgresWrites: false,
    ...state,
  };
  const outputPath = path.resolve(ROOT, 'docs/reports/graphify-daily-embedding-backend-v1.json');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify({ ...payload, outputChecksum: sha256(payload) }, null, 2)}\n`, 'utf8');
}

function writeNesPacketReceipt(state) {
  const payload = {
    schema: 'atlas.graphify-daily-nes-packet-materialization.v1',
    generatedAt: new Date().toISOString(),
    wrapper: 'scripts/startup/run-graphify-daily-startup.mjs',
    optIn: nesPacketMaterialization,
    applyRequested: nesPacketApply,
    limit: nesPacketLimit,
    onlyMissing: true,
    ...state,
  };
  const outputPath = path.resolve(ROOT, 'docs/reports/graphify-daily-nes-packet-materialization-v1.json');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify({ ...payload, outputChecksum: sha256(payload) }, null, 2)}\n`, 'utf8');
}

if (!acquireStartupLock(STARTUP_LOCK_FILE, { script: 'run-graphify-daily-startup.mjs' })) {
  if (!quiet) console.log('[graphify:daily] Another startup lock is active; backing off.');
  console.log('graphify:daily complete');
  process.exit(75);
}

process.on('exit', () => releaseStartupLock(STARTUP_LOCK_FILE));
process.on('SIGINT', () => {
  releaseStartupLock(STARTUP_LOCK_FILE);
  process.exit(130);
});
process.on('SIGTERM', () => {
  releaseStartupLock(STARTUP_LOCK_FILE);
  process.exit(143);
});

const LIFECYCLE_RECEIPT = path.resolve(ROOT, 'docs/reports/graphify-daily-lifecycle-v1.json');
const readLifecycleReceipt = () => (existsSync(LIFECYCLE_RECEIPT) ? JSON.parse(readFileSync(LIFECYCLE_RECEIPT, 'utf8')) : null);
let lifecycleOpenAttempted = false;
let previousExecutionId = null;

// Called only from the failure handler: a failed chain must not silently leave its row RUNNING.
function closeFailedExecution() {
  return closeFailedGraphifyExecutionV1({
    openAttempted: lifecycleOpenAttempted,
    previousExecutionId,
    workspaceRevision: process.env.ATLAS_GRAPHIFY_EXPECTED_WORKSPACE_REVISION ?? null,
    terminalAuthorized: process.env.ATLAS_GRAPHIFY_TERMINAL_AUTHORIZATION === TERMINAL_RUN_AUTHORIZATION,
    readReceipt: readLifecycleReceipt,
    runComplete: (env) => execSync('npx tsx scripts/atlas/graphify-daily-lifecycle-complete-v1.mjs', {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: quiet ? 'ignore' : 'inherit',
      timeout: 60 * 1000,
      shell: true,
    }),
  });
}

try {
  if (!quiet) console.log('[graphify:daily] Starting...');
  // Advisory only. Independent of the source and projection admission gates.
  if (process.env.GRAPHIFY_LDR_CHECK !== '0') {
    try {
      const check = await checkDailyLdr(ROOT);
      const dir = path.resolve(ROOT, '.tmp/atlas/graphify-ldr');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, sha256(check).replace('sha256:', '') + '.json'), JSON.stringify(check), {flag:'wx'});
      if (!quiet || check.status === 'DEGRADED') console.log('[graphify:daily] LDR', check.status);
    } catch { console.warn('[graphify:daily] LDR preflight receipt unavailable'); }
  }

  const admittedSnapshotBinding = readAdmittedSnapshotBinding();
  process.env.ATLAS_GRAPHIFY_EXPECTED_WORKSPACE_REVISION = admittedSnapshotBinding.admission.workspaceRevision;
  process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_PATH = admittedSnapshotBinding.snapshotPath;
  execSync(`npx tsx scripts/atlas/materialize-workspace-source-snapshot-v1.mts --snapshot="${admittedSnapshotBinding.snapshotPath}"`, {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 10 * 60 * 1000,
  });
  process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT = path.resolve(ROOT, '.tmp', 'workspace-source-snapshots', admittedSnapshotBinding.snapshot.snapshotRevision.replace(/^sha256:/, ''));
  // Each admitted revision materializes a full ~0.5 GiB source copy. Report superseded roots and
  // stale `.partial-<pid>` stages every run; delete them only when GRAPHIFY_SNAPSHOT_PRUNE=1.
  try {
    const snapshotsRoot = path.resolve(ROOT, '.tmp', 'workspace-source-snapshots');
    const retention = planSnapshotRetentionV1({
      snapshotsRoot,
      keepRevision: admittedSnapshotBinding.snapshot.snapshotRevision,
      keepLatest: Number.parseInt(process.env.GRAPHIFY_SNAPSHOT_KEEP_LATEST ?? '2', 10) || 2,
    });
    const pruned = applySnapshotRetentionV1(retention, { apply: process.env.GRAPHIFY_SNAPSHOT_PRUNE === '1', snapshotsRoot });
    if (retention.prune.length > 0) {
      console.log(`[graphify:daily] snapshot retention: ${retention.prune.length} reclaimable entries (${(retention.reclaimBytes / 1048576).toFixed(0)} MiB); ${pruned.applied ? 'pruned' : 'report-only (set GRAPHIFY_SNAPSHOT_PRUNE=1 to delete)'}`);
    }
  } catch (error) {
    console.log(`[graphify:daily] snapshot retention skipped: ${error instanceof Error ? error.message : String(error)}`);
  }
  const admittedSelection = readAdmittedSelectionBinding({
    admission: admittedSnapshotBinding.admission,
    snapshot: admittedSnapshotBinding.snapshot,
    materializedRoot: process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT,
  });
  process.env.ATLAS_GRAPHIFY_EXECUTION_SOURCE_DESCRIPTOR = writeGraphifyExecutionSourceV2({
    admission: admittedSnapshotBinding.admission,
    snapshot: admittedSnapshotBinding.snapshot,
    materializedRoot: process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT,
    selection: admittedSelection,
  });
  if (!quiet) console.log(`[graphify:daily] Bound to admitted workspace snapshot (${admittedSnapshotBinding.snapshot.sources.length} sources)...`);

  if (!quiet) console.log('[graphify:daily] Running repository provenance dry-run...');
  execSync(provenanceScript, {
    cwd: FRONTEND,
    stdio: 'inherit',
    timeout: 10 * 60 * 1000
  });
  if (!quiet) console.log('[graphify:daily] Repository provenance dry-run complete');

  // Normalize the agentic provenance output into a stable workflow receipt.
  // This is a local read-only artifact; Postgres ownership remains gated separately.
  execSync('node scripts/atlas/prepare-graphify-daily-workflow-receipt.mjs', {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 60 * 1000
  });

  const workflowReceiptPath = path.resolve(ROOT, 'docs/reports/graphify-daily-workflow-receipt.json');
  const workflowReceipt = JSON.parse(readFileSync(workflowReceiptPath, 'utf8'));
  // The guard checks the revision recomputed from the admitted snapshot's materialized bytes, not
  // the observer's candidate file (its revision is a different digest, from an older capture).
  const derivedBinding = readAdmittedDerivationBinding({
    admission: admittedSnapshotBinding.admission,
    snapshot: admittedSnapshotBinding.snapshot,
    materializedRoot: process.env.ATLAS_GRAPHIFY_SOURCE_SNAPSHOT_ROOT,
  });
  assertGraphifyWorkflowRevisionMatchesAdmissionV1(
    {
      ...workflowReceipt,
      sourceBindingObservation: {
        ...workflowReceipt.sourceBindingObservation,
        workspaceRevision: derivedBinding.workspaceRevision,
      },
    },
    admittedSnapshotBinding.admission.workspaceRevision,
  );
  const observedSourceCount = Number(
    workflowReceipt.sourceBindingObservation?.sourceCount
      ?? workflowReceipt.stages?.snapshot?.totalFiles
      ?? workflowReceipt.sourceCount
      ?? 0,
  );
  const admittedSourceCount = admittedSnapshotBinding.snapshot.sources.length;
  if (observedSourceCount !== admittedSourceCount) {
    throw new Error(`GRAPHIFY_ADMITTED_SNAPSHOT_SOURCE_COUNT_MISMATCH:${observedSourceCount}:${admittedSourceCount}`);
  }

  // Pre-admission binding owner (dry run only). It verifies the atlas_workspace_source_bindings table
  // and writes a plan under .tmp/atlas. It never writes to the database; a write needs the
  // explicit --apply --confirm CANONICAL_SOURCE_BINDING_WRITE gate in a separate approved step.
  const bindingPlanRelative = '.tmp/atlas/workspace-source-binding-dryrun-c636.json';
  execSync(`npx tsx scripts/atlas/bind-admitted-workspace-sources-v1.mts --report=${bindingPlanRelative}`, {
    cwd: FRONTEND,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 20 * 60 * 1000,
    shell: true,
  });
  const bindingPlan = JSON.parse(readFileSync(path.resolve(ROOT, bindingPlanRelative), 'utf8'));
  if (bindingPlan.status !== 'BINDING_DRY_RUN_READY_NOT_WRITTEN' || bindingPlan.tableOk !== true
    || bindingPlan.targetWorkspaceRevision !== admittedSnapshotBinding.admission.workspaceRevision
    || bindingPlan.dbWritesPerformed !== false) {
    throw new Error(`GRAPHIFY_SOURCE_BINDING_DRY_RUN_NOT_READY:${bindingPlan.status}`);
  }
  if (!quiet) console.log(`[graphify:daily] Binding dry run ready: ${bindingPlan.rowCount} rows (not written)`);

  if (derivedContext) {
    if (!quiet) console.log('[graphify:daily] Running optional derived-context read lane...');
    try {
      execSync('node scripts/atlas/graphify-derived-context-read.mjs', {
        cwd: ROOT,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 35 * 60 * 1000,
      });
      derivedContextStatus = 'PASS';
    } catch (derivedContextError) {
      derivedContextStatus = 'DEGRADED';
      console.warn(`[graphify:daily] Derived-context lane degraded; continuing existing Graphify chain: ${derivedContextError.message}`);
    }
  }

  // Optional read-only neural/AST/NLP prefill. This is deliberately before
  // the mutating daily chain and fail-open while the lane is in progress.
  if (neuralPrefill) {
    if (!quiet) console.log('[graphify:daily] Running optional neural prefill dry pass...');
    try {
      execSync('npm run atlas:graphify:nlp:passes:dry', {
        cwd: FRONTEND,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 20 * 60 * 1000,
      });
      if (neuralPrefill || neuralPrefillBaselines) {
        execSync('npm run atlas:ast-domain:baselines:dry', {
          cwd: FRONTEND,
          stdio: quiet ? 'ignore' : 'inherit',
          timeout: 5 * 60 * 1000,
        });
        neuralBaselineStatus = 'PASS';
      }
      execSync('npm run atlas:neural:prefill:validate', {
        cwd: FRONTEND,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 60 * 1000,
      });
      if (neuralPrefillShortlist) {
        execSync('npm run atlas:neural:prefill:shortlist:dry', {
          cwd: FRONTEND,
          stdio: quiet ? 'ignore' : 'inherit',
          timeout: 5 * 60 * 1000,
        });
      }
      neuralPrefillStatus = 'PASS';
      if (!quiet) console.log('[graphify:daily] Neural prefill dry pass validated.');
    } catch (prefillError) {
      neuralPrefillStatus = 'DEGRADED';
      if (neuralPrefill || neuralPrefillBaselines) neuralBaselineStatus = 'DEGRADED';
      console.warn(`[graphify:daily] Neural prefill degraded; continuing existing Graphify chain: ${prefillError.message}`);
    }
  }

  if (neuralPrefillShortlist && !neuralPrefill) {
    try {
      execSync('npm run atlas:neural:prefill:shortlist:dry', {
        cwd: FRONTEND,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 5 * 60 * 1000,
      });
      neuralPrefillStatus = 'PASS';
    } catch (shortlistError) {
      neuralPrefillStatus = 'DEGRADED';
      console.warn(`[graphify:daily] Neural shortlist degraded; continuing existing Graphify chain: ${shortlistError.message}`);
    }
  }

  if (neuralPrefillBaselines && !neuralPrefill) {
    try {
      execSync('npm run atlas:ast-domain:baselines:dry', {
        cwd: FRONTEND,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 5 * 60 * 1000,
      });
      neuralBaselineStatus = 'PASS';
      neuralPrefillStatus = 'PASS';
    } catch (baselineError) {
      neuralBaselineStatus = 'DEGRADED';
      neuralPrefillStatus = 'DEGRADED';
      console.warn(`[graphify:daily] AST-domain baselines degraded; continuing existing Graphify chain: ${baselineError.message}`);
    }
  }

  if (neuralPrefill || neuralPrefillShortlist || neuralPrefillBaselines || derivedContext) {
    writeNeuralPrefillDailyReceipt({
      status: neuralPrefillStatus,
      neuralPrefill,
      neuralPrefillShortlist,
      fallbackPolicy: 'CONTINUE_WITH_EXISTING_GRAPHIFY_RECEIPT',
    });
  }

  // Optional embedding backend validation and bounded index dry-run. This is
  // separate from the mutating daily chain so a faster server cannot bypass
  // the current source-lineage halt.
  if (dailyEmbeddingOptIn) {
    const allowedBackends = new Set(['eg2_cpu', 'llama_cpp_gguf']);
    if (!allowedBackends.has(dailyEmbeddingBackend)) {
      dailyEmbeddingStatus = 'INVALID_BACKEND';
      writeDailyEmbeddingReceipt({ status: dailyEmbeddingStatus, error: `Unsupported backend: ${dailyEmbeddingBackend}` });
      throw new Error(`GRAPHIFY_DAILY_EMBEDDING_BACKEND_UNSUPPORTED:${dailyEmbeddingBackend}`);
    }

    try {
      if (dailyEmbeddingBackend === 'llama_cpp_gguf') {
        if (!quiet) console.log('[graphify:daily] Validating CUDA/GGUF embedding backend...');
        execSync('node scripts/atlas/audit-onnx-embedding-server.mjs', {
          cwd: ROOT,
          stdio: quiet ? 'ignore' : 'inherit',
          timeout: 60 * 1000,
        });
      }

      // EG2 uses the read-only CPU worker smoke; the full-repo indexer dry run is EG1-only.
      const dryRunCommand = dailyEmbeddingBackend === 'eg2_cpu'
        ? 'node scripts/atlas/smoke-eg2-cpu-onnx-v1.mjs'
        : [
          'node scripts/atlas/index-full-repo-for-search.mjs',
          '--dry-run',
          `--limit=${dailyEmbeddingLimit}`,
        ].join(' ');
      if (!quiet) console.log(`[graphify:daily] Running read-only embedding check (${dailyEmbeddingBackend})...`);
      execSync(dryRunCommand, {
        cwd: ROOT,
        env: { ...process.env, EMBEDDING_BACKEND: dailyEmbeddingBackend },
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 10 * 60 * 1000,
      });
      dailyEmbeddingStatus = 'DRY_RUN_PASS';
      writeDailyEmbeddingReceipt({ status: dailyEmbeddingStatus, dryRun: true });
    } catch (embeddingError) {
      dailyEmbeddingStatus = 'DEGRADED';
      writeDailyEmbeddingReceipt({
        status: dailyEmbeddingStatus,
        dryRun: true,
        error: embeddingError instanceof Error ? embeddingError.message : String(embeddingError),
      });
      console.warn(`[graphify:daily] Embedding backend validation degraded; continuing existing Graphify chain: ${embeddingError.message}`);
    }
  }

  if (neuralPrefillOnly) {
    if (!neuralPrefill && !neuralPrefillShortlist && !neuralPrefillBaselines) {
      throw new Error('GRAPHIFY_NEURAL_PREFILL_ONLY requires an opt-in neural lane');
    }
    console.log('graphify:daily neural-prefill-only complete');
    process.exit(0);
  }

  // GRAPHIFY-PROMOTION-ADMISSION-01: ordinary daily runs must not reach their
  // apply-capable chain until the read-only fabric audit proves SAFE_TO_PROJECT.
  // A snapshot-bound terminal run is a distinct, explicitly authorized
  // bootstrap boundary: it must establish the execution/membership receipt
  // before graph and ordinal manifests can exist. It does not promote any
  // projection and does not authorize later repair or broad reindex work.
  const snapshotTerminalRunAuthorized = process.env.ATLAS_GRAPHIFY_TERMINAL_AUTHORIZATION === TERMINAL_RUN_AUTHORIZATION;
  const admissionStartedAtMs = Date.now();
  if (snapshotTerminalRunAuthorized) {
    if (!quiet) console.log('[graphify:daily] Snapshot terminal authorization accepted; deferring projection admission until post-run readback.');
  } else {
    if (!quiet) console.log('[graphify:daily] Checking canonical projection admission...');
    execSync(PROMOTION_ADMISSION_SCRIPT, {
      cwd: ROOT,
      stdio: quiet ? 'ignore' : 'inherit',
      timeout: 10 * 60 * 1000,
      shell: true,
    });
  }

  // GRAPHIFY-OPEN-CLOSE-LIVE-WIRING-01 (2026-09-03): opens a real graphify_runs row and binds a
  // real, materialized WorkspaceRevisionRecordV1 to it before the actual indexing chain runs.
  // A canonical run without a durable open/bind record cannot be promoted.
  // Fail closed before any apply-capable child is started.
  if (!quiet) console.log('[graphify:daily] Opening graphify_runs lifecycle row...');
  previousExecutionId = readLifecycleReceipt()?.executionId ?? null;
  lifecycleOpenAttempted = true;
  execSync('npx tsx scripts/atlas/graphify-daily-lifecycle-open-v1.mjs', {
    cwd: ROOT,
    stdio: quiet ? 'ignore' : 'inherit',
    timeout: 5 * 60 * 1000,
    shell: true,
  });
  const lifecycleOpened = true;

  // Run from sveltekit-frontend directory to resolve npm scripts
  //
  // graphify:daily:chain runs 6 sequential steps (dedup-validation,
  // materialize, cold-processing, phase8-fanout's own 9 sub-steps,
  // qdrant tag-mirror, feature-map-sync) over the full production
  // packet corpus (60K+ rows). A 5-minute timeout here silently killed
  // the chain mid-run with ETIMEDOUT regardless of progress — phase8's
  // own fanout orchestrator already grants itself a 2h overall-timeout
  // (see run-atlas-phase8-fanout.mjs), so the outer wrapper must not be
  // shorter than that. 3h gives headroom for the steps around it.
  const dailyChainScript = snapshotTerminalRunAuthorized
    ? DAILY_CHAIN_TERMINAL_SCRIPT
    : DAILY_CHAIN_APPLY_SCRIPT;
  if (!quiet) {
    console.log(`[graphify:daily] Running ${snapshotTerminalRunAuthorized ? 'snapshot terminal read-only' : 'production apply'} chain...`);
  }
  execSync(dailyChainScript, {
    cwd: FRONTEND,
    // The chain's first step is the same admission gate; let it evaluate the audit this run just produced.
    env: { ...process.env, ATLAS_GRAPHIFY_ADMISSION_REUSE_AFTER_MS: String(admissionStartedAtMs) },
    stdio: 'inherit',
    timeout: 3 * 60 * 60 * 1000 // 3 hour timeout
  });

  // Close the lifecycle row opened above. A close failure is a failed daily
  // run: the caller must not interpret process completion as a terminal receipt.
  if (lifecycleOpened) {
    if (!quiet) console.log('[graphify:daily] Completing graphify_runs lifecycle row...');
    execSync('npx tsx scripts/atlas/graphify-daily-lifecycle-complete-v1.mjs', {
      cwd: ROOT,
      stdio: quiet ? 'ignore' : 'inherit',
      timeout: 60 * 1000,
      shell: true,
    });
  }

  // NES/CHROM is a derived packet projection over the refreshed feature map.
  // Keep it opt-in and bounded so restoring the table cannot silently trigger
  // a corpus-wide packet/cache write during an ordinary daily run.
  if (nesPacketMaterialization) {
    const nesArgs = [
      'node scripts/atlas/materialize-nes-packets.mjs',
      '--only-missing',
      `--limit=${nesPacketLimit}`,
      nesPacketApply ? '' : '--dry-run',
    ].filter(Boolean).join(' ');
    if (!quiet) {
      console.log(`[graphify:daily] NES/CHROM packet stage ${nesPacketApply ? 'APPLY' : 'DRY-RUN'} (limit=${nesPacketLimit})...`);
    }
    try {
      execSync(nesArgs, {
        cwd: ROOT,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 30 * 60 * 1000,
      });
      nesPacketStatus = nesPacketApply ? 'APPLY_PASS' : 'DRY_RUN_PASS';
      writeNesPacketReceipt({ status: nesPacketStatus, command: nesArgs });
    } catch (nesError) {
      nesPacketStatus = 'DEGRADED';
      writeNesPacketReceipt({
        status: nesPacketStatus,
        command: nesArgs,
        error: nesError instanceof Error ? nesError.message : String(nesError),
      });
      console.warn(`[graphify:daily] NES/CHROM packet stage degraded; continuing daily completion: ${nesError.message}`);
    }
  }

  // Read-only BM25 plan consumes the completed Graphify run when the control plane is installed.
  // It never creates an index receipt or mutates Postgres.
  if (!quiet) console.log('[graphify:daily] Planning BM25 index from Graphify run...');
  execSync('npm run atlas:bm25:index:plan', {
    cwd: FRONTEND,
    stdio: 'inherit',
    timeout: 60 * 1000
  });

  // Record the bounded 768d feature/Qdrant alignment after the daily refresh.
  // This is diagnostic only: it must not block Graphify completion or mutate a
  // canonical store when an optional projection is unavailable.
  if (!quiet) console.log('[graphify:daily] Checking 768d embedding alignment...');
  try {
    execSync(`node scripts/atlas/test-graphify-embedding-alignment.mjs --workspace-revision=${admittedSnapshotBinding.admission.workspaceRevision}`, {
      cwd: ROOT,
      stdio: quiet ? 'ignore' : 'inherit',
      timeout: 2 * 60 * 1000
    });
  } catch (alignmentError) {
    console.warn(`[graphify:daily] 768d alignment receipt deferred: ${alignmentError.message}`);
  }

  // Keep EG2 coverage visible without embedding or writing projections. The EG1 content and
  // signature backfill plans were removed here: EG2 vectors live in codebase_chunk_eg2_embeddings.
  for (const [label, command] of [
    ['EG2 768d coverage census', 'node scripts/atlas/readback-eg2-population-census-v1.mjs --daily']
  ]) {
    if (!quiet) console.log(`[graphify:daily] Planning ${label}...`);
    try {
      execSync(command, {
        cwd: ROOT,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 2 * 60 * 1000
      });
    } catch (planError) {
      console.warn(`[graphify:daily] ${label} deferred: ${planError.message}`);
    }
  }

  console.log('graphify:daily partial');

  // Native structural owner migration. Batch A remains a synthetic/heuristic
  // compatibility producer and is not promoted. This step is opt-in until the
  // 8095 runtime and PostgreSQL readback gates are proven on the workstation.
  //
  // GRAPHIFY_NATIVE_STRUCTURAL=1                    -> dry-run (default)
  // GRAPHIFY_NATIVE_STRUCTURAL_APPLY=1              -> requests canonical writes, which the
  //                                                    child currently blocks while revision
  //                                                    authority is unproven
  // GRAPHIFY_NATIVE_STRUCTURAL_ALLOW_CREATE_SYMBOLS=1 -> additionally request GIS symbol creation
  // GRAPHIFY_NATIVE_STRUCTURAL_REACHABILITY_OUT=<path> -> write noncanonical GPH-17 reachability proof
  if (nativeStructural) {
    const startedAt = new Date().toISOString();
    writeNativeStructuralReachability({
      status: 'ENTERED_NATIVE_STRUCTURAL_STAGE',
      startedAt,
      completedAt: null,
      invoked: false,
      completed: false,
      childExitCode: null,
      canonicalWritesProven: false,
    });

    if (!quiet) console.log('[graphify:daily] Building Parent Atlas contracts for native structural owner...');
    execSync('npm run build', {
      cwd: PARENT_ATLAS,
      stdio: quiet ? 'ignore' : 'inherit',
      timeout: 5 * 60 * 1000,
      shell: true,
    });

    const nativeArgs = [
      'npx tsx scripts/atlas/native-structural-materializer.mts',
      `--limit=${nativeStructuralLimit}`,
    ];
    const lifecycleReceiptPath = path.resolve(ROOT, 'docs/reports/graphify-daily-lifecycle-v1.json');
    const lifecycleReceipt = JSON.parse(readFileSync(lifecycleReceiptPath, 'utf8'));
    const currentGraphifyRunId = resolveCompletedGraphifyRunV1(
      lifecycleReceipt,
      admittedSnapshotBinding.admission.workspaceRevision,
    );
    nativeArgs.push(`--run-id=${currentGraphifyRunId}`);
    if (nativeStructuralInclude) nativeArgs.push(`--include=${nativeStructuralInclude}`);
    if (nativeStructuralApply) nativeArgs.push('--apply');
    if (nativeStructuralAllowCreateSymbols) nativeArgs.push('--allow-create-symbols');
    if (!quiet) nativeArgs.push('--verbose');

    if (!quiet) {
      console.log(`[graphify:daily] Native structural owner ${nativeStructuralApply ? 'APPLY' : 'DRY-RUN'} mode; symbol creation ${nativeStructuralAllowCreateSymbols ? 'ENABLED' : 'DISABLED'}.`);
    }

    writeNativeStructuralReachability({
      status: 'INVOKING_NATIVE_STRUCTURAL_CHILD',
      startedAt,
      completedAt: null,
      invoked: true,
      completed: false,
      childExitCode: null,
      canonicalWritesProven: false,
    });

    try {
      execSync(nativeArgs.join(' '), {
        cwd: FRONTEND,
        stdio: quiet ? 'ignore' : 'inherit',
        timeout: 2 * 60 * 60 * 1000,
        shell: true,
        env: { ...process.env, ATLAS_NATIVE_STRUCTURAL_LIMIT: nativeStructuralLimit },
      });
      writeNativeStructuralReachability({
        status: nativeStructuralApply ? 'APPLY_CHILD_COMPLETED_UNPROVEN' : 'LIVE_REACHABLE_DRY_RUN',
        startedAt,
        completedAt: new Date().toISOString(),
        invoked: true,
        completed: true,
        childExitCode: 0,
        canonicalWritesProven: false,
      });
    } catch (nativeError) {
      const childExitCode = Number.isInteger(nativeError?.status) ? nativeError.status : null;
      writeNativeStructuralReachability({
        status: 'NATIVE_STRUCTURAL_CHILD_FAILED',
        startedAt,
        completedAt: new Date().toISOString(),
        invoked: true,
        completed: false,
        childExitCode,
        canonicalWritesProven: false,
        error: nativeError instanceof Error ? nativeError.message : String(nativeError),
      });
      throw nativeError;
    }

    if (!quiet) console.log('[graphify:daily] Native structural owner step complete');
  }

  if (refreshFeatures) {
    if (!quiet) console.log('[graphify:daily] Refreshing feature recommendation index...');
    execSync('npm run atlas:feature-recommendations:refresh', {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true
    });
    console.log('[graphify:daily] feature recommendations complete');
  }

  // DAG-4/QAS is a non-mutating recommendation sketch. It may emit a
  // deferred receipt when no candidate feature matrix exists, but it must
  // never block canonical Graphify completion or invent candidate evidence.
  try {
    execSync('npx tsx ../scripts/atlas/prove-query-adaptive-sampling.mts --daily', {
      cwd: FRONTEND,
      stdio: quiet ? 'ignore' : 'inherit',
      shell: true,
      timeout: 60 * 1000
    });
  } catch (qasError) {
    console.warn(`[graphify:daily] QAS receipt deferred: ${qasError.message}`);
  }
  try {
    execSync('npx tsx ../scripts/atlas/evaluate-query-adaptive-sampling.mts', {
      cwd: FRONTEND,
      stdio: quiet ? 'ignore' : 'inherit',
      shell: true,
      timeout: 60 * 1000
    });
  } catch (qasEvalError) {
    console.warn(`[graphify:daily] QAS evaluation deferred: ${qasEvalError.message}`);
  }

  // Terminal lifecycle marker for .vscode/tasks.json's background problemMatcher
  // (endsPattern: "graphify:daily complete") — must be printed on every exit
  // path (success, fallback-success, and failure), not just success. Before
  // this fix the script never emitted this exact string anywhere, so the
  // isBackground:true task's endsPattern could never match — VS Code had no
  // reliable signal the task had finished, on success or failure alike. Do
  // not confuse this with the "partial" markers above/below, which signal
  // data-completeness (chain-progressed-but-not-all-substeps-verified), a
  // separate concern from process-lifecycle termination.
  console.log('graphify:daily complete');
  process.exit(0);
} catch (err) {
  console.error(`ERROR: graphify:daily failed: ${err.message}`);
  const closed = closeFailedExecution();
  if (closed.outcome === 'FLAGGED_MAY_BE_RUNNING') {
    console.error(`[graphify:daily] WARNING: a Graphify execution may still be RUNNING (execution=${closed.executionId ?? 'unknown'}, reason=${closed.reason}). An operator must check it.`);
  } else if (closed.outcome !== 'NOT_OPENED') {
    console.error(`[graphify:daily] Execution ${closed.executionId}: ${closed.outcome} (${closed.reason}).`);
  }
  // The terminal authorization is deliberately limited to establishing a
  // snapshot-bound execution receipt. Never fall back from its read-only
  // chain into the legacy startup path, which may contain apply-capable work.
  const blockedByAdmission = String(err.message).includes(PROMOTION_ADMISSION_SCRIPT);
  console.error(blockedByAdmission
    ? '[graphify:daily] Projection admission is NOT_SAFE_TO_PROJECT; no legacy fallback is permitted. Exit 1 is expected until admission is proven.'
    : `[graphify:daily] Failed before completion: ${String(err.message).split('\n')[0]}`);
  console.log(blockedByAdmission ? 'graphify:daily status: BLOCKED_BY_PROJECTION_ADMISSION' : 'graphify:daily status: FAILED');
  console.error('[graphify:daily] Fallback disabled; exiting with failure.');
  console.log('graphify:daily complete');
  process.exit(1);
}
