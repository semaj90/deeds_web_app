#!/usr/bin/env node
/**
 * Read-only Colab V4 SearchRuntime live replay preflight & authorized execution gate.
 * Uses exclusive `wx` writes, binds runId/corpusRevision/candidateOrdinalDigest/hashes,
 * checks trusted workspace authority + PG18 source bindings + actor grants, and never
 * fabricates authorization or mutates datastores.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { fuseSearchRuntimeCandidates } from '../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts';
import { resolveTrustedWorkspaceAuthorityV1 } from '../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.ts';

const require = createRequire(resolve(REPO_ROOT, 'sveltekit-frontend/package.json'));
const { Pool } = require('pg');
const outDir = resolve(
  REPO_ROOT, process.env.ATLAS_COLAB_V3_ARTIFACT_DIR || '.tmp/review/colab-v3-real-graph-artifacts',
);
await mkdir(outDir, { recursive: true });

const envelopePath = resolve(outDir, 'v4_lineage_envelope.json');
const lineageRaw = await readFile(envelopePath, 'utf8').catch(() => null);
const lineage = lineageRaw ? JSON.parse(lineageRaw) : {};

const pool = new Pool({
  connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, statement_timeout: 10000,
});
let pg18;
let actorGrants = { actorIdChecked: process.env.ATLAS_VERIFIED_ACTOR_ID?.trim() || null, activeGrantCount: 0 };
try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const { rows: [row] } = await client.query(`
      SELECT current_setting('transaction_read_only')::boolean AS read_only,
        count(*)::int AS stored_rows,
        count(DISTINCT model_revision)::int AS model_revisions
      FROM public.codebase_chunk_eg2_embeddings
    `);
    if (row.read_only !== true) throw new Error('PG18_READ_ONLY_NOT_CONFIRMED');
    pg18 = row;
    if (actorGrants.actorIdChecked) {
      const { rows: [gr] } = await client.query(
        `SELECT count(*)::int AS cnt FROM public.atlas_actor_workspace_source_grants_v1
         WHERE actor_id = $1 AND status = 'GRANTED' AND revoked_at IS NULL
           AND issued_at <= CURRENT_TIMESTAMP AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)`,
        [actorGrants.actorIdChecked],
      );
      actorGrants.activeGrantCount = gr?.cnt ?? 0;
    }
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
} finally {
  await pool.end();
}

const authorityPath = resolve(outDir, 'graphrag-workspace-gate.json');
const authority = spawnSync(process.execPath, [
  resolve(REPO_ROOT, 'scripts/atlas/audit-graphrag-workspace-gate-v1.mjs'), `--output=${authorityPath}`,
], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60_000 });
const gateRaw = await readFile(authorityPath, 'utf8').catch(() => null);
const gate = gateRaw ? JSON.parse(gateRaw) : { status: 'READBACK_FAILED', blockers: ['GATE_RECEIPT_MISSING'] };
const trustedAuthority = await resolveTrustedWorkspaceAuthorityV1();

async function probe(url: string) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
    return { status: response.ok ? 'RESPONDED' : 'HTTP_ERROR', httpStatus: response.status };
  } catch (error) {
    const status = error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'UNAVAILABLE';
    return { status, httpStatus: null };
  }
}
const [go, qdrant, nlp8095, neo4j7474] = await Promise.all([
  probe('http://127.0.0.1:8100/health'),
  probe('http://127.0.0.1:6333/collections/codebase_chunks_eg2_768_q8'),
  probe('http://127.0.0.1:8095/health'),
  probe('http://127.0.0.1:7474'),
]);

const fused = fuseSearchRuntimeCandidates([]);
if (fused.length !== 0) throw new Error('EMPTY_FUSION_INPUT_RETURNED_CANDIDATES');

const blockers = [
  ...(actorGrants.actorIdChecked && actorGrants.activeGrantCount > 0 ? [] : ['AUTHENTICATED_TASK_ACTOR_SOURCE_BINDING_REQUIRED']),
  ...(gate.blockers ?? []),
];
const replayStatus = authority.status !== 0 && gate.status === 'READBACK_FAILED'
  ? 'FAILED'
  : (blockers.length > 0 || trustedAuthority.status !== 'TRUSTED' ? 'BLOCKED' : 'NOT_EXECUTED');

const report = {
  schema: 'atlas.colab-v3-searchruntime-live-replay.v1',
  status: replayStatus,
  runId: lineage.runId ?? process.env.ATLAS_COLAB_V4_RUN_ID ?? null,
  corpusRevision: lineage.corpusRevision ?? null,
  candidateOrdinalDigest: lineage.candidateOrdinalDigest ?? null,
  inputArtifactHashes: lineage.inputArtifactHashes ?? {},
  modelRevisions: lineage.modelRevisions ?? {},
  pg18,
  trustedWorkspaceAuthority: trustedAuthority,
  actorGrants,
  workspaceGate: { status: gate.status, blockers: gate.blockers ?? [], path: authorityPath },
  blockers,
  authorizationResolutionChecklist: [
    'Set operator-verified ATLAS_ADMITTED_WORKSPACE_REVISION matching docs/reports/workspace-revision-tournament-admission-v1.json',
    'Align latest scratch snapshot readback with admitted snapshotRevision via authorized snapshot workflow',
    'Execute authorized scripts/atlas/apply-admitted-workspace-source-bindings-content-reconciled-v1.mjs --owner-execution-id=<execution-id> --apply to populate exact-revision bindings',
    'Issue active atlas_actor_workspace_source_grants_v1 grant for server-verified actor/task and pass verified session context',
  ],
  go: { ...go, search: 'SKIPPED_UNQUALIFIED_SOURCE' },
  qdrant: { ...qdrant, search: 'SKIPPED_UNQUALIFIED_REPRESENTATION' },
  nlp8095: { ...nlp8095, search: 'READ_ONLY_HEALTH_ONLY' },
  neo4j7474: { ...neo4j7474, search: 'READ_ONLY_HEALTH_ONLY' },
  goHitCount: null,
  qdrantHitCount: null,
  searchRuntime: { moduleLoaded: true, emptyFusionCheck: 'PASS', authorizedRequestExecuted: false },
  fusedTop5: [],
  canonicalAuthority: false,
  writesPerformed: false,
};
const outPath = resolve(outDir, 'searchruntime_live_replay_v3.json');
await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
console.log(JSON.stringify({ ...report, receiptPath: outPath }));
