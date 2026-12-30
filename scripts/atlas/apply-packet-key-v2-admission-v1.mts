#!/usr/bin/env node
/**
 * PACKET_KEY_V2 admission APPLY (rehearsal by default; every real write is gated).
 *
 * Consumes the manifest written by build-packet-key-v2-admission-manifest-v1.mts (read-only builder) and writes:
 *   atlas_packet_identity_registry_v1  one row per ADMISSION_READY entry (canonical PacketKeyV2)
 *   atlas_packet_identity_aliases_v1   one row per entry that has exactly one physical atlas_packets storage row
 *                                      (alias_key = that storage packet_key, alias_kind PACKET_KEY_V1_STORAGE_TO_V2)
 * It never touches atlas_packets, Qdrant, Redis or Neo4j.
 *
 * Default / --rehearse: the real transaction body runs, is read back, then ROLLED BACK. Nothing persists.
 * --check: verify live admission preconditions without running INSERT.
 * --apply additionally needs ALL of:
 *   ATLAS_AUTHORIZE_PACKET_KEY_V2_ADMISSION_APPLY=1
 *   --root-sha256 <manifest root sha256>   operator pin; must equal the manifest directory name
 *   --applied-by <operator> --apply-receipt <real receipt id>
 *
 * Run from sveltekit-frontend/:
 *   npx tsx ../scripts/atlas/apply-packet-key-v2-admission-v1.mts --manifest .tmp/atlas/<run>/packet-key-v2-admission-v1/<sha>/root.json
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { isCanonicalGraphifyExecution, resolveGraphifyScopeRepositoryMappingV1 } from './lib/packet-key-v2-admission-v1.mjs';
import { assertAdmissionSourcesMatch, planAdmissionApply, verifyAdmissionManifest } from './lib/packet-key-v2-admission-apply-v1.mjs';
import { computePacketKeyV2 } from '../../sveltekit-frontend/src/lib/server/atlas/identity/packet-key-v2';

const args = process.argv.slice(2);
const arg = (name: string): string | null => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] ?? null : null; };
const APPLY = args.includes('--apply');
const CHECK = args.includes('--check');
if (CHECK && (APPLY || args.includes('--rehearse'))) throw new Error('ADMISSION_MODE_CONFLICT');
const AUTHORIZED = process.env.ATLAS_AUTHORIZE_PACKET_KEY_V2_ADMISSION_APPLY === '1';
const MODE = CHECK ? 'READ_ONLY_CHECK' : APPLY && AUTHORIZED ? 'APPLY' : 'REHEARSAL_ROLLED_BACK';
const BATCH = 500;

const manifestArg = arg('--manifest');
if (!manifestArg) throw new Error('MANIFEST_REQUIRED: pass --manifest <path to root.json>');
const manifestPath = path.resolve(REPO_ROOT, manifestArg);
const allowedRoots = [path.join(REPO_ROOT, '.tmp/atlas'), path.join(REPO_ROOT, 'docs/reports')];
if (!allowedRoots.some((allowed) => { const rel = path.relative(allowed, manifestPath); return !rel.startsWith('..') && !path.isAbsolute(rel); })) {
  throw new Error('MANIFEST_MUST_BE_UNDER_TMP_ATLAS_OR_DOCS_REPORTS');
}
if (path.basename(manifestPath) !== 'root.json') throw new Error('MANIFEST_MUST_BE_root.json');
if (APPLY && !AUTHORIZED) throw new Error('APPLY_NOT_AUTHORIZED: set ATLAS_AUTHORIZE_PACKET_KEY_V2_ADMISSION_APPLY=1 (this run would only rehearse)');
if (APPLY) {
  if (!arg('--applied-by') || !arg('--apply-receipt')) throw new Error('APPLY_PROVENANCE_REQUIRED: pass --applied-by <operator> and --apply-receipt <real receipt id>; this script never invents either');
  if (arg('--root-sha256') !== path.basename(path.dirname(manifestPath))) throw new Error('ROOT_SHA256_PIN_MISMATCH: --root-sha256 must equal the manifest directory name');
}

const manifestDir = path.dirname(manifestPath);
const root = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const shards: Record<string, unknown> = {};
for (const shard of root.shards ?? []) shards[shard.name] = JSON.parse(fs.readFileSync(path.join(manifestDir, shard.name), 'utf8'));
const verified = verifyAdmissionManifest({ root, rootDirName: path.basename(manifestDir), shards });
if (!verified.ok) throw new Error(`MANIFEST_VERIFICATION_FAILED:\n${verified.errors.join('\n')}`);

const report: Record<string, unknown> = {
  schema: 'atlas.packet-key-v2-admission-apply.v1', generatedAt: new Date().toISOString(), mode: MODE,
  manifest: path.relative(REPO_ROOT, manifestPath).replaceAll('\\', '/'), rootSha256: path.basename(manifestDir),
  repositoryScope: root.repositoryScope, executionId: root.executionId, workspaceRevision: root.workspaceRevision,
  entryCount: verified.entries.length, writesPerformed: false,
};

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv()), max: 2, application_name: 'apply-packet-key-v2-admission-v1' });
const chunk = <T,>(items: T[]): T[][] => { const out: T[][] = []; for (let i = 0; i < items.length; i += BATCH) out.push(items.slice(i, i + BATCH)); return out; };
const snapshot = async (client: Pick<pg.PoolClient, 'query'>, registryKeys: string[], aliasKeys: string[]) => {
  const registry = await client.query(`SELECT packet_key, repository_id::text, membership_repository_scope, source_ref, packet_kind
      FROM public.atlas_packet_identity_registry_v1 WHERE packet_key = ANY($1::text[]) ORDER BY packet_key`, [registryKeys]);
  const aliases = await client.query(`SELECT alias_key, canonical_packet_key, storage_packet_key, alias_kind, evidence_ref, evidence_digest
      FROM public.atlas_packet_identity_aliases_v1
      WHERE alias_key = ANY($1::text[]) OR canonical_packet_key = ANY($2::text[]) ORDER BY alias_key`, [aliasKeys, registryKeys]);
  return {
    registry: registry.rows, aliases: aliases.rows,
    digest: createHash('sha256').update(JSON.stringify([registry.rows, aliases.rows])).digest('hex'),
  };
};
let baseline: Awaited<ReturnType<typeof snapshot>>;
let expectedAfter: Awaited<ReturnType<typeof snapshot>>;
let registryKeys: string[] = [];
let aliasKeys: string[] = [];

try {
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query(CHECK ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN ISOLATION LEVEL SERIALIZABLE');
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '120s'");

    // 1. Preconditions, read from the live database inside the transaction.
    const mappings = (await client.query(
      `SELECT m.membership_repository_scope, m.repository_id::text, m.source_authority_repo_id, m.mapping_kind,
              r.source_authority_repo_id AS persisted_source_authority_repo_id, r.repository_kind,
              r.parent_repository_id::text
         FROM public.atlas_graphify_scope_repository_map_v1 m
         JOIN public.atlas_repository_identity r ON r.repository_id = m.repository_id
        WHERE m.membership_repository_scope = $1`,
      [root.repositoryScope],
    )).rows;
    const mapping = resolveGraphifyScopeRepositoryMappingV1(root.repositoryScope, mappings);
    if (!mapping.ok) throw new Error(mapping.code);
    const repositoryId = mapping.repositoryId;

    const execution = (await client.query(
      `SELECT e.status, e.canonical_authority, e.workspace_revision, a.execution_id::text AS owner_execution_id, a.authority_state
         FROM public.graphify_executions e
         LEFT JOIN public.graphify_execution_authority a ON a.workspace_id = e.workspace_id AND a.workspace_revision = e.workspace_revision
        WHERE e.execution_id = $1::uuid`,
      [root.executionId],
    )).rows[0];
    if (!execution || !isCanonicalGraphifyExecution(execution, root.workspaceRevision)
      || execution.owner_execution_id !== root.executionId || !['SELECTED', 'LEGACY_IMPORTED'].includes(execution.authority_state)) {
      throw new Error(`GRAPHIFY_EXECUTION_OWNER_NOT_PROVEN:${JSON.stringify(execution ?? null)}`);
    }

    // 2. Plan, re-deriving every key independently of the manifest.
    const plan = planAdmissionApply({
      entries: verified.entries, repositoryScope: root.repositoryScope, repositoryId, rootSha256: path.basename(manifestDir),
      deriveKey: (scope: string, sourceRef: string) => computePacketKeyV2({ repositoryScope: scope, sourceRef, packetKind: 'SOURCE_FILE' }),
    });
    if (plan.errors.length > 0) throw new Error(`PLAN_ERRORS:\n${plan.errors.slice(0, 50).join('\n')}`);
    const refs = verified.entries.map((entry: { canonicalSourceRef: string }) => entry.canonicalSourceRef);
    registryKeys = plan.registryRows.map(row => row.packet_key);
    aliasKeys = plan.aliasRows.map(row => row.alias_key);
    const membership = await client.query(`SELECT source_ref, repository_id, code_source_revision
      FROM public.graphify_execution_file_membership_v2
      WHERE execution_id = $1::uuid AND workspace_revision::text = $2 AND source_ref = ANY($3::text[])`,
    [root.executionId, root.workspaceRevision, refs]);
    const bindings = await client.query(`SELECT canonical_source_ref, source_revision, content_digest, binding_checksum
      FROM public.atlas_workspace_source_bindings
      WHERE repo_id = $1 AND workspace_revision = $2 AND canonical_source_ref = ANY($3::text[])`,
    [mappings[0].source_authority_repo_id, root.workspaceRevision, refs]);
    const packets = await client.query(`SELECT packet_key, source_ref, source_revision, workspace_revision_key
      FROM public.atlas_packets WHERE source_ref = ANY($1::text[]) OR packet_key = ANY($2::text[]) OR packet_key = ANY($3::text[])`,
    [refs, registryKeys, verified.entries.map((entry: { legacyCompatibilityKey?: { key?: string } }) => entry.legacyCompatibilityKey?.key).filter(Boolean)]);
    assertAdmissionSourcesMatch({
      root, entries: verified.entries, membershipRows: membership.rows, bindingRows: bindings.rows, packetRows: packets.rows,
    });
    baseline = await snapshot(client, registryKeys, aliasKeys);
    report.baseline = { registry: baseline.registry.length, aliases: baseline.aliases.length, sha256: baseline.digest };
    report.transaction = (await client.query(`SELECT current_database() AS database, current_user AS role,
      current_schema() AS schema, current_setting('search_path') AS search_path,
      current_setting('transaction_read_only') AS read_only, version()`)).rows[0];

    // 3. Conflicts with existing rows: identical rows are skipped, anything different aborts.
    const existingRegistry = new Map(baseline.registry.map(row => [row.packet_key, row]));
    const newRegistry = plan.registryRows.filter((row) => {
      const prior = existingRegistry.get(row.packet_key);
      if (!prior) return true;
      if (Object.entries(row).some(([field, value]) => prior[field] !== value)) {
        throw new Error(`REGISTRY_ROW_CONFLICT:${row.packet_key}`);
      }
      return false;
    });
    const existingAliasKeys = new Set<string>();
    const wantedAliases = new Map(plan.aliasRows.map(row => [row.alias_key, row]));
    for (const row of baseline.aliases) {
      const wanted = wantedAliases.get(row.alias_key);
      if (!wanted || Object.entries(wanted).some(([field, value]) => row[field] !== value)) {
        throw new Error(`ALIAS_ROW_CONFLICT:${row.alias_key}`);
      }
      existingAliasKeys.add(row.alias_key);
    }
    const newAliases = plan.aliasRows.filter((row) => !existingAliasKeys.has(row.alias_key));
    report.planned = { registry: plan.registryRows.length, aliases: plan.aliasRows.length };
    report.skippedAliases = { noStoragePacket: plan.skipped.noStoragePacket, storageIsCanonical: plan.skipped.storageIsCanonical, ambiguousStorage: plan.skipped.ambiguousStorage.length };

    if (!CHECK) {
      // The alias guard trigger re-checks source_ref equality per row.
      for (const rows of chunk(newRegistry)) {
        await client.query(
          `INSERT INTO public.atlas_packet_identity_registry_v1 (packet_key, repository_id, membership_repository_scope, source_ref, packet_kind)
           SELECT * FROM unnest($1::text[], $2::uuid[], $3::text[], $4::text[], $5::text[])`,
          [rows.map((r) => r.packet_key), rows.map((r) => r.repository_id), rows.map((r) => r.membership_repository_scope), rows.map((r) => r.source_ref), rows.map((r) => r.packet_kind)],
        );
      }
      for (const rows of chunk(newAliases)) {
        await client.query(
          `INSERT INTO public.atlas_packet_identity_aliases_v1 (alias_key, canonical_packet_key, storage_packet_key, alias_kind, evidence_ref, evidence_digest)
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])`,
          [rows.map((r) => r.alias_key), rows.map((r) => r.canonical_packet_key), rows.map((r) => r.storage_packet_key), rows.map((r) => r.alias_kind), rows.map((r) => r.evidence_ref), rows.map((r) => r.evidence_digest)],
        );
      }
      expectedAfter = await snapshot(client, registryKeys, aliasKeys);
      const registryByKey = new Map(expectedAfter.registry.map(row => [row.packet_key, row]));
      const aliasesByKey = new Map(expectedAfter.aliases.map(row => [row.alias_key, row]));
      if (expectedAfter.registry.length !== plan.registryRows.length ||
        expectedAfter.aliases.length !== plan.aliasRows.length ||
        plan.registryRows.some(row => Object.entries(row).some(([key, value]) => registryByKey.get(row.packet_key)?.[key] !== value)) ||
        plan.aliasRows.some(row => Object.entries(row).some(([key, value]) => aliasesByKey.get(row.alias_key)?.[key] !== value))) {
        throw new Error('ADMISSION_APPLY_EXACT_IDENTITY_MISMATCH');
      }
      Object.assign(report, {
        repositoryId,
        inserted: { registry: newRegistry.length, aliases: newAliases.length },
        alreadyPresent: { registry: plan.registryRows.length - newRegistry.length, aliases: existingAliasKeys.size },
        readbackInTransaction: { registry_rows: expectedAfter.registry.length, alias_rows: expectedAfter.aliases.length, sha256: expectedAfter.digest },
        readbackVerified: true,
      });
    }

    if (MODE === 'APPLY') {
      await client.query('COMMIT');
      committed = true;
      report.writesPerformed = true;
      report.appliedBy = arg('--applied-by');
      report.applyReceipt = arg('--apply-receipt');
    } else {
      await client.query('ROLLBACK');
    }
  } catch (error) {
    if (!committed) await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  // 6. Independent post-transaction check (fresh connection from the pool).
  const after = await snapshot(pool, registryKeys, aliasKeys);
  const target = APPLY ? expectedAfter! : baseline!;
  const matches = after.digest === target.digest;
  report.registryRowsForManifestAfter = after.registry.length;
  report.postcheckIdentity = { registry: after.registry.length, aliases: after.aliases.length, sha256: after.digest, expectedSha256: target.digest };
  report.postCheck = !matches ? 'POSTCHECK_IDENTITY_MISMATCH'
    : CHECK ? 'READ_ONLY_BASELINE_UNCHANGED' : APPLY ? 'COMMITTED_IDENTITIES_MATCH' : 'ROLLBACK_IDENTITIES_RESTORED';
  if (!matches) process.exitCode = 1;
} finally {
  await pool.end();
}

const outDir = path.join(REPO_ROOT, '.tmp/atlas');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, `packet-key-v2-admission-apply-${CHECK ? 'check' : APPLY ? 'apply' : 'rehearsal'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ mode: MODE, writesPerformed: report.writesPerformed, planned: report.planned, inserted: report.inserted, skippedAliases: (report.skippedAliases as { noStoragePacket: number; storageIsCanonical: number; ambiguousStorage: number }), readbackVerified: report.readbackVerified, postCheck: report.postCheck, report: path.relative(REPO_ROOT, outPath).replaceAll('\\', '/') }, null, 2));
