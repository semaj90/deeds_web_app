#!/usr/bin/env node
/**
 * Read-only B4 Live PG18 Replay Readiness Audit (PROPOSAL_ONLY).
 *
 * Checks every prerequisite for executing the first live authenticated
 * B4 ACE ContextManifestV2 persistence replay without performing any
 * database, Qdrant, Valkey, or service mutations.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ADMISSION_RECEIPT_PATH = path.join(
  REPO_ROOT,
  'docs',
  'reports',
  'workspace-revision-tournament-admission-v1.json',
);
const OUT_PATH = path.join(
  REPO_ROOT,
  '.tmp',
  'review',
  'b4-live-replay-readiness-20261220.json',
);

const REQUIRED_SERVICES = [
  { name: 'ornith_llama_8090', url: 'http://127.0.0.1:8090/health' },
  { name: 'eg2_cpu_onnx_8094', url: 'http://127.0.0.1:8094/health' },
  { name: 'nlp_ast_oak_8095', url: 'http://127.0.0.1:8095/health' },
  { name: 'go_retrieval_8100', url: 'http://127.0.0.1:8100/health' },
  { name: 'dspy_worker_8122', url: 'http://127.0.0.1:8122/health' },
  { name: 'bifrost_3040', url: 'http://127.0.0.1:3040/health' },
];

export function evaluateB4ReadinessV1(snapshot) {
  const blockers = [];
  const checks = {};

  const servicesUp = snapshot.services.every((s) => s.ok === true);
  checks.backendServicesHealthy = servicesUp;
  if (!servicesUp) {
    const down = snapshot.services.filter((s) => !s.ok).map((s) => s.name);
    blockers.push({ code: 'BACKEND_SERVICE_DOWN', owner: 'runtime', detail: down.join(',') });
  }

  const head = snapshot.workspaceHead;
  const receipt = snapshot.admissionReceipt;
  const headMatchesReceipt = Boolean(
    head
    && receipt
    && receipt.authority === true
    && head.workspace_id === receipt.workspaceId
    && head.base_snapshot_revision === receipt.snapshotRevision,
  );
  checks.workspaceHeadMatchesAdmissionReceipt = headMatchesReceipt;
  if (!headMatchesReceipt) {
    blockers.push({
      code: 'WORKSPACE_HEAD_RECEIPT_MISMATCH',
      owner: 'public.atlas_workspace_heads',
      detail: 'base_snapshot_revision does not match admission receipt snapshotRevision',
    });
  }

  const activeGrantsForAdmitted = Number(snapshot.grants?.activeForAdmittedRevision ?? 0);
  checks.activeGrantForAdmittedRevision = activeGrantsForAdmitted > 0;
  if (activeGrantsForAdmitted <= 0) {
    blockers.push({
      code: 'ACTIVE_GRANT_MISSING_FOR_ADMITTED_REVISION',
      owner: 'public.atlas_actor_workspace_source_grants_v1',
      detail: `0 active GRANTED rows for ${receipt?.workspaceRevision ?? 'unknown'}`,
    });
  }

  const codeRelationsCount = Number(snapshot.tableCounts?.code_relations_v1 ?? 0);
  checks.admittedGraphCohortPresent = codeRelationsCount > 0;
  if (codeRelationsCount <= 0) {
    blockers.push({
      code: 'CODE_RELATIONS_EMPTY',
      owner: 'public.code_relations_v1',
      detail: 'Fresh :8095 AST edges must be filtered and admitted before graph cohort passes',
    });
  }

  const envFlagsSet = Boolean(
    snapshot.env?.ATLAS_ADMITTED_WORKSPACE_REVISION
    && snapshot.env?.ATLAS_ADMITTED_WORKSPACE_REVISION === receipt?.workspaceRevision
    && snapshot.env?.ATLAS_ACE_PERSIST_MANIFEST_READBACK === 'true',
  );
  checks.runtimeEnvFlagsConfigured = envFlagsSet;
  if (!envFlagsSet) {
    blockers.push({
      code: 'RUNTIME_ENV_FLAGS_UNSET',
      owner: 'sveltekit-frontend (:5173)',
      detail: 'ATLAS_ADMITTED_WORKSPACE_REVISION and ATLAS_ACE_PERSIST_MANIFEST_READBACK=true are not set in process env',
    });
  }

  const ready = blockers.length === 0;
  const admittedWs = receipt?.workspaceRevision ?? 'sha256:e0a457ea9e994f9da90cd366d2caee8bdc4cd0558f42e27ef989ef4a839c15a8';
  const workspaceId = receipt?.workspaceId ?? '625743d2-092b-4fa8-abe0-9dc094920c80';

  const operatorGrantProposalSql = [
    '-- PROPOSAL_ONLY: Review carefully before executing. Never apply without operator sign-off.',
    'BEGIN;',
    'INSERT INTO public.atlas_actor_workspace_source_grants_v1 (',
    '  actor_id, actor_type, workspace_id, workspace_revision, repository_id,',
    '  permitted_source_refs, grant_revision, status, issued_by, expires_at, operation_scope',
    ') VALUES (',
    "  'operator-james', 'USER',",
    `  '${workspaceId}',`,
    `  '${admittedWs}',`,
    "  'deeds-web-app',",
    "  ARRAY['sveltekit-frontend/src/lib/server/atlas/execution/verified-context-service-v1.ts'],",
    "  'proposal:b4-canary-grant-v1', 'GRANTED', 'operator-james',",
    "  now() + interval '24 hours', 'READ_ONLY_B4_REPLAY'",
    ');',
    'ROLLBACK; -- Replace ROLLBACK with COMMIT only after explicit operator approval.',
  ].join('\n');

  return {
    schema: 'atlas.b4-live-replay-readiness.v1',
    status: ready ? 'READY_FOR_BOUNDED_REPLAY' : 'BLOCKED_ON_OPERATOR_GATES',
    ready,
    checks,
    blockers,
    operatorProposals: {
      grantSqlProposal: operatorGrantProposalSql,
      svelteKitEnvProposal: {
        ATLAS_ADMITTED_WORKSPACE_REVISION: admittedWs,
        ATLAS_ACE_PERSIST_MANIFEST_READBACK: 'true',
      },
    },
    canonicalAuthority: false,
    writesPerformed: false,
    proposalOnly: true,
  };
}

async function probeService(entry) {
  const started = Date.now();
  try {
    const res = await fetch(entry.url, { signal: AbortSignal.timeout(4_000) });
    return { name: entry.name, url: entry.url, ok: res.ok, status: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      name: entry.name,
      url: entry.url,
      ok: false,
      status: null,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  const env = loadRepoEnv(process.env);
  const requireFromFrontend = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url));
  const pg = requireFromFrontend('pg');

  const admissionReceipt = JSON.parse(fs.readFileSync(ADMISSION_RECEIPT_PATH, 'utf8'));
  const services = await Promise.all([
    ...REQUIRED_SERVICES.map(probeService),
    probeService({ name: 'sveltekit_5173', url: 'http://127.0.0.1:5173/' }),
  ]);
  const requiredServices = services.filter((s) => s.name !== 'sveltekit_5173');
  const svelteKitProbe = services.find((s) => s.name === 'sveltekit_5173');

  const pool = new pg.Pool({
    connectionString: resolveDatabaseUrl(env),
    max: 2,
    connectionTimeoutMillis: 8_000,
    options: '-c default_transaction_read_only=on',
  });
  let workspaceHead = null;
  let grants = { activeForAdmittedRevision: 0, totalGranted: 0, totalExpiredOrRevokedGranted: 0 };
  const tableCounts = {};

  try {
    const headRes = await pool.query(`
      SELECT workspace_id::text, base_snapshot_revision, last_event_sequence::text,
             delta_root_checksum, workspace_head_revision
      FROM public.atlas_workspace_heads
      WHERE workspace_id = $1::text
      LIMIT 1
    `, [admissionReceipt.workspaceId]);
    workspaceHead = headRes.rows[0] ?? null;

    const grantRes = await pool.query(`
      SELECT
        count(*) FILTER (
          WHERE status = 'GRANTED' AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at > now())
            AND workspace_revision = $1
        )::int AS active_for_admitted,
        count(*) FILTER (WHERE status = 'GRANTED')::int AS total_granted,
        count(*) FILTER (
          WHERE status = 'GRANTED' AND (revoked_at IS NOT NULL OR (expires_at IS NOT NULL AND expires_at <= now()))
        )::int AS expired_or_revoked
      FROM public.atlas_actor_workspace_source_grants_v1
    `, [admissionReceipt.workspaceRevision]);
    const g = grantRes.rows[0];
    grants = {
      activeForAdmittedRevision: g.active_for_admitted,
      totalGranted: g.total_granted,
      totalExpiredOrRevokedGranted: g.expired_or_revoked,
    };

    for (const tbl of [
      'code_relations_v1',
      'atlas_workspace_events',
      'atlas_context_manifests',
      'atlas_context_manifest_v2_readbacks',
      'llm_outputs',
      'llm_output_chunks',
      'ace_retrieval_runs',
      'ace_retrieval_hits',
    ]) {
      const r = await pool.query(`SELECT count(*)::int AS cnt FROM public.${tbl}`);
      tableCounts[tbl] = r.rows[0].cnt;
    }
  } finally {
    await pool.end();
  }

  const evaluation = evaluateB4ReadinessV1({
    services: requiredServices,
    workspaceHead,
    admissionReceipt: {
      authority: admissionReceipt.authority,
      workspaceId: admissionReceipt.workspaceId,
      workspaceRevision: admissionReceipt.workspaceRevision,
      snapshotRevision: admissionReceipt.snapshotRevision,
    },
    grants,
    tableCounts,
    env: {
      ATLAS_ADMITTED_WORKSPACE_REVISION: process.env.ATLAS_ADMITTED_WORKSPACE_REVISION ?? null,
      ATLAS_ACE_PERSIST_MANIFEST_READBACK: process.env.ATLAS_ACE_PERSIST_MANIFEST_READBACK ?? null,
    },
  });

  const payload = {
    ...evaluation,
    generatedAt: new Date().toISOString(),
    services: requiredServices,
    svelteKitProbe,
    workspaceHead,
    grants,
    tableCounts,
    admissionReceiptSummary: {
      workspaceId: admissionReceipt.workspaceId,
      workspaceRevision: admissionReceipt.workspaceRevision,
      snapshotRevision: admissionReceipt.snapshotRevision,
      authority: admissionReceipt.authority,
    },
  };
  const body = JSON.stringify(payload, null, 2);
  payload.receiptSha256 = `sha256:${createHash('sha256').update(body).digest('hex')}`;

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify({
    outPath: OUT_PATH,
    status: payload.status,
    ready: payload.ready,
    checks: payload.checks,
    blockerCount: payload.blockers.length,
    blockers: payload.blockers.map((b) => b.code),
    grants: payload.grants,
    tableCounts: payload.tableCounts,
    receiptSha256: payload.receiptSha256,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
