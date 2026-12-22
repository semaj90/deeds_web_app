#!/usr/bin/env node
/**
 * Binds the tournament-admitted workspace revision (sha256:322ed1a6...) to real
 * atlas_workspace_source_bindings rows, using content-hash reconciliation against the live
 * Graphify owner run named by --owner-execution-id or --owner-run-revision (one is required).
 *
 * Rationale (see openspec/changes/parent-atlas-ace-rlm-bitfrost-integration/tasks.md,
 * "Workspace-revision identity reconciliation" follow-up, 2026-09-13): a read-only comparison
 * found the admitted snapshot's repo:root sources are 98.4% content-hash-identical to the live
 * e0dc2711 cohort -- the same underlying codebase lineage ~2 days apart, not a different history.
 * This script binds ONLY the exact-content-match subset (never a fabricated or approximate match),
 * further restricted to sourceRefs that already exist in atlas_source_refs (the binding table's own
 * FK requires it). No row is bound on path-only, basename-only, or any fallback identity -- every
 * bound row is a live, byte-verified content match between the sealed admitted snapshot and a real
 * Graphify-observed file.
 *
 * Default: --dry-run (report only, no writes). Explicit --apply required to commit.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import {
	graphifyMembershipRowsForContentReconciliationV1,
  planWorkspaceSourceBindingsV1,
  validateWorkspaceSourceRefScopeV1,
  verifyWorkspaceSourceBindingReadbackV1,
} from './lib/workspace-source-binding-reconciliation-v1.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
import { assertCanonicalWriteAuthorized } from './lib/admission-write-guard-v1.mjs';
const admissionArg = process.argv.find((v) => v.startsWith('--admission='))?.slice('--admission='.length);
const ADMISSION_PATH = resolve(ROOT, admissionArg ?? 'docs/reports/workspace-revision-tournament-admission-v1.json');
const relativeAdmissionPath = relative(ROOT, ADMISSION_PATH);
if (!relativeAdmissionPath || relativeAdmissionPath.startsWith('..') || isAbsolute(relativeAdmissionPath)) {
  throw new Error('REPOSITORY_ADMISSION_PATH_REQUIRED');
}
const REPO_ID = 'deeds-web-app';
const ownerArg = process.argv.find((v) => v.startsWith('--owner-run-revision='))?.slice('--owner-run-revision='.length);
const ownerExecutionArg = process.argv.find((v) => v.startsWith('--owner-execution-id='))?.slice('--owner-execution-id='.length) ?? null;
if (ownerArg && ownerExecutionArg) throw new Error('SELECT_ONE_GRAPHIFY_OWNER_MODE');
// No default owner: a stale hardcoded run silently bound only the files that run had seen.
if (!ownerArg && !ownerExecutionArg) throw new Error('GRAPHIFY_OWNER_REQUIRED');
let ownerRunWorkspaceRevision = ownerArg ?? null;
const APPLY = process.argv.includes('--apply');
const sourceRefScopeArg = process.argv.find((v) => v.startsWith('--source-ref-scope='))?.slice('--source-ref-scope='.length) ?? null;
const expectedCandidateSetSha256 = process.argv.find((v) => v.startsWith('--expected-candidate-set-sha256='))?.slice('--expected-candidate-set-sha256='.length) ?? null;
const expectedCandidateCountText = process.argv.find((v) => v.startsWith('--expected-candidate-count='))?.slice('--expected-candidate-count='.length) ?? null;

const admissionBytes = readFileSync(ADMISSION_PATH);
const admission = JSON.parse(admissionBytes.toString('utf8'));
const admittedWorkspaceRevision = admission.workspaceRevision;
const admissionSha256 = `sha256:${createHash('sha256').update(admissionBytes).digest('hex')}`;
const confirmToken = '--confirm-canonical-source-bindings-v1=AUTHORIZE_CANONICAL_SOURCE_BINDING_WRITE_V1';
const reportArg = process.argv.find((v) => v.startsWith('--report='))?.slice('--report='.length);
const defaultReportPath = `docs/reports/apply-admitted-workspace-source-bindings-content-reconciled-${admittedWorkspaceRevision.slice(7, 19)}-v1.json`;
const REPORT_PATH = resolve(ROOT, reportArg ?? defaultReportPath);
if (reportArg) {
  const scratchRoot = resolve(ROOT, '.tmp/atlas');
  const relativeReport = relative(scratchRoot, REPORT_PATH);
  if (!relativeReport || relativeReport.startsWith('..') || isAbsolute(relativeReport)) {
    throw new Error('SCRATCH_REPORT_PATH_REQUIRED');
  }
}
let snapshot;
if (APPLY) {
  ({ manifest: snapshot } = assertCanonicalWriteAuthorized({ root: ROOT, admission, apply: true, argv: process.argv.slice(2), confirmToken }));
  if (!/^sha256:[0-9a-f]{64}$/i.test(expectedCandidateSetSha256 ?? '')
    || !Number.isInteger(Number(expectedCandidateCountText)) || Number(expectedCandidateCountText) < 1) {
    throw new Error('EXACT_CANDIDATE_SET_APPROVAL_REQUIRED');
  }
} else {
  if (admission.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || admission.authority !== true) {
    throw new Error('ADMITTED_WORKSPACE_REVISION_RECEIPT_NOT_AUTHORITATIVE');
  }
  if (typeof admission.manifestPath !== 'string' || !/^sha256:[0-9a-f]{64}$/i.test(String(admission.manifestSha256 ?? ''))) {
    throw new Error('ADMISSION_MANIFEST_BINDING_MISSING');
  }
  const manifestPath = resolve(ROOT, admission.manifestPath);
  const manifestBytes = readFileSync(manifestPath);
  const actualManifestSha256 = `sha256:${createHash('sha256').update(manifestBytes).digest('hex')}`;
  if (actualManifestSha256 !== admission.manifestSha256) throw new Error('ADMISSION_MANIFEST_SHA256_MISMATCH');
  snapshot = JSON.parse(manifestBytes.toString('utf8'));
  if (snapshot.snapshotRevision !== admission.snapshotRevision) throw new Error('ADMISSION_SNAPSHOT_REVISION_MISMATCH');
}
if (snapshot.snapshotRevision !== admission.snapshotRevision) throw new Error('SEALED_SNAPSHOT_MISMATCH');
const rootSources = snapshot.sources.filter((s) => s.repositoryId === 'repo:root');
let sourceRefScope = null;
let sourceRefScopeSha256 = null;
let sourceRefScopeManifestSha256 = null;
if (sourceRefScopeArg) {
  const scopePath = resolve(ROOT, sourceRefScopeArg);
  const scratchRoot = resolve(ROOT, '.tmp/atlas');
  const relativeScope = relative(scratchRoot, scopePath);
  if (!relativeScope || relativeScope.startsWith('..') || isAbsolute(relativeScope)) {
    throw new Error('SCRATCH_SOURCE_REF_SCOPE_REQUIRED');
  }
  const scopeBytes = readFileSync(scopePath);
  sourceRefScopeManifestSha256 = `sha256:${createHash('sha256').update(scopeBytes).digest('hex')}`;
  const scope = JSON.parse(scopeBytes.toString('utf8'));
  const validatedScope = validateWorkspaceSourceRefScopeV1(scope, {
    workspaceRevision: admittedWorkspaceRevision,
    snapshotRevision: admission.snapshotRevision,
    admissionSha256,
    allowedSourceRefs: rootSources.map((source) => source.sourceRef),
  });
  sourceRefScope = validatedScope.sourceRefs;
  sourceRefScopeSha256 = validatedScope.sourceRefsSha256;
}

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, statement_timeout: 120000 });
let report;
try {
  let graphRows;
  let ownerExecutionId = null;
  let ownerMembershipSource = 'public.graphify_files';
  if (ownerExecutionArg) {
    const executionResult = await pool.query(
      `SELECT execution_id::text AS execution_id, workspace_id::text AS workspace_id,
              workspace_revision::text AS workspace_revision, canonical_authority, status
         FROM public.graphify_executions WHERE execution_id = $1::uuid`,
      [ownerExecutionArg],
    );
    const execution = executionResult.rows[0];
    if (!execution) throw new Error('GRAPHIFY_EXECUTION_MEMBERSHIP_OWNER_NOT_FOUND');
    const memberResult = await pool.query(
      `SELECT repository_id::text AS repository_id, workspace_revision::text AS workspace_revision,
              source_ref::text AS source_ref, code_source_revision::text AS code_source_revision,
              content_hash::text AS content_hash, byte_length::int AS byte_length
         FROM public.graphify_execution_file_membership_v2
        WHERE execution_id = $1::uuid AND repository_id = 'repo:root'
        ORDER BY repository_id, repository_relative_path`,
      [ownerExecutionArg],
    );
    graphRows = graphifyMembershipRowsForContentReconciliationV1({
      execution,
      rows: memberResult.rows,
      expectedWorkspaceId: snapshot.workspaceId,
    });
    ownerExecutionId = execution.execution_id;
    ownerRunWorkspaceRevision = execution.workspace_revision;
    ownerMembershipSource = 'public.graphify_execution_file_membership_v2';
  } else {
    const graphRowsResult = await pool.query(
      `SELECT source_ref, content_hash, byte_length FROM public.graphify_files WHERE workspace_revision = $1`,
      [ownerRunWorkspaceRevision],
    );
    graphRows = graphRowsResult.rows;
  }
  const registryResult = await pool.query(
    `SELECT source_ref_key, source_type::text, content_hash FROM public.atlas_source_refs
      WHERE repo_id = $1 AND source_ref_key = ANY($2::text[])`,
    [REPO_ID, rootSources.map((source) => source.sourceRef)],
  );
  const existingResult = await pool.query(
    `SELECT canonical_source_ref, source_revision, content_digest, byte_length,
            source_manifest_ordinal, producer_revision, binding_checksum
       FROM public.atlas_workspace_source_bindings
      WHERE repo_id = $1 AND workspace_revision = $2 AND canonical_source_ref = ANY($3::text[])`,
    [REPO_ID, admittedWorkspaceRevision, rootSources.map((source) => source.sourceRef)],
  );
  const producerRevision = `workspace-revision-content-reconciliation.v1:${ownerRunWorkspaceRevision.slice(7, 15)}-vs-${admittedWorkspaceRevision.slice(7, 15)}`;
  const plan = planWorkspaceSourceBindingsV1({
    snapshotSources: snapshot.sources,
    graphRows,
    registryRows: registryResult.rows,
    existingBindings: existingResult.rows,
    repoId: REPO_ID,
    workspaceRevision: admittedWorkspaceRevision,
    producerRevision,
  });
  const sourceRefScopeSet = sourceRefScope ? new Set(sourceRefScope) : null;
  const dispositionBySourceRef = new Map((plan.sourceRefDispositions ?? []).map((row) => [row.sourceRef, row.disposition]));
  const bindingRows = sourceRefScopeSet
    ? plan.rows.filter((row) => sourceRefScopeSet.has(row.sourceRef))
    : plan.rows;
  const unresolvedScopedRefs = sourceRefScope
    ? sourceRefScope.filter((sourceRef) => !['ALREADY_BOUND', 'CANDIDATE_BINDING'].includes(dispositionBySourceRef.get(sourceRef)))
    : [];
  const candidateBindingSetSha256 = `sha256:${createHash('sha256').update(JSON.stringify(bindingRows), 'utf8').digest('hex')}`;

  if (APPLY && !sourceRefScope && (expectedCandidateSetSha256 !== plan.candidateBindingSetSha256
    || Number(expectedCandidateCountText) !== bindingRows.length)) {
    throw new Error('APPROVED_CANDIDATE_SET_MISMATCH');
  }
  if (APPLY && (sourceRefScope && unresolvedScopedRefs.length > 0)) {
    throw new Error('SOURCE_REF_SCOPE_NOT_FULLY_CANDIDATE');
  }
  if (APPLY && (expectedCandidateSetSha256 !== candidateBindingSetSha256
    || Number(expectedCandidateCountText) !== bindingRows.length)) {
    throw new Error('APPROVED_SCOPED_CANDIDATE_SET_MISMATCH');
  }

  report = {
    schema: 'atlas.apply-admitted-workspace-source-bindings-content-reconciled.v1',
    generatedAt: new Date().toISOString(),
    apply: APPLY,
    admittedWorkspaceRevision,
    ownerRunWorkspaceRevision,
    ownerExecutionId,
    ownerMembershipSource,
    admittedRootSources: rootSources.length,
    counts: {
      ...plan.counts,
      wholePlanCandidateBindings: plan.rows.length,
      requestedScopedSourceRefs: sourceRefScope?.length ?? null,
      alreadyBoundScopedSourceRefs: sourceRefScope?.filter((sourceRef) => dispositionBySourceRef.get(sourceRef)?.startsWith('ALREADY_BOUND')).length ?? null,
      bindingConflictScopedSourceRefs: sourceRefScope?.filter((sourceRef) => dispositionBySourceRef.get(sourceRef) === 'BINDING_CONFLICT').length ?? null,
      unresolvedScopedSourceRefs: unresolvedScopedRefs.length,
      candidateBindings: bindingRows.length,
    },
    scopedSourceRefDispositions: sourceRefScope
      ? sourceRefScope.map((sourceRef) => ({ sourceRef, disposition: dispositionBySourceRef.get(sourceRef) ?? 'DISPOSITION_MISSING' }))
      : null,
    candidateBindingSetSha256,
    sourceRefScopeSha256,
    sourceRefScopeManifestSha256,
    sourceRefScope,
    admissionSha256,
    candidateBindingSamples: bindingRows.slice(0, 5).map((row) => ({
      repoId: row.repoId,
      workspaceRevision: row.workspaceRevision,
      sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision,
      contentDigest: row.contentDigest,
      byteLength: row.byteLength,
      sourceManifestOrdinal: row.sourceManifestOrdinal,
      producerRevision: row.producerRevision,
      bindingChecksum: row.bindingChecksum,
    })),
    committed: false,
    insertedCount: 0,
    readbackCount: 0,
    status: 'PLANNED',
  };

  if (APPLY && bindingRows.length > 0 && unresolvedScopedRefs.length === 0) {
    await pool.query('BEGIN');
    try {
      const insertResult = await pool.query(
        `INSERT INTO public.atlas_workspace_source_bindings
           (repo_id, workspace_revision, canonical_source_ref, source_revision,
            content_digest, byte_length, source_manifest_ordinal, producer_revision,
            binding_checksum)
         SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
                              $6::bigint[], $7::integer[], $8::text[], $9::text[])
         ON CONFLICT (repo_id, workspace_revision, canonical_source_ref) DO NOTHING`,
        [bindingRows.map((row) => row.repoId), bindingRows.map((row) => row.workspaceRevision),
          bindingRows.map((row) => row.sourceRef), bindingRows.map((row) => row.sourceRevision),
          bindingRows.map((row) => row.contentDigest), bindingRows.map((row) => row.byteLength),
          bindingRows.map((row) => row.sourceManifestOrdinal), bindingRows.map((row) => row.producerRevision),
          bindingRows.map((row) => row.bindingChecksum)],
      );
      const readback = await pool.query(
        `SELECT canonical_source_ref, source_revision, content_digest, byte_length,
                source_manifest_ordinal, producer_revision, binding_checksum
           FROM public.atlas_workspace_source_bindings
          WHERE repo_id = $1 AND workspace_revision = $2 AND canonical_source_ref = ANY($3::text[])
          ORDER BY canonical_source_ref`,
        [REPO_ID, admittedWorkspaceRevision, bindingRows.map((row) => row.sourceRef)],
      );
      const verified = verifyWorkspaceSourceBindingReadbackV1(bindingRows, readback.rows);
      await pool.query('COMMIT');
      report.committed = true;
      report.insertedCount = insertResult.rowCount;
      report.readbackCount = verified.verifiedCount;
      report.status = 'BINDINGS_INSERT_AND_ROW_READBACK_PROVEN';
    } catch (error) {
      await pool.query('ROLLBACK').catch(() => {});
      report.status = 'APPLY_FAILED';
      report.error = error instanceof Error ? error.message : String(error);
    }
  } else {
    report.status = APPLY ? 'NO_CANDIDATE_ROWS' : 'DRY_RUN_PLANNED';
  }
} finally {
  await pool.end();
}

mkdirSync(dirname(REPORT_PATH), { recursive: true });
writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
