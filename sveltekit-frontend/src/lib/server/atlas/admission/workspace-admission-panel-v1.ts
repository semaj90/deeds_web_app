/**
 * Read-only "Workspace Admission" panel model for /admin/graphify-readiness.
 *
 * GRAPHIFY-ADMISSION-UI-READONLY-01. Observation only: no DB writes, no report writes, no Graphify
 * invocation, no admission command. Two different snapshots are shown and must never be conflated:
 *   - ADMITTED  : the snapshot bound to the admitted workspace revision (binding audit's default manifest).
 *   - CANDIDATE : the newest captured snapshot / derived candidate revision awaiting explicit admission.
 * Receipts on disk are overwritten by each CLI run, so every receipt is cross-checked by snapshotRevision
 * and flagged STALE_RECEIPT on mismatch. Nothing here grants authority.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { captureStableSnapshot, validateSnapshot } from '../../../../../../scripts/atlas/lib/workspace-snapshot-capture-v1.mjs';

export type PanelBadge = 'LIVE_PROVEN' | 'DEGRADED_READ_ONLY' | 'STALE_RECEIPT' | 'UNAVAILABLE' | 'CURRENTNESS_BLOCKED';

export interface ReceiptRead {
  ok: boolean;
  value: any | null;
  error: string | null;
}

export interface ExecutionRow {
  executionId: string;
  status: string;
  workspaceRevision: string;
  canonicalAuthority: boolean;
  startedAt: string | null;
  completedAt: string | null;
}

import { loadAuthorityShadowV1, type AuthorityShadowObservationV1 } from './graphify-authority-shadow-read-v1.js';

/** Shadow observation of the new authority table; diagnostic only, never used by the panel's own decisions. */
export interface AuthorityShadowPanelBlock {
  runtimeOwner: 'LEGACY_CANONICAL_AUTHORITY';
  error: string | null;
  observations: AuthorityShadowObservationV1[];
}

export interface AdmissionPanelInputs {
  derive: ReceiptRead;
  preflight: ReceiptRead;
  binding: ReceiptRead;
  /** stat() of the candidate snapshot artifact (never parsed: it is ~15 MB). */
  candidateArtifact: { exists: boolean; bytes: number | null };
  executions: { ok: boolean; rows: ExecutionRow[]; error: string | null };
  /**
   * Independent currentness result for the workspace frame. LIVE_PROVEN requires `current === true`.
   * Absent, unknown, or false yields CURRENTNESS_BLOCKED: a receipt's internal consistency is not currentness.
   */
  currentness?: { current: boolean | null; reason: string | null };
  /** Live byte readback of the workspace (independent of the selected frame); absent means unknown. */
  liveReadback?: { ok: boolean; snapshotRevision: string | null; proven: boolean; error: string | null };
  /** Optional shadow observations (loader supplies them; absent in pure tests). */
  authorityShadow?: { observations: AuthorityShadowObservationV1[]; error: string | null };
  now?: Date;
}

export interface ConsistencyCheck {
  check: string;
  ok: boolean;
  detail: string;
}

export interface WorkspaceAdmissionPanelV1 {
  schema: 'atlas.workspace-admission-panel.v1';
  authorityShadow: AuthorityShadowPanelBlock;
  generatedAt: string;
  candidate: {
    badge: PanelBadge;
    snapshotRevision: string | null;
    candidateWorkspaceRevision: string | null;
    sourceCount: number | null;
    repositoryCount: number | null;
    sourceMembershipChecksum: string | null;
    sourceContentChecksum: string | null;
    artifactPresent: boolean;
    snapshotReadback: string | null;
    derive: { status: string | null; generatedAt: string | null; ageSeconds: number | null };
    preflight: { status: string | null; blockingInvariant: string | null; generatedAt: string | null; ageSeconds: number | null };
    /** Executions whose workspace_revision equals the candidate revision. Null when executions could not be read. */
    graphifyExecutionCount: number | null;
    graphifyProcessing: 'NOT_STARTED' | 'EXECUTION_FOUND' | 'UNKNOWN';
  };
  admitted: {
    badge: PanelBadge;
    workspaceRevision: string | null;
    snapshotRevision: string | null;
    snapshotReadback: string | null;
    sourceCount: number | null;
    binding: { status: string | null; blockingInvariant: string | null; generatedAt: string | null; ageSeconds: number | null };
    executions: ExecutionRow[];
    matchingCount: number;
    canonicalCount: number;
    canonicalExecutionId: string | null;
    /** OK = exactly one canonical owner among the matching executions; otherwise the binding is not resolved. */
    canonicalState: 'OK' | 'CANONICAL_OWNER_MISSING' | 'CANONICAL_OWNER_CONFLICT' | 'UNKNOWN';
  };
  consistency: ConsistencyCheck[];
  admission: {
    ready: boolean;
    label: 'WAITING_FOR_AUTHORIZATION' | 'NOT_READY';
    authorized: false;
    authorityGranted: false;
    requiredConfirmation: 'AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1';
  };
  degraded: boolean;
  unavailableInputs: string[];
  /** Hard invariants of this read-only surface. Constant by construction; asserted by tests. */
  invariants: {
    authorityDataMayFallback: false;
    sampleAuthorityDataAllowed: false;
    mutationAllowed: false;
    writesPerformed: false;
    canonicalAuthorityChanged: false;
  };
}

