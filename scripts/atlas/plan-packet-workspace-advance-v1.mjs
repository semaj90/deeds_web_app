#!/usr/bin/env node
/**
 * Read-only plan for moving atlas_packets rows to the admitted workspace revision. There is no apply mode.
 * Usage: node scripts/atlas/plan-packet-workspace-advance-v1.mjs --workspace-revision=sha256:<64 hex> --out=.tmp/review/<new-name>.json
 * Also writes <new-name>.packets.ndjson: class, pre-image and target values for every packet that has a revision.
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadRepoEnv, REPO_ROOT, resolveDatabaseUrl } from './connection-config.mjs';
import { reconcileSelectedSourceManifestV1 } from './lib/source-selection-manifest-reconciliation-v1.mjs';
import {
  assertAdmittedTargetV1, assertClassTotalV1, classifyMemberCouplingV1, classifyMemberTextV1, classifyPacketAdvanceV1, duplicateValuesV1,
  idDigestV1, PACKET_ADVANCE_CLASSES_V1, PACKET_ADVANCE_REPO_ID_V1, parsePacketAdvanceArgsV1,
} from './lib/packet-workspace-advance-plan-v1.mjs';

const args = parsePacketAdvanceArgsV1(process.argv.slice(2));
const target = args.workspaceRevision;
const out = path.resolve(REPO_ROOT, args.out);
if (path.dirname(out) !== path.join(REPO_ROOT, '.tmp', 'review') || !out.endsWith('.json')) throw new Error('OUT_MUST_BE_A_JSON_FILE_IN_TMP_REVIEW');
const rowsPath = out.replace(/\.json$/, '.packets.ndjson');
for (const file of [out, rowsPath]) if (existsSync(file)) throw new Error(`OUTPUT_EXISTS:${file}`);

const report = (name) => JSON.parse(readFileSync(path.join(REPO_ROOT, 'docs/reports', name), 'utf8'));
const admission = report('workspace-revision-tournament-admission-v1.json');
const reconciliation = reconcileSelectedSourceManifestV1({ admission,
  selectionPlan: report('graphify-source-selection-plan-v1.json'),
  snapshot: report(`workspace-source-snapshots/${admission.snapshotRevision.slice(7)}.json`) });
const admitted = new Map(reconciliation.rows.map((r) => [r.sourceRef, r.sourceRevision]));

const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
let packets, bindings, members, identity, integrity;
const memberText = {};
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='120s'");
  identity = (await db.query("SELECT current_database() AS database, inet_server_port() AS port, current_setting('transaction_read_only') AS read_only, now()::text AS read_at")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_REQUIRED');
  const latest = (await db.query('SELECT workspace_revision FROM atlas_workspace_source_bindings WHERE repo_id = $1 ORDER BY observed_at DESC LIMIT 1', [PACKET_ADVANCE_REPO_ID_V1])).rows[0];
  assertAdmittedTargetV1({ requested: target, admission, reconciliationValid: reconciliation.valid, latestBoundRevision: latest?.workspace_revision });

  packets = (await db.query(`SELECT packet_key, source_ref, source_revision, workspace_revision_key, lineage_binding_checksum,
      lineage_producer_revision, content_hash, sha256, updated_at::text AS updated_at FROM atlas_packets`)).rows;
  const revisions = [...new Set([target, ...packets.map((p) => p.workspace_revision_key).filter(Boolean)])];
  bindings = new Map(revisions.map((r) => [r, new Map()]));
  for (const revision of revisions) {
    const { rows } = await db.query(`SELECT workspace_revision, canonical_source_ref, source_revision, content_digest, byte_length,
        producer_revision, binding_checksum FROM atlas_workspace_source_bindings WHERE repo_id = $1 AND workspace_revision = $2`, [PACKET_ADVANCE_REPO_ID_V1, revision]);
    for (const row of rows) bindings.get(revision).set(row.canonical_source_ref, row);
  }
  // `coupled` repeats the equality that the Go and TypeScript lineage readers require today.
  members = new Map((await db.query(`SELECT p.packet_key, count(*)::int AS members,
      count(*) FILTER (WHERE c.id IS NOT NULL AND l.revision_status = 'PROVEN' AND l.source_ref = p.source_ref AND l.source_revision = p.source_revision
        AND c.source_ref = p.source_ref AND c.source_revision = p.source_revision AND c.chunk_id = l.canonical_chunk_id
        AND c.workspace_revision = p.workspace_revision_key AND c.lineage_binding_checksum = p.lineage_binding_checksum)::int AS coupled,
      count(*) FILTER (WHERE c.id IS NULL)::int AS missing_chunk_rows
    FROM atlas_packets p JOIN atlas_packet_chunk_lineage l ON l.packet_key = p.packet_key
    LEFT JOIN codebase_chunk_index c ON c.id = l.chunk_row_id
    WHERE p.workspace_revision_key IS NOT NULL GROUP BY p.packet_key`)).rows.map((r) => [r.packet_key, r]));
  integrity = (await db.query(`SELECT conrelid::regclass::text AS referencing_table, conname, confdeltype AS on_delete, confupdtype AS on_update
    FROM pg_constraint WHERE confrelid = 'atlas_packets'::regclass AND contype = 'f' ORDER BY 1, 2`)).rows;
  integrity = { foreignKeysToPackets: integrity,
    triggers: (await db.query(`SELECT tgrelid::regclass::text AS table_name, tgname FROM pg_trigger
      WHERE tgrelid IN ('atlas_packets'::regclass, 'codebase_chunk_index'::regclass) AND NOT tgisinternal ORDER BY 1, 2`)).rows,
    indexes: (await db.query(`SELECT indrelid::regclass::text AS table_name, count(*)::int AS total,
      array_agg(indexrelid::regclass::text) FILTER (WHERE pg_get_indexdef(indexrelid) ~ 'workspace_revision_key|lineage_binding_checksum|\\(workspace_revision, source_ref') AS on_written_columns
      FROM pg_index WHERE indrelid IN ('atlas_packets'::regclass, 'codebase_chunk_index'::regclass) GROUP BY 1 ORDER BY 1`)).rows };
  const lower = (v) => v.toLowerCase();
  const targetBindings = bindings.get(target);
  const duplicateKeys = duplicateValuesV1(packets.map((p) => p.packet_key));
  const duplicateRefs = duplicateValuesV1(packets.map((p) => p.source_ref), lower);
  const duplicateBindings = duplicateValuesV1([...targetBindings.keys()], lower);
  for (const packet of packets) {
    const ref = packet.source_ref ?? '';
    packet.class = classifyPacketAdvanceV1({ packet, target: targetBindings.get(ref), historical: bindings.get(packet.workspace_revision_key)?.get(ref),
      admittedSourceRevision: admitted.get(ref), targetWorkspace: target,
      ambiguous: duplicateKeys.has(packet.packet_key) || duplicateRefs.has(lower(ref)) || duplicateBindings.has(lower(ref)) });
  }
  // Chunks move with their packet, so their text is checked against the admitted bytes in small batches.
  const withMembers = packets.filter((p) => p.class === 'MOVABLE' && members.get(p.packet_key)?.coupled > 0);
  for (let i = 0; i < withMembers.length; i += 200) {
    const batch = withMembers.slice(i, i + 200), files = new Map();
    for (const p of batch) {
      try {
        const bytes = readFileSync(path.join(REPO_ROOT, p.source_ref));
        const same = `sha256:${createHash('sha256').update(bytes).digest('hex')}` === p.source_revision;
        files.set(p.packet_key, same ? { sourceRef: p.source_ref, text: bytes.toString('utf8') } : null);
      } catch { files.set(p.packet_key, null); }
    }
    const { rows } = await db.query(`SELECT l.packet_key, c.content FROM atlas_packet_chunk_lineage l
      JOIN codebase_chunk_index c ON c.id = l.chunk_row_id WHERE l.packet_key = ANY($1::text[])`, [batch.map((p) => p.packet_key)]);
    for (const row of rows) {
      const file = files.get(row.packet_key);
      const state = file ? classifyMemberTextV1({ sourceRef: file.sourceRef, content: row.content, fileText: file.text }) : 'FILE_CHANGED_SINCE_ADMISSION';
      memberText[state] = (memberText[state] ?? 0) + 1;
      if (!['IN_FILE', 'DERIVED_JSON_SECTION'].includes(state)) members.get(row.packet_key).textUnverified = true;
    }
  }
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }

const targetBindings = bindings.get(target);
const ids = Object.fromEntries(PACKET_ADVANCE_CLASSES_V1.map((c) => [c, []]));
const noRevision = { pathIsBoundAtTarget: 0, pathIsNotBound: 0 }, noBoundFile = { inAdmittedSelection: 0, notInAdmittedSelection: 0 };
const coupling = {}, lines = [], movable = [];
for (const { class: klass, ...packet } of packets) {
  const ref = packet.source_ref ?? '';
  ids[klass].push(packet.packet_key ?? '');
  if (klass === 'NO_REVISION') noRevision[targetBindings.has(ref) ? 'pathIsBoundAtTarget' : 'pathIsNotBound']++;
  if (klass === 'NO_BOUND_FILE') noBoundFile[admitted.has(ref) ? 'inAdmittedSelection' : 'notInAdmittedSelection']++;
  if (klass === 'NO_REVISION') continue; // counted and digested; there is no pre-image to protect
  const m = members.get(packet.packet_key) ?? { members: 0, coupled: 0, missing_chunk_rows: 0 };
  const coupled = classifyMemberCouplingV1(m);
  const memberState = coupled === 'ALL_MEMBERS_MOVE_TOGETHER' && m.textUnverified ? 'REVIEW_MEMBER_TEXT' : coupled;
  if (klass === 'MOVABLE') {
    movable.push(packet);
    const c = coupling[memberState] ??= { packets: 0, memberRows: 0, coupledChunks: 0, missingChunkRows: 0, ids: [] };
    c.packets++; c.memberRows += m.members; c.coupledChunks += m.coupled; c.missingChunkRows += m.missing_chunk_rows; c.ids.push(packet.packet_key);
  }
  const t = targetBindings.get(ref);
  lines.push(JSON.stringify({ class: klass, memberState, members: m.members, coupledChunks: m.coupled, before: packet,
    target: klass === 'MOVABLE' ? { workspace_revision_key: target, lineage_binding_checksum: t.binding_checksum } : { source_revision: t?.source_revision ?? null } }));
}
const counts = Object.fromEntries(PACKET_ADVANCE_CLASSES_V1.map((c) => [c, ids[c].length]));
assertClassTotalV1(counts, packets.length);
for (const c of Object.values(coupling)) { c.idDigest = idDigestV1(c.ids); delete c.ids; }
lines.sort();
const rowsText = `${lines.join('\n')}\n`;
const plan = {
  schema: 'atlas.packet-workspace-advance-plan.v1', mode: 'READ_ONLY_PLAN', writesPerformed: false, canonicalAuthority: false, writeAuthorized: false,
  targetWorkspaceRevision: target, admission: { generatedAt: admission.generatedAt, snapshotRevision: admission.snapshotRevision, selectionChecksum: admission.sourceSelectionChecksum, checks: reconciliation.checks },
  database: identity, totalPackets: packets.length, boundFilesAtTarget: targetBindings.size, counts, classesSumToTotal: true,
  detail: { noRevision, noBoundFile }, movableCoupling: coupling, movableMemberText: memberText,
  digestRecipe: 'sha256 of values in byte order joined by \\n',
  idDigests: Object.fromEntries(PACKET_ADVANCE_CLASSES_V1.map((c) => [c, idDigestV1(ids[c])])),
  movablePreimageDigest: idDigestV1(movable.map((p) => [p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key, p.lineage_binding_checksum, p.lineage_producer_revision ?? ''].join('|'))),
  packetsFile: { path: path.relative(REPO_ROOT, rowsPath).replaceAll('\\', '/'), rows: lines.length, sha256: idDigestV1([rowsText]) },
  laterWrite: { atlas_packets: ['workspace_revision_key', 'lineage_binding_checksum', 'lineage_producer_revision', 'updated_at'],
    codebase_chunk_index: ['workspace_revision', 'lineage_binding_checksum', 'updated_at'], uniqueKeysTouched: [], ...integrity },
};
writeFileSync(rowsPath, rowsText, { flag: 'wx' });
writeFileSync(out, `${JSON.stringify(plan, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ out: args.out, totalPackets: plan.totalPackets, counts, detail: plan.detail, movableCoupling: coupling, movableMemberText: memberText, movableDigest: plan.idDigests.MOVABLE, preimageDigest: plan.movablePreimageDigest, packetsFile: plan.packetsFile, integrity: plan.laterWrite.indexes, writesPerformed: false }, null, 2));
