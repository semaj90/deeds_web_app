#!/usr/bin/env node

/** Bounded, explicit snapshot admission for the tournament control plane. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCanonicalGraphifySnapshotBindingV1 } from './lib/canonical-graphify-snapshot-binding-v1.mjs';
import { buildWorkspaceAdmissionModeFieldsV1 } from './lib/current-workspace-frame-selector-v1.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argValue = (name: string) => process.argv.slice(2).find((value) => value.startsWith(`${name}=`))?.slice(name.length + 1);
const PREFLIGHT = resolve(ROOT, argValue('--preflight') ?? 'docs/reports/workspace-revision-tournament-source-authority-v1.json');
const REPORT = resolve(ROOT, argValue('--report') ?? 'docs/reports/workspace-revision-tournament-admission-v1.json');
const REQUIRED = 'AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1';
// Approval scope is explicit: source authority only (default) or the canonical binding write scope.
const APPROVAL_SCOPES = ['TOURNAMENT_SOURCE_AUTHORITY_ONLY', 'CANONICAL_SOURCE_BINDING_WRITE'];
const approvalScope = argValue('--approval-scope') ?? 'TOURNAMENT_SOURCE_AUTHORITY_ONLY';
if (!APPROVAL_SCOPES.includes(approvalScope)) throw new Error(`APPROVAL_SCOPE_NOT_ALLOWED:${approvalScope}`);
const confirm = process.argv.slice(2).find((value) => value.startsWith('--confirm='))?.slice('--confirm='.length)
  ?? (process.argv.includes('--confirm') ? process.argv[process.argv.indexOf('--confirm') + 1] : null);
if (confirm !== REQUIRED) throw new Error(`EXPLICIT_CONFIRMATION_REQUIRED:${REQUIRED}`);
const preflight = JSON.parse(await readFile(PREFLIGHT, 'utf8'));
const workspaceRevision = process.argv.slice(2).find((value) => value.startsWith('--workspace-revision='))?.slice('--workspace-revision='.length) ?? null;
const manifestPath = typeof preflight.manifestPath === 'string' ? resolve(ROOT, preflight.manifestPath) : null;
let snapshot = null;
let snapshotBindingError = null;
if (!manifestPath) {
  snapshotBindingError = 'PREFLIGHT_MANIFEST_PATH_MISSING';
} else {
  try {
    snapshot = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    snapshotBindingError = 'PREFLIGHT_MANIFEST_UNREADABLE';
  }
}
const snapshotBindingValid = snapshotBindingError === null
  && snapshot?.snapshotRevision === preflight.snapshotRevision
  && Array.isArray(snapshot?.sources)
  && snapshot.sources.length === preflight.snapshotSourceCount
  && snapshot?.sourceMembershipChecksum === preflight.snapshotMembershipChecksum;
let snapshotAuthorityBinding = { valid: false, reason: 'SNAPSHOT_MANIFEST_UNREADABLE', workspaceId: null };
if (snapshotBindingError === null) {
  const dailyConfig = JSON.parse(await readFile(resolve(ROOT, 'scripts/atlas/daily-graphify-config.json'), 'utf8'));
  snapshotAuthorityBinding = validateCanonicalGraphifySnapshotBindingV1({
    snapshot,
    expectedWorkspaceId: dailyConfig.workspace_uuid,
    manifestPath,
    root: ROOT,
  });
}
const sourceInventoryBindingValid = typeof preflight.sourceInventoryRevision === 'string'
  && typeof preflight.sourceInventoryChecksum === 'string'
  && /^sha256:[0-9a-f]{64}$/i.test(preflight.sourceInventoryChecksum)
  && typeof preflight.sourceSelectionChecksum === 'string'
  && /^sha256:[0-9a-f]{64}$/i.test(preflight.sourceSelectionChecksum)
  && Number.isInteger(preflight.sourceCount)
  && preflight.sourceCount > 0;
// WSR-09a / WSR-13: the admitted manifest must be the exact bytes the preflight validated.
const manifestBytes = manifestPath ? await readFile(manifestPath).catch(() => null) : null;
const manifestSha256 = manifestBytes ? `sha256:${createHash('sha256').update(manifestBytes).digest('hex')}` : null;
const validationReceiptSha256 = `sha256:${createHash('sha256').update(await readFile(PREFLIGHT)).digest('hex')}`;
const manifestBindingValid = manifestSha256 !== null && typeof preflight.manifestSha256 === 'string' && preflight.manifestSha256 === manifestSha256;
// Operator-supplied expectations: the approval must name the exact manifest and validation receipt it authorizes.
const expectedManifestSha256 = argValue('--expected-manifest-sha256') ?? argValue('--expect-manifest-sha256') ?? null;
const expectedValidationSha256 = argValue('--expected-validation-sha256');
const suppliedValidationReceiptSha256 = argValue('--validation-receipt-sha256');
const operatorBindingValid = manifestSha256 !== null && expectedManifestSha256 === manifestSha256
  && expectedValidationSha256 === validationReceiptSha256
  && (suppliedValidationReceiptSha256 == null || suppliedValidationReceiptSha256 === validationReceiptSha256);
const admissionMode = argValue('--admission-mode') ?? null;
const supersededByWorkspaceRevision = argValue('--superseded-by') ?? null;
const admissionModeContract = buildWorkspaceAdmissionModeFieldsV1({
  admissionMode,
  supersededByWorkspaceRevision,
  manifestSha256,
  validationReceiptSha256,
});
const ready = preflight.status === 'CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION'
  && preflight.authority === false
  && preflight.workspaceRevision === null
  && typeof preflight.workspaceRevisionCandidate === 'string'
  && typeof workspaceRevision === 'string'
  && /^sha256:[0-9a-f]{64}$/i.test(workspaceRevision)
  && workspaceRevision === preflight.workspaceRevisionCandidate
  && snapshotBindingValid
  && snapshotAuthorityBinding.valid
  && sourceInventoryBindingValid
  && preflight.approvalRequired === true
  && manifestBindingValid
  && operatorBindingValid
  && admissionModeContract.valid;

async function atomicWriteJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporary, path);
}

if (!ready) {
  const blocker = snapshotBindingError
    ?? (!snapshotAuthorityBinding.valid ? snapshotAuthorityBinding.reason : null)
    ?? admissionModeContract.blocker
    ?? (!manifestBindingValid ? 'MANIFEST_SHA256_NOT_BOUND_OR_MISMATCH' : null)
    ?? (!operatorBindingValid ? 'OPERATOR_BINDING_NOT_PROVIDED_OR_MISMATCH' : null)
    ?? (!sourceInventoryBindingValid
      ? 'SOURCE_INVENTORY_PROVENANCE_MISSING_OR_INVALID'
      : (workspaceRevision !== preflight.workspaceRevisionCandidate
        ? 'WORKSPACE_REVISION_DOES_NOT_MATCH_PREFLIGHT_CANDIDATE'
        : (!snapshotBindingValid ? 'PREFLIGHT_SNAPSHOT_BINDING_MISMATCH' : 'SNAPSHOT_REVISION_IS_NOT_WORKSPACE_REVISION')));
  const correction = {
    schema: 'atlas.workspace-revision-tournament-admission.v1', generatedAt: new Date().toISOString(),
    mode: 'EXPLICIT_BOUNDED_ADMISSION_RECEIPT', status: 'WORKSPACE_REVISION_TOURNAMENT_ADMISSION_BLOCKED',
    proofLevel: 'BLOCKED', authority: false, workspaceRevision: null,
    snapshotRevision: preflight.snapshotRevision ?? null,
    workspaceId: snapshotAuthorityBinding.workspaceId,
    workspaceRevisionCandidate: null, approvalRequired: true, autoApply: false, training: false,
    writesPerformed: false, datastoreWritesPerformed: false, preflightPath: PREFLIGHT,
    blocker,
    suppliedWorkspaceRevision: workspaceRevision,
    preflightWorkspaceRevisionCandidate: preflight.workspaceRevisionCandidate ?? null,
    sourceInventoryRevision: preflight.sourceInventoryRevision ?? null,
    sourceInventoryChecksum: preflight.sourceInventoryChecksum ?? null,
    sourceSelectionChecksum: preflight.sourceSelectionChecksum ?? null,
    manifestPath,
    ...(admissionModeContract.fields ?? {}),
    nextGate: 'WORKSPACE-REVISION-ORIGIN-RECONCILIATION-01',
  };
  await atomicWriteJson(REPORT, correction);
  console.log(JSON.stringify({ schema: correction.schema, status: correction.status, proofLevel: correction.proofLevel, authority: false, workspaceRevision: null, firstBlockingInvariant: correction.blocker, reportPath: REPORT }, null, 2));
  process.exitCode = 3;
} else {
  const report = {
    schema: 'atlas.workspace-revision-tournament-admission.v1',
    generatedAt: new Date().toISOString(),
    mode: 'EXPLICIT_BOUNDED_ADMISSION_RECEIPT',
    status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED',
    proofLevel: 'BOUNDED_LIVE_PROVEN',
    authority: true,
    workspaceRevision,
    snapshotRevision: preflight.snapshotRevision,
    workspaceId: snapshotAuthorityBinding.workspaceId,
    snapshotSourceCount: preflight.snapshotSourceCount,
    sourceCount: preflight.sourceCount,
    sourceSelectionChecksum: preflight.sourceSelectionChecksum,
    sourceInventoryRevision: preflight.sourceInventoryRevision,
    sourceInventoryChecksum: preflight.sourceInventoryChecksum,
    sourceInventoryWriterRevisionChecksum: preflight.sourceInventoryWriterRevisionChecksum ?? null,
    snapshotMembershipChecksum: preflight.snapshotMembershipChecksum,
    manifestPath,
    manifestSha256,
    validationReceiptSha256,
    ...admissionModeContract.fields,
    approval: { confirmation: REQUIRED, scope: approvalScope },
    graphifyExecutionAuthorized: false,
    projectionWritesAuthorized: false,
    autoApply: false,
    training: false,
    writesPerformed: false,
    datastoreWritesPerformed: false,
    preflightPath: PREFLIGHT,
    nextGate: 'GRAPHIFY-BOUNDED-TOURNAMENT-CANARY-01',
  };
  await atomicWriteJson(REPORT, report);
  const readback = JSON.parse(await readFile(REPORT, 'utf8'));
  if (readback.workspaceRevision !== workspaceRevision
    || readback.sourceInventoryChecksum !== preflight.sourceInventoryChecksum
    || readback.sourceSelectionChecksum !== preflight.sourceSelectionChecksum) {
    throw new Error('WORKSPACE_REVISION_ADMISSION_ATOMIC_READBACK_MISMATCH');
  }
  console.log(JSON.stringify({ schema: report.schema, status: report.status, proofLevel: report.proofLevel, authority: true, workspaceRevision: report.workspaceRevision, sourceInventoryChecksum: report.sourceInventoryChecksum, sourceSelectionChecksum: report.sourceSelectionChecksum, graphifyExecutionAuthorized: false, projectionWritesAuthorized: false, reportPath: REPORT }, null, 2));
}