const READY_STATUS = 'CANDIDATE_READY_FOR_EXPLICIT_TOURNAMENT_ADMISSION';
const REVISION_RE = /^sha256:[a-f0-9]{64}$/;

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function ageSeconds(generatedAt: string | null, now: Date): number | null {
  if (!generatedAt) return null;
  const t = Date.parse(generatedAt);
  return Number.isFinite(t) ? Math.max(0, Math.round((now.getTime() - t) / 1000)) : null;
}

/** Pure: same inputs, same panel. All authority-looking fields are derived from receipts, never invented. */
/** Only an explicit, independent currentness result of true may yield LIVE_PROVEN. */
function currentnessBadge(currentness: boolean | null): PanelBadge {
  return currentness === true ? 'LIVE_PROVEN' : 'CURRENTNESS_BLOCKED';
}

/** Independent currentness: a live byte readback whose snapshot revision equals the admitted snapshot. */
export function deriveCurrentnessV1(
  live: AdmissionPanelInputs['liveReadback'],
  admittedSnapshot: string | null,
): { current: boolean | null; reason: string } {
  if (!live || !live.ok) return { current: null, reason: 'NO_LIVE_READBACK' };
  if (!live.proven || !live.snapshotRevision) return { current: null, reason: 'LIVE_READBACK_NOT_PROVEN' };
  if (!admittedSnapshot) return { current: null, reason: 'NO_ADMITTED_SNAPSHOT' };
  return live.snapshotRevision === admittedSnapshot
    ? { current: true, reason: 'LIVE_SNAPSHOT_MATCHES_ADMITTED' }
    : { current: false, reason: 'LIVE_SNAPSHOT_DIFFERS_FROM_ADMITTED' };
}

