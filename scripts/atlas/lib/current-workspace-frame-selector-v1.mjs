import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const CURRENT_WORKSPACE_FRAME_SELECTOR_REVISION = 'atlas.current-workspace-frame-selector.v1';

const clean = (value) => String(value ?? '').trim();
const readJson = (filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
};
const argValue = (argv, name) => {
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const workspaceRevisionFrom = (value) => {
  if (!value || typeof value !== 'object') return null;
  const direct = clean(value.workspaceRevision);
  if (direct) return direct;
  const candidate = clean(value.workspaceRevisionCandidate);
  if (candidate) return candidate;
  const sourceSnapshot = clean(value.sourceSnapshot?.workspaceRevision);
  if (sourceSnapshot) return sourceSnapshot;
  return null;
};
const snapshotRevisionFrom = (value) => {
  if (!value || typeof value !== 'object') return null;
  return clean(value.snapshotRevision)
    || clean(value.sourceSnapshot?.snapshotRevision)
    || null;
};

function admissionCandidate(value, explicitSnapshotRevision) {
  if (!value || value.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || value.authority !== true) return null;
  const workspaceRevision = clean(value.workspaceRevision);
  if (!workspaceRevision) return null;
  const snapshotRevision = snapshotRevisionFrom(value);
  if (explicitSnapshotRevision && snapshotRevision !== explicitSnapshotRevision) return null;
  return {
    workspaceRevision, snapshotRevision, source: 'WORKSPACE_REVISION_TOURNAMENT_ADMISSION_RECEIPT', authority: true,
    admissionMode: clean(value.admissionMode) || null,
  };
}

function snapshotAuthorityCandidate(value, explicitSnapshotRevision) {
  if (!value
    || value.status !== 'CURRENT_SNAPSHOT_PROVEN'
    || value.canonicalAuthority !== true
    || value.graphSnapshot?.status !== 'GRAPH_CANONICAL_AUTHORITY_PROVEN') return null;
  const workspaceRevision = clean(value.sourceSnapshot?.workspaceRevision);
  if (!workspaceRevision) return null;
  const snapshotRevision = snapshotRevisionFrom(value);
  if (explicitSnapshotRevision && snapshotRevision !== explicitSnapshotRevision) return null;
  return { workspaceRevision, snapshotRevision, source: 'CURRENT_GRAPHIFY_SNAPSHOT_AUTHORITY_RECEIPT', authority: true };
}

function derivedCandidate(derivation, selectionPlan, explicitSnapshotRevision) {
  if (!derivation || !selectionPlan) return null;
  if (derivation.status !== 'WORKSPACE_REVISION_CANDIDATE_READY_FOR_ADMISSION') return null;
  if (selectionPlan.status !== 'SOURCE_SELECTION_PLAN_READY_NOT_ADMITTED') return null;
  if (!clean(derivation.workspaceRevisionCandidate) || derivation.workspaceRevisionCandidate !== selectionPlan.workspaceRevisionCandidate) return null;
  if (!clean(derivation.snapshotRevision) || derivation.snapshotRevision !== selectionPlan.snapshotRevision) return null;
  if (explicitSnapshotRevision && derivation.snapshotRevision !== explicitSnapshotRevision) return null;
  return {
    workspaceRevision: clean(derivation.workspaceRevisionCandidate),
    snapshotRevision: clean(derivation.snapshotRevision),
    source: explicitSnapshotRevision ? 'DERIVED_CANDIDATE_BOUND_TO_EXPLICIT_MANIFEST' : 'CURRENT_SEALED_SNAPSHOT_DERIVATION_FALLBACK',
    authority: false,
  };
}

function resolveSelectedWorkspaceFrameV1({
  root,
  argv = process.argv.slice(2),
  env = process.env,
  requireExplicitManifest = false,
} = {}) {
  if (!root) throw new Error('CURRENT_WORKSPACE_FRAME_ROOT_REQUIRED');

  const manifestArg = argValue(argv, '--manifest') ?? env.ATLAS_WORKSPACE_SNAPSHOT_MANIFEST ?? null;
  const manifestPath = manifestArg ? path.resolve(root, manifestArg) : null;
  const manifest = manifestPath ? readJson(manifestPath) : null;
  const explicitSnapshotRevision = snapshotRevisionFrom(manifest);
  const explicitManifestWorkspaceRevision = manifest && manifest.authority === true ? workspaceRevisionFrom(manifest) : null;

  const cliWorkspaceRevision = clean(argValue(argv, '--workspace-revision')) || null;
  const envWorkspaceRevision = clean(env.ATLAS_EXPECTED_GRAPHIFY_WORKSPACE_REVISION)
    || clean(env.ATLAS_GRAPHIFY_EXPECTED_WORKSPACE_REVISION)
    || null;

  const reportPath = (name) => path.resolve(root, 'docs/reports', name);
  const admission = readJson(reportPath('workspace-revision-tournament-admission-v1.json'));
  const snapshotAuthority = readJson(reportPath('current-graphify-snapshot-authority-v1.json'));
  const derivation = readJson(reportPath('workspace-revision-from-sealed-multi-repo-snapshot-v1.json'));
  const selectionPlan = readJson(reportPath('graphify-source-selection-plan-v1.json'));

  const authoritativeCandidates = [
    admissionCandidate(admission, explicitSnapshotRevision),
    snapshotAuthorityCandidate(snapshotAuthority, explicitSnapshotRevision),
  ].filter(Boolean);
  const authoritativeRevisionSet = [...new Set(authoritativeCandidates.map((candidate) => candidate.workspaceRevision))];
  const authorityConflict = authoritativeRevisionSet.length > 1;

  let selected = null;
  if (cliWorkspaceRevision) {
    selected = { workspaceRevision: cliWorkspaceRevision, snapshotRevision: explicitSnapshotRevision, source: 'CLI_WORKSPACE_REVISION', authority: false, explicitOverride: true };
  } else if (explicitManifestWorkspaceRevision) {
    selected = { workspaceRevision: explicitManifestWorkspaceRevision, snapshotRevision: explicitSnapshotRevision, source: 'EXPLICIT_AUTHORITY_MANIFEST', authority: true, explicitOverride: true };
  } else if (envWorkspaceRevision) {
    selected = { workspaceRevision: envWorkspaceRevision, snapshotRevision: explicitSnapshotRevision, source: 'ENV_WORKSPACE_REVISION', authority: false, explicitOverride: true };
  } else if (!authorityConflict && authoritativeCandidates.length > 0) {
    selected = authoritativeCandidates[0];
  } else if (!authorityConflict) {
    selected = derivedCandidate(derivation, selectionPlan, explicitSnapshotRevision);
  }

  const blockers = [];
  if (requireExplicitManifest && !manifestPath) blockers.push('EXPLICIT_SNAPSHOT_MANIFEST_REQUIRED');
  if (manifestPath && !manifest) blockers.push('EXPLICIT_SNAPSHOT_MANIFEST_UNREADABLE');
  if (manifestPath && !explicitSnapshotRevision) blockers.push('EXPLICIT_SNAPSHOT_REVISION_MISSING');
  if (authorityConflict && !selected?.explicitOverride) blockers.push('CURRENT_REVISION_SELECTOR_CONFLICT');
  if (!selected?.workspaceRevision) blockers.push('CURRENT_WORKSPACE_REVISION_UNRESOLVED');

  return {
    schema: CURRENT_WORKSPACE_FRAME_SELECTOR_REVISION,
    status: blockers.length ? 'CURRENT_WORKSPACE_FRAME_BLOCKED' : 'CURRENT_WORKSPACE_FRAME_SELECTED',
    selectedWorkspaceRevision: selected?.workspaceRevision ?? null,
    selectedSnapshotRevision: selected?.snapshotRevision ?? explicitSnapshotRevision ?? null,
    selectedSource: selected?.source ?? null,
    selectedAuthority: selected?.authority === true,
    selectedAdmissionMode: selected?.admissionMode ?? null,
    explicitOverride: selected?.explicitOverride === true,
    manifestPath,
    explicitSnapshotRevision,
    authoritativeCandidates,
    authoritativeRevisionSet,
    authorityConflict,
    derivedFallback: derivedCandidate(derivation, selectionPlan, explicitSnapshotRevision),
    blockers,
  };
}

/** Current-workspace consumers must refuse an explicitly prior immutable snapshot. */
export function resolveCurrentWorkspaceFrameV1(options = {}) {
  const frame = resolveSelectedWorkspaceFrameV1(options);
  if (frame.selectedAdmissionMode !== 'PRIOR_IMMUTABLE_SNAPSHOT') return frame;
  return {
    ...frame,
    status: 'CURRENT_WORKSPACE_FRAME_BLOCKED',
    blockers: [...frame.blockers, 'PRIOR_IMMUTABLE_SNAPSHOT_NOT_CURRENT_WORKSPACE'],
  };
}

/**
 * Resolve an explicitly admitted prior snapshot for read-only historical work.
 * The caller supplies independently read receipt bytes and their computed hashes;
 * this helper never grants current-workspace, promotion, or write authority.
 */
export function resolveHistoricalWorkspaceFrameV1({
  root,
  argv = process.argv.slice(2),
  env = process.env,
  validationReceiptBytes = null,
  manifestBytes = null,
} = {}) {
  if (!root) throw new Error('CURRENT_WORKSPACE_FRAME_ROOT_REQUIRED');
  const frame = resolveSelectedWorkspaceFrameV1({ root, argv, env });
  const admission = readJson(path.resolve(root, 'docs/reports/workspace-revision-tournament-admission-v1.json'));
  const bytesOf = (value) => (Buffer.isBuffer(value) ? value : typeof value === 'string' ? Buffer.from(value, 'utf8') : null);
  const receiptBytes = bytesOf(validationReceiptBytes);
  const exactManifestBytes = bytesOf(manifestBytes);
  const validationReceiptSha256 = receiptBytes
    ? `sha256:${createHash('sha256').update(receiptBytes).digest('hex')}` : null;
  const manifestSha256 = exactManifestBytes
    ? `sha256:${createHash('sha256').update(exactManifestBytes).digest('hex')}` : null;
  let validationReceipt = null;
  let manifest = null;
  try { if (receiptBytes) validationReceipt = JSON.parse(receiptBytes.toString('utf8')); } catch {}
  try { if (exactManifestBytes) manifest = JSON.parse(exactManifestBytes.toString('utf8')); } catch {}
  const state = classifyWorkspaceFrameStateV1({
    frame,
    validationReceipt,
    validationReceiptSha256,
    admission,
  });
  const blockers = [];
  if (frame.status !== 'CURRENT_WORKSPACE_FRAME_SELECTED') blockers.push(...frame.blockers);
  if (frame.selectedAdmissionMode !== 'PRIOR_IMMUTABLE_SNAPSHOT'
      || admission?.admissionMode !== 'PRIOR_IMMUTABLE_SNAPSHOT'
      || admission?.currentAtAdmission !== false) {
    blockers.push('PRIOR_IMMUTABLE_ADMISSION_REQUIRED');
  }
  if (admission?.authority !== true
      || admission?.workspaceRevision !== frame.selectedWorkspaceRevision
      || admission?.snapshotRevision !== frame.selectedSnapshotRevision) {
    blockers.push('HISTORICAL_ADMISSION_IDENTITY_MISMATCH');
  }
  if (!/^sha256:[0-9a-f]{64}$/i.test(String(manifestSha256 ?? ''))
      || manifestSha256 !== admission?.manifestSha256) {
    blockers.push('HISTORICAL_MANIFEST_DIGEST_MISMATCH');
  }
  if (manifest?.snapshotRevision !== frame.selectedSnapshotRevision) blockers.push('HISTORICAL_MANIFEST_IDENTITY_MISMATCH');
  if (!/^sha256:[0-9a-f]{64}$/i.test(String(validationReceiptSha256 ?? ''))
      || validationReceiptSha256 !== admission?.validationReceiptSha256) {
    blockers.push('HISTORICAL_READBACK_DIGEST_MISMATCH');
  }
  const purpose = requireWorkspaceFrameForPurposeV1(state, 'HISTORICAL_EXACT_SNAPSHOT');
  blockers.push(...purpose.blockers);
  return {
    schema: 'atlas.historical-workspace-frame.v1',
    status: blockers.length === 0 ? 'HISTORICAL_EXACT_SNAPSHOT_SELECTED' : 'HISTORICAL_EXACT_SNAPSHOT_BLOCKED',
    frame,
    state,
    blockers: [...new Set(blockers)],
    purpose: 'HISTORICAL_EXACT_SNAPSHOT',
    canonicalAuthority: false,
    promotionEligible: false,
    writesPerformed: false,
  };
}

/**
 * CURRENT-WORKSPACE-FRAME-AUTHORITY-SEMANTICS-01.
 *
 * `resolveCurrentWorkspaceFrameV1()` above can SELECT a frame from a CLI override, an env
 * override, or a non-authoritative derived/fallback candidate (`selectedAuthority: false` in
 * all three cases) -- that is correct and useful for driving a diagnostic audit, but a selected
 * frame is not automatically a canonically admitted one. Frame selection and frame authority are
 * two different questions; conflating them was flagged as a real risk before any canonical gate
 * consumed this selector. This function makes that distinction explicit and machine-checkable
 * without changing `resolveCurrentWorkspaceFrameV1()`'s own contract or its existing tests.
 *
 * `frameAuthoritative` is true only when: the frame was actually selected (not blocked), the
 * winning candidate itself carries `authority: true` (i.e. it came from
 * `WORKSPACE_REVISION_TOURNAMENT_ADMISSION_RECEIPT` or `CURRENT_GRAPHIFY_SNAPSHOT_AUTHORITY_RECEIPT`,
 * never CLI/env/derived), there is no unresolved authority conflict, and there are zero blockers.
 * `canonicalAuthority` / `promotionEligible` are true only when `frameAuthoritative` is true AND the
 * caller supplies `currentAtEvaluation: true` from a live readback. Without that evaluation they stay
 * false, so a historical admission is never reported as current-workspace canonical authority.
 */
export function computeWorkspaceFrameAuthorityV1(frame, { currentAtEvaluation = null } = {}) {
  // WSR-08b: a deliberately admitted PRIOR_IMMUTABLE_SNAPSHOT is not current-workspace authority.
  const frameAuthoritative = frame.status === 'CURRENT_WORKSPACE_FRAME_SELECTED'
    && frame.selectedAuthority === true
    && frame.selectedAdmissionMode !== 'PRIOR_IMMUTABLE_SNAPSHOT'
    && frame.authorityConflict === false
    && Array.isArray(frame.blockers)
    && frame.blockers.length === 0;
  // Currentness is a separate predicate supplied by the caller after a live readback. Canonical and
  // promotion flags require it; absent or false evaluation keeps them false (fail closed).
  const currentWorkspace = currentAtEvaluation === true;
  return {
    schema: 'atlas.current-workspace-frame-authority.v1',
    frameAuthoritative,
    currentAtEvaluation,
    canonicalAuthority: frameAuthoritative && currentWorkspace,
    promotionEligible: frameAuthoritative && currentWorkspace,
  };
}

/**
 * WSR-08a/08c: VALID / CURRENT / ADMITTED split. Pure and additive: it does not change
 * `resolveCurrentWorkspaceFrameV1()`, `computeWorkspaceFrameAuthorityV1()` or the admission receipt
 * shape. A frame can be admitted without being current, and a snapshot can be valid without being
 * admitted; consumers must state which question they are asking via `requireWorkspaceFrameForPurposeV1`.
 *
 * Inputs are evidence the CALLER already holds (no live reads here):
 *  - `frame`: the object returned by `resolveCurrentWorkspaceFrameV1()`
 *  - `validationReceipt`: a seal-time readback receipt (e.g. `workspace-snapshot-reseal-v1.json`)
 *  - `validationReceiptSha256`: caller-computed digest of that receipt
 *  - `currentWorkspaceRevision`: the revision of the live workspace right now, or null when the
 *    caller cannot evaluate it (then currentness is UNKNOWN, never assumed true)
 *  - `admission`: the admission receipt, for the optional additive fields (admissionMode,
 *    supersededByWorkspaceRevision, manifestSha256); legacy receipts lack them (null).
 */
export const WORKSPACE_FRAME_STATE_REVISION = 'atlas.workspace-frame-state.v1';
export const WORKSPACE_FRAME_PURPOSES = Object.freeze(['CURRENT_WORKSPACE', 'HISTORICAL_EXACT_SNAPSHOT', 'READ_ONLY_COMPARISON']);

/** Build additive admission fields; unknown/legacy mode stays explicit null and prior mode is bounded. */
export function buildWorkspaceAdmissionModeFieldsV1({
  admissionMode = null,
  supersededByWorkspaceRevision = null,
  manifestSha256 = null,
  validationReceiptSha256 = null,
} = {}) {
  const validDigest = (value) => /^sha256:[0-9a-f]{64}$/i.test(String(value ?? ''));
  if (admissionMode !== null && !['CURRENT_WORKSPACE', 'PRIOR_IMMUTABLE_SNAPSHOT'].includes(admissionMode)) {
    return { valid: false, blocker: 'ADMISSION_MODE_UNKNOWN', fields: null };
  }
  if (admissionMode === 'PRIOR_IMMUTABLE_SNAPSHOT'
      && (!validDigest(supersededByWorkspaceRevision)
        || !validDigest(manifestSha256)
        || !validDigest(validationReceiptSha256))) {
    return { valid: false, blocker: 'PRIOR_IMMUTABLE_ADMISSION_REQUIRES_SUPERSEDING_REVISION_AND_BOUND_DIGESTS', fields: null };
  }
  if (admissionMode === 'CURRENT_WORKSPACE' && supersededByWorkspaceRevision !== null) {
    return { valid: false, blocker: 'CURRENT_WORKSPACE_ADMISSION_CANNOT_NAME_SUPERSEDING_REVISION', fields: null };
  }
  return {
    valid: true,
    blocker: null,
    fields: {
      admissionMode,
      currentAtAdmission: admissionMode === 'CURRENT_WORKSPACE' ? true : admissionMode === 'PRIOR_IMMUTABLE_SNAPSHOT' ? false : null,
      supersededByWorkspaceRevision: admissionMode === 'PRIOR_IMMUTABLE_SNAPSHOT' ? supersededByWorkspaceRevision : null,
      manifestSha256,
      validationReceiptSha256,
    },
  };
}

export function classifyWorkspaceFrameStateV1({
  frame,
  validationReceipt = null,
  validationReceiptSha256 = null,
  currentWorkspaceRevision = null,
  admission = null,
} = {}) {
  if (!frame || typeof frame !== 'object') throw new Error('WORKSPACE_FRAME_STATE_FRAME_REQUIRED');
  const workspaceRevision = clean(frame.selectedWorkspaceRevision) || null;
  const snapshotRevision = clean(frame.selectedSnapshotRevision) || null;
  const admitted = frame.status === 'CURRENT_WORKSPACE_FRAME_SELECTED'
    && frame.selectedSource === 'WORKSPACE_REVISION_TOURNAMENT_ADMISSION_RECEIPT'
    && frame.selectedAuthority === true
    && frame.authorityConflict === false
    && Array.isArray(frame.blockers) && frame.blockers.length === 0;
  const snapshotValid = validationReceipt && snapshotRevision
    ? validationReceipt.snapshotRevision === snapshotRevision
      && validationReceipt.status === 'RESEAL_READBACK_PROVEN'
      && validationReceipt.totalViolations === 0
      && validationReceipt.sourceCount === validationReceipt.exactMatches
    : null;
  const liveRevision = clean(currentWorkspaceRevision) || null;
  const currentAtEvaluation = liveRevision && workspaceRevision ? liveRevision === workspaceRevision : null;
  return {
    schema: WORKSPACE_FRAME_STATE_REVISION,
    workspaceRevision,
    snapshotRevision,
    admitted,
    snapshotValid,
    currentAtEvaluation,
    admissionMode: admitted ? (clean(frame.selectedAdmissionMode) || clean(admission?.admissionMode) || null) : null,
    supersededByWorkspaceRevision: currentAtEvaluation === false ? liveRevision : (clean(admission?.supersededByWorkspaceRevision) || null),
    manifestSha256: clean(admission?.manifestSha256) || null,
    validationReceiptSha256: clean(validationReceiptSha256) || null,
  };
}

/** Answers "is this frame usable for THIS purpose?" without collapsing valid/current/admitted. */
export function requireWorkspaceFrameForPurposeV1(state, purpose) {
  if (!WORKSPACE_FRAME_PURPOSES.includes(purpose)) throw new Error(`WORKSPACE_FRAME_PURPOSE_UNKNOWN:${purpose}`);
  const blockers = [];
  if (purpose === 'CURRENT_WORKSPACE') {
    if (state.admitted !== true) blockers.push('FRAME_NOT_ADMITTED');
    if (state.currentAtEvaluation === null) blockers.push('CURRENT_NOT_EVALUATED');
    else if (state.currentAtEvaluation === false) blockers.push('FRAME_SUPERSEDED_BY_CURRENT_WORKSPACE');
  } else if (purpose === 'HISTORICAL_EXACT_SNAPSHOT') {
    if (state.admitted !== true) blockers.push('FRAME_NOT_ADMITTED');
    if (state.snapshotValid !== true) blockers.push('SNAPSHOT_VALIDITY_NOT_PROVEN');
  } else if (state.snapshotValid !== true) {
    blockers.push('SNAPSHOT_VALIDITY_NOT_PROVEN');
  }
  return { purpose, ok: blockers.length === 0, blockers };
}
