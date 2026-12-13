#!/usr/bin/env node

/**
 * CURRENT-WORKSPACE-FRAME-ADMISSION-01 (read-only).
 *
 * Combines the recovered `resolveCurrentWorkspaceFrameV1()` selector (originally built on
 * agent/current-revision-selector-convergence-20260913, never merged) with the existing,
 * already-live `audit-current-source-cohort-lineage-v1.mjs` cohort lineage output, into the
 * `CurrentWorkspaceFrameReceiptV1` shape recorded in
 * openspec/changes/parent-atlas-retrieval-lineage-dag-convergence/tasks.md (Gate 1).
 *
 * Writes only its JSON report artifact; it does not write canonical stores. Does not rerun the cohort lineage audit itself (that script talks to
 * Postgres); this script reads the persisted source-cohort lineage receipt and workspace-frame
 * selector inputs, then classifies. The optional --cohort-lineage=<path> supports a scratch
 * receipt under .tmp/review without replacing the tracked report.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCurrentWorkspaceFrameV1 } from './lib/current-workspace-frame-selector-v1.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const reportPath = (name) => path.resolve(root, 'docs/reports', name);
const outputArg = process.argv.slice(2).find((arg) => arg.startsWith('--output='));
const outputPath = path.resolve(root, outputArg ? outputArg.slice('--output='.length) : 'docs/reports/current-workspace-frame-admission-v1.json');
const outputRelative = path.relative(root, outputPath);
if (!outputRelative || outputRelative === '..' || outputRelative.startsWith(`..${path.sep}`) || path.isAbsolute(outputRelative)) {
  throw new Error('REPORT_PATH_OUTSIDE_REPOSITORY');
}
const readJson = (filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
};

const frame = resolveCurrentWorkspaceFrameV1({ root });
const cohortArg = process.argv.slice(2).find((arg) => arg.startsWith('--cohort-lineage='))?.slice('--cohort-lineage='.length);
const cohortLineagePath = path.resolve(root, cohortArg ?? 'docs/reports/current-source-cohort-lineage-v1.json');
if (cohortArg) {
  const reviewRoot = path.resolve(root, '.tmp', 'review');
  const relative = path.relative(reviewRoot, cohortLineagePath);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !cohortLineagePath.toLowerCase().endsWith('.json')) {
    throw new Error('COHORT_LINEAGE_MUST_BE_JSON_UNDER_TMP_REVIEW');
  }
}
const cohortLineage = readJson(cohortLineagePath);
const sourceOwner = readJson(reportPath('current-source-owner-reconciliation-v1.json'));

function classify(frame, cohortLineage) {
  if (frame.status !== 'CURRENT_WORKSPACE_FRAME_SELECTED') {
    return 'EXECUTION_AUTHORITY_UNAVAILABLE';
  }
  if (!cohortLineage || !cohortLineage.counts) {
    return 'EXECUTION_AUTHORITY_UNAVAILABLE';
  }
  const c = cohortLineage.counts;
  if (c.currentWorkspaceRevision !== frame.selectedWorkspaceRevision) {
    // The persisted cohort-lineage receipt was generated against a different admitted
    // workspace revision than the selector resolves right now — stale receipt, not a
    // finding about the cohort itself. Caller should rerun the cohort lineage audit.
    return 'EXECUTION_AUTHORITY_UNAVAILABLE';
  }
  if (c.mismatched > 0 || c.missing > 0) {
    return 'SOURCE_CONFLICT';
  }
  if (c.sourceRevisionQualified === c.cohortRows && c.currentWorkspaceMatched === 0) {
    return 'STALE_WORKSPACE_PROJECTION';
  }
  if (c.currentWorkspaceMatched === c.cohortRows) {
    return 'CURRENT_WORKSPACE_FRAME_PROVEN';
  }
  return 'NON_CANONICAL_EXECUTION';
}

const status = classify(frame, cohortLineage);
const counts = cohortLineage?.counts ?? null;
const sourceAuthorityReady = sourceOwner?.admission?.safeToPromote === true
  && sourceOwner?.workspace?.admittedSnapshotDelta?.requiresSnapshotRefresh !== true;
const nextGate = counts?.currentWorkspaceRevision == null
  ? 'WORKSPACE_CURRENTNESS_READBACK_REQUIRED'
  : !sourceAuthorityReady
  ? 'CURRENT_SOURCE_AUTHORITY_RECONCILIATION_REQUIRED'
  : status === 'CURRENT_WORKSPACE_FRAME_PROVEN'
    ? 'CURRENT_WORKSPACE_FRAME_PROVEN'
    : 'CURRENT_WORKSPACE_FRAME_ADMISSION_REQUIRED';

const receipt = {
  schema: 'atlas.current-workspace-frame-receipt.v1',
  generatedAt: new Date().toISOString(),
  mode: 'READ_ONLY_GATE_1_ADMISSION',
  admittedExecutionId: null, // current-graphify-snapshot-authority-v1.json reports
                              // AMBIGUOUS_QUALIFYING_EXECUTIONS with ownerSelection: null —
                              // no single admitted executionId exists yet, tracked separately.
  admittedWorkspaceRevision: frame.selectedWorkspaceRevision,
  admittedSource: frame.selectedSource,
  admittedAuthority: frame.selectedAuthority,
  selectorAuthorityConflict: frame.authorityConflict,
  selectorBlockers: frame.blockers,
  cohortLineageReportGeneratedAt: cohortLineage?.generatedAt ?? null,
  cohortLineageWorkspaceRevisionMatchesSelector: counts?.currentWorkspaceRevision == null
    ? null
    : counts.currentWorkspaceRevision === frame.selectedWorkspaceRevision,
  cohortRows: counts?.cohortRows ?? null,
  distinctCohortWorkspaceRevisions: counts?.liveBindingWorkspaceRevisions ?? null,
  exactSourceRevisionMatches: counts?.sourceRevisionQualified ?? null,
  currentWorkspaceMatches: counts?.currentWorkspaceRevision == null ? null : (counts?.currentWorkspaceMatched ?? null),
  workspaceMismatches: counts?.currentWorkspaceRevision == null ? null : (counts?.workspaceMismatchAfterSourceQualification ?? null),
  staleProjectionCandidates: counts?.currentWorkspaceRevision == null
    ? null
    : status === 'STALE_WORKSPACE_PROJECTION' ? (counts?.workspaceMismatchAfterSourceQualification ?? null) : 0,
  conflictingSourceRows: (counts?.mismatched ?? 0) + (counts?.missing ?? 0),
  sourceAuthority: {
    status: sourceOwner?.admission?.status ?? 'NOT_PROVEN',
    safeToPromote: sourceOwner?.admission?.safeToPromote === true,
    requiresSnapshotRefresh: sourceOwner?.workspace?.admittedSnapshotDelta?.requiresSnapshotRefresh === true,
    deltaChecksum: sourceOwner?.workspace?.admittedSnapshotDelta?.deltaChecksum ?? null,
  },
  nextGate,
  canonicalAuthority: false,
  promotionEligible: false,
  writesPerformed: false,
  status,
};

console.log(JSON.stringify(receipt, null, 2));

const outPath = outputPath;
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tempPath = `${outPath}.${process.pid}.${Date.now()}.tmp`;
try {
  fs.writeFileSync(tempPath, JSON.stringify(receipt, null, 2) + '\n');
  fs.renameSync(tempPath, outPath);
} finally {
  try { fs.unlinkSync(tempPath); } catch {}
}
console.error(`\nReceipt written (read-only report artifact, no datastore writes): ${outPath}`);