export function buildWorkspaceAdmissionPanelV1(inputs: AdmissionPanelInputs): WorkspaceAdmissionPanelV1 {
  const now = inputs.now ?? new Date();
  const derive = inputs.derive.value;
  const preflight = inputs.preflight.value;
  const binding = inputs.binding.value;
  const unavailableInputs: string[] = [];
  if (!inputs.derive.ok) unavailableInputs.push('derive-receipt');
  if (!inputs.preflight.ok) unavailableInputs.push('preflight-receipt');
  if (!inputs.binding.ok) unavailableInputs.push('binding-receipt');
  if (!inputs.executions.ok) unavailableInputs.push('graphify_executions');

  const candidateSnapshot = str(derive?.snapshotRevision);
  const candidateRevision = str(derive?.workspaceRevisionCandidate);
  const admittedWorkspace = str(binding?.admittedWorkspaceRevision);
  const admittedSnapshot = str(binding?.snapshotRevision);
  const currentness = inputs.currentness?.current !== undefined
    ? inputs.currentness.current
    : deriveCurrentnessV1(inputs.liveReadback, admittedSnapshot).current;

  const admittedRows = inputs.executions.ok
    ? inputs.executions.rows.filter((r) => admittedWorkspace !== null && r.workspaceRevision === admittedWorkspace)
    : [];
  const bindingComparisons: any[] = Array.isArray(binding?.comparisons) ? binding.comparisons : [];
  const matchingIds = new Set(
    bindingComparisons.filter((c) => c?.eligibleWithoutAdmission === true).map((c) => String(c.executionId)),
  );
  const matching = admittedRows.filter((r) => matchingIds.has(r.executionId));
  const canonical = matching.filter((r) => r.canonicalAuthority === true);

  const candidateExecCount = inputs.executions.ok && candidateRevision
    ? inputs.executions.rows.filter((r) => r.workspaceRevision === candidateRevision).length
    : null;

  const consistency: ConsistencyCheck[] = [];
  const check = (name: string, ok: boolean, detail: string) => consistency.push({ check: name, ok, detail });
  if (inputs.derive.ok && inputs.preflight.ok) {
    check(
      'preflight.snapshotRevision == derive.snapshotRevision',
      str(preflight?.snapshotRevision) !== null && preflight.snapshotRevision === derive?.snapshotRevision,
      `${str(preflight?.snapshotRevision) ?? 'null'} vs ${candidateSnapshot ?? 'null'}`,
    );
    check(
      'preflight.candidate == derive.candidate',
      str(preflight?.workspaceRevisionCandidate) !== null && preflight.workspaceRevisionCandidate === derive?.workspaceRevisionCandidate,
      `${str(preflight?.workspaceRevisionCandidate) ?? 'null'} vs ${candidateRevision ?? 'null'}`,
    );
  }
  if (inputs.derive.ok) {
    check('candidate snapshot artifact present', inputs.candidateArtifact.exists, inputs.candidateArtifact.exists ? `${inputs.candidateArtifact.bytes ?? '?'} bytes` : 'missing on disk');
    check('candidate snapshotRevision is a sha256 revision', candidateSnapshot !== null && REVISION_RE.test(candidateSnapshot), candidateSnapshot ?? 'null');
  }
  if (inputs.binding.ok && inputs.executions.ok) {
    check(
      'binding receipt matches live graphify_executions',
      bindingComparisons.filter((c) => c?.eligibleWithoutAdmission === true).length === matching.length,
      `receipt eligible ${bindingComparisons.filter((c) => c?.eligibleWithoutAdmission === true).length} vs live ${matching.length}`,
    );
  }
  const consistent = consistency.every((c) => c.ok);

  const candidateBadge: PanelBadge = !inputs.derive.ok || !inputs.preflight.ok
    ? 'UNAVAILABLE'
    : !consistent
      ? 'STALE_RECEIPT'
      : !inputs.executions.ok
        ? 'DEGRADED_READ_ONLY'
        : currentnessBadge(currentness);
  const admittedBadge: PanelBadge = !inputs.binding.ok
    ? 'UNAVAILABLE'
    : !inputs.executions.ok
      ? 'DEGRADED_READ_ONLY'
      : consistency.some((c) => !c.ok && c.check.startsWith('binding'))
        ? 'STALE_RECEIPT'
        : currentnessBadge(currentness);

  const canonicalState: WorkspaceAdmissionPanelV1['admitted']['canonicalState'] =
    !inputs.executions.ok || !inputs.binding.ok || matching.length === 0
      ? 'UNKNOWN'
      : canonical.length === 1
        ? 'OK'
        : canonical.length === 0
          ? 'CANONICAL_OWNER_MISSING'
          : 'CANONICAL_OWNER_CONFLICT';
  const preflightReady = str(preflight?.status) === READY_STATUS && str(preflight?.firstBlockingInvariant) === null;
  const ready = preflightReady && candidateBadge === 'LIVE_PROVEN' && canonicalState === 'OK';

  return {
    schema: 'atlas.workspace-admission-panel.v1',
    generatedAt: now.toISOString(),
    candidate: {
      badge: candidateBadge,
      snapshotRevision: candidateSnapshot,
      candidateWorkspaceRevision: candidateRevision,
      sourceCount: num(derive?.sourceCount),
      repositoryCount: num(derive?.repositoryCount),
      sourceMembershipChecksum: str(derive?.sourceMembershipChecksum),
      sourceContentChecksum: str(derive?.sourceContentChecksum),
      artifactPresent: inputs.candidateArtifact.exists,
      snapshotReadback: str(derive?.readback?.status),
      derive: { status: str(derive?.status), generatedAt: str(derive?.generatedAt), ageSeconds: ageSeconds(str(derive?.generatedAt), now) },
      preflight: {
        status: str(preflight?.status),
        blockingInvariant: str(preflight?.firstBlockingInvariant),
        generatedAt: str(preflight?.generatedAt),
        ageSeconds: ageSeconds(str(preflight?.generatedAt), now),
      },
      graphifyExecutionCount: candidateExecCount,
      graphifyProcessing: candidateExecCount === null ? 'UNKNOWN' : candidateExecCount > 0 ? 'EXECUTION_FOUND' : 'NOT_STARTED',
    },
    admitted: {
      badge: admittedBadge,
      workspaceRevision: admittedWorkspace,
      snapshotRevision: admittedSnapshot,
      snapshotReadback: str(binding?.snapshotReadback?.status),
      sourceCount: num(binding?.snapshotReadback?.sourceCount),
      binding: {
        status: str(binding?.status),
        blockingInvariant: str(binding?.firstBlockingInvariant),
        generatedAt: str(binding?.generatedAt),
        ageSeconds: ageSeconds(str(binding?.generatedAt), now),
      },
      executions: matching,
      matchingCount: matching.length,
      canonicalCount: canonical.length,
      canonicalExecutionId: canonical.length === 1 ? canonical[0].executionId : null,
      canonicalState,
    },
    consistency,
    admission: {
      ready,
      label: ready ? 'WAITING_FOR_AUTHORIZATION' : 'NOT_READY',
      authorized: false,
      authorityGranted: false,
      requiredConfirmation: 'AUTHORIZE_WORKSPACE_REVISION_TOURNAMENT_ADMISSION_V1',
    },
    degraded: unavailableInputs.length > 0 || !consistent,
    unavailableInputs,
    authorityShadow: { runtimeOwner: 'LEGACY_CANONICAL_AUTHORITY', error: inputs.authorityShadow?.error ?? null, observations: inputs.authorityShadow?.observations ?? [] },
    invariants: {
      authorityDataMayFallback: false,
      sampleAuthorityDataAllowed: false,
      mutationAllowed: false,
      writesPerformed: false,
      canonicalAuthorityChanged: false,
    },
  };
}

/** Fixed receipt paths only. Nothing is ever read from a path found inside a receipt. */
const RECEIPTS = {
  derive: 'docs/reports/workspace-revision-from-sealed-multi-repo-snapshot-v1.json',
  preflight: 'docs/reports/workspace-revision-tournament-source-authority-v1.json',
  binding: 'docs/reports/graphify-workspace-snapshot-binding-v1.json',
} as const;

/** Snapshot artifact path is built from a validated revision hash, never from receipt path text. */
export function candidateSnapshotArtifactPath(root: string, snapshotRevision: string | null): string | null {
  if (!snapshotRevision || !REVISION_RE.test(snapshotRevision)) return null;
  return path.join(root, 'docs', 'reports', 'workspace-source-snapshots', `${snapshotRevision.slice(7)}.json`);
}

/**
 * Walk up from `start` to the repository root. `sveltekit-frontend/` also has `docs/reports` and
 * `openspec`, so those alone are NOT a root marker (found by the live run, 2026-09-21): the root is the
 * directory that has `docs/reports` AND a root-only marker (`.gitmodules` or `packages`).
 */
export async function findRepoRoot(start: string = process.cwd()): Promise<string | null> {
  const exists = async (p: string) => fs.access(p).then(() => true, () => false);
  const walkUp = async (from: string): Promise<string | null> => {
    let current = from;
    for (let i = 0; i < 6; i += 1) {
      if (
        (await exists(path.join(current, 'docs', 'reports'))) &&
        ((await exists(path.join(current, '.gitmodules'))) || (await exists(path.join(current, 'packages'))))
      ) {
        return current;
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    return null;
  };
  // PROJECT_ROOT is only a hint and is never trusted as-is: this repo's .env sets it to `sveltekit-frontend/`
  // (found by the live dev-server render, 2026-09-21), which is NOT the tree that holds the receipts. It must
  // itself pass the root-marker check (walking up from it), otherwise fall back to the caller's start directory.
  const hinted = process.env.PROJECT_ROOT ? await walkUp(process.env.PROJECT_ROOT) : null;
  return hinted ?? (await walkUp(start));
}

async function readReceipt(root: string | null, relative: string): Promise<ReceiptRead> {
  if (!root) return { ok: false, value: null, error: 'REPO_ROOT_NOT_FOUND' };
  try {
    const text = await fs.readFile(path.join(root, relative), 'utf8');
    return { ok: true, value: JSON.parse(text), error: null };
  } catch (error) {
    return { ok: false, value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Live loader: reads three receipts, stat()s one artifact, and SELECTs graphify_executions. Writes nothing. */
export async function loadWorkspaceAdmissionPanelV1(): Promise<WorkspaceAdmissionPanelV1> {
  const root = await findRepoRoot();
  const [derive, preflight, binding] = await Promise.all([
    readReceipt(root, RECEIPTS.derive),
    readReceipt(root, RECEIPTS.preflight),
    readReceipt(root, RECEIPTS.binding),
  ]);

  const artifactPath = root ? candidateSnapshotArtifactPath(root, str(derive.value?.snapshotRevision)) : null;
  let candidateArtifact = { exists: false, bytes: null as number | null };
  if (artifactPath) {
    try {
      const stat = await fs.stat(artifactPath);
      candidateArtifact = { exists: stat.isFile(), bytes: stat.size };
    } catch {
      candidateArtifact = { exists: false, bytes: null };
    }
  }

  const revisions = [str(binding.value?.admittedWorkspaceRevision), str(derive.value?.workspaceRevisionCandidate)]
    .filter((v): v is string => v !== null);
  let executions: AdmissionPanelInputs['executions'] = { ok: false, rows: [], error: 'NO_REVISIONS_TO_QUERY' };
  if (revisions.length > 0) {
    try {
      const { pool } = await import('$lib/server/db/client.js');
      const result = await pool.query(
        `SELECT execution_id::text AS execution_id, workspace_id::text AS workspace_id, status, workspace_revision, canonical_authority,
                started_at, completed_at
           FROM public.graphify_executions
          WHERE workspace_revision = ANY($1::text[])
          ORDER BY started_at`,
        [revisions],
      );
      executions = {
        ok: true,
        error: null,
        rows: result.rows.map((r: any) => ({
          executionId: String(r.execution_id),
          status: String(r.status),
          workspaceRevision: String(r.workspace_revision),
          canonicalAuthority: r.canonical_authority === true,
          startedAt: r.started_at ? new Date(r.started_at).toISOString() : null,
          completedAt: r.completed_at ? new Date(r.completed_at).toISOString() : null,
        })),
      };
    } catch (error) {
      executions = { ok: false, rows: [], error: error instanceof Error ? error.message : String(error) };
    }
  }

  let authorityShadow: { observations: AuthorityShadowObservationV1[]; error: string | null } = { observations: [], error: null };
  if (revisions.length > 0 && executions.ok) {
    try {
      const { pool } = await import('$lib/server/db/client.js');
      const workspaceIds = (await pool.query(`SELECT DISTINCT workspace_id::text AS workspace_id, workspace_revision FROM public.graphify_executions WHERE workspace_revision = ANY($1::text[])`, [revisions])).rows;
      for (const scope of workspaceIds) {
        authorityShadow.observations.push(await loadAuthorityShadowV1(pool as any, { workspaceId: String(scope.workspace_id), workspaceRevision: String(scope.workspace_revision) }));
      }
    } catch (error) {
      authorityShadow = { observations: [], error: error instanceof Error ? error.message : String(error) };
    }
  }

  const liveReadback = await readLatestLiveReadbackV1(await findRepoRoot());
  return buildWorkspaceAdmissionPanelV1({ derive, preflight, binding, candidateArtifact, executions, authorityShadow, liveReadback });
}

/**
 * Revalidate the newest sealed scratch snapshot against the live workspace.
 * The saved summary is only a locator/claim; currentness is proven by the existing snapshot owner
 * rereading every recorded source, capturing the current source membership/content, and comparing
 * that fresh capture to the sealed snapshot. An incomplete newest capture fails closed; no fallback.
 */
export async function readLatestLiveReadbackV1(root: string | null): Promise<NonNullable<AdmissionPanelInputs['liveReadback']>> {
  if (!root) return { ok: false, snapshotRevision: null, proven: false, error: 'REPO_ROOT_NOT_FOUND' };
  const base = path.join(root, '.tmp', 'atlas', 'workspace-snapshot-scratch-v1');
  try {
    const dirs = (await fs.readdir(base)).filter((d) => d.startsWith('scratch-snapshot-')).sort();
    const latest = dirs[dirs.length - 1];
    if (!latest) return { ok: false, snapshotRevision: null, proven: false, error: 'NO_LIVE_CAPTURE' };
    const captureDir = path.join(base, latest);
    const summary = JSON.parse(await fs.readFile(path.join(captureDir, 'summary.json'), 'utf8'));
    const sealed = JSON.parse(await fs.readFile(path.join(captureDir, 'snapshot.json'), 'utf8'));
    const snapshotRevision = typeof sealed.snapshotRevision === 'string' ? sealed.snapshotRevision : null;
    if (!snapshotRevision || summary.snapshotRevision !== snapshotRevision || !isVerifiedScratchReadbackV1(summary)) {
      return { ok: true, snapshotRevision, proven: false, error: 'SCRATCH_SUMMARY_SNAPSHOT_MISMATCH' };
    }
    const digestCachePath = path.join(root, '.tmp', 'atlas', 'workspace-digest-cache-v1.json');
    const sealedReadback = validateSnapshot(sealed, { sourceReadRoot: root, digestCachePath });
    const current = captureStableSnapshot(root, String(sealed.workspaceId ?? summary.workspaceId ?? ''), { maxAttempts: 2, digestCachePath });
    const currentReadback = validateSnapshot(current, { sourceReadRoot: root, digestCachePath });
    const currentIdentity = snapshotCurrentnessIdentityV1(current);
    const sealedIdentity = snapshotCurrentnessIdentityV1(sealed);
    const proven = sealedReadback.status === 'SNAPSHOT_BYTES_READBACK_PROVEN'
      && sealedReadback.snapshotRevision === snapshotRevision
      && currentReadback.status === 'SNAPSHOT_BYTES_READBACK_PROVEN'
      && currentIdentity === sealedIdentity;
    return { ok: true, snapshotRevision, proven, error: proven ? null : 'CURRENT_WORKSPACE_BYTES_OR_MEMBERSHIP_CHANGED' };
  } catch (error) {
    return { ok: false, snapshotRevision: null, proven: false, error: error instanceof Error ? error.message : String(error) };
  }
}

function snapshotCurrentnessIdentityV1(snapshot: any): string {
  return JSON.stringify({
    schema: snapshot?.schema,
    workspaceId: snapshot?.workspaceId,
    repositoryRoot: snapshot?.repositoryRoot,
    policy: snapshot?.policy,
    repositories: snapshot?.repositories,
    sources: snapshot?.sources,
    violations: snapshot?.violations,
    sourceMembershipChecksum: snapshot?.sourceMembershipChecksum,
    sourceContentChecksum: snapshot?.sourceContentChecksum,
    status: snapshot?.status,
    canonicalAuthority: snapshot?.canonicalAuthority,
    datastoreWritesPerformed: snapshot?.datastoreWritesPerformed,
  });
}

/**
 * A recovered capture retry is valid only for its final sealed frame. The
 * transientDriftObserved bit records that an earlier attempt was discarded;
 * it does not invalidate a later zero-violation exact byte readback. Currentness
 * is still decided separately by comparing snapshotRevision to the admitted
 * snapshot revision.
 */
export function isVerifiedScratchReadbackV1(summary: unknown): boolean {
  if (!summary || typeof summary !== 'object') return false;
  const value = summary as Record<string, unknown>;
  const readback = value.readback && typeof value.readback === 'object'
    ? value.readback as Record<string, unknown>
    : null;
  const attempts = value.captureAttempts;
  const sourceCount = readback?.sourceCount;
  return value.admitted === false
    && value.databaseWrites === 0
    && Number.isInteger(attempts) && Number(attempts) >= 1 && Number(attempts) <= 3
    && typeof value.transientDriftObserved === 'boolean'
    && typeof value.snapshotRevision === 'string' && /^sha256:[a-f0-9]{64}$/.test(value.snapshotRevision)
    && readback?.status === 'SNAPSHOT_BYTES_READBACK_PROVEN'
    && Array.isArray(readback.violations) && readback.violations.length === 0
    && Number.isInteger(sourceCount) && Number(sourceCount) > 0
    && readback.exactMatches === sourceCount;
}
