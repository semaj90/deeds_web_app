#!/usr/bin/env node
/**
 * Read-only plan for adding stored EG2 vectors to the paired turbo8 collections without re-embedding.
 * It has no apply mode and refuses unknown arguments. The cohort is recomputed from live data each run.
 * A chunk is planned only when its stored text occurs in its bound file (rules: lib/chunk-text-in-file-v1.mjs): byte for byte,
 * or after CRLF becomes LF with one unambiguous span. The second group is listed apart in <new-name>.normalized-text.ndjson.
 * Chunks refused for that reason are listed in <new-name>.text-excluded.ndjson.
 * <new-name>.go-lineage-point-ids.txt lists the subset with unique Go packet lineage.
 * Usage: node scripts/atlas/plan-eg2-turbo8-vector-reuse-v1.mjs --out=.tmp/review/<new-name>.json [--batch-size=128]
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadRepoEnv, REPO_ROOT, resolveDatabaseUrl } from './connection-config.mjs';
import { eg2Turbo8Mrl512RecipeRevisionV1, proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';
import { openBoundFileV1 } from './lib/chunk-text-in-file-v1.mjs';
import { fetchWithRetryV1, parseBatchSizeV1 } from './lib/qdrant-batch-recovery-v1.mjs';
import { reconcileSelectedSourceManifestV1 } from './lib/source-selection-manifest-reconciliation-v1.mjs';
import {
  assessServingV1, buildReusePayloadV1, classifyRebindPointV1, classifyReuseMetadataV1, EG2_TURBO8_TARGETS_V1, mrl512PrefixV1,
  planBatchesV1, qualifyReuseTextV1, sha256Hex, verifyReuseRowV1, verifyReuseTextV1,
} from './lib/eg2-turbo8-vector-reuse-plan-v1.mjs';

const started = Date.now();
const args = process.argv.slice(2);
const unknown = args.filter((a) => !/^--(out|batch-size)=/.test(a));
if (unknown.length) throw new Error(`UNKNOWN_ARGUMENT:${unknown.join(',')} (this command only plans)`);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const batchSize = parseBatchSizeV1(arg('batch-size'), 128);
const reviewDir = path.join(REPO_ROOT, '.tmp', 'review');
const out = path.resolve(REPO_ROOT, arg('out') ?? '');
if (path.dirname(out) !== reviewDir || !out.endsWith('.json')) throw new Error('OUT_MUST_BE_A_JSON_FILE_IN_TMP_REVIEW');
const idsPath = out.replace(/\.json$/, '.point-ids.txt');
const goLineageIdsPath = out.replace(/\.json$/, '.go-lineage-point-ids.txt');
const textExcludedPath = out.replace(/\.json$/, '.text-excluded.ndjson');
const normalizedPath = out.replace(/\.json$/, '.normalized-text.ndjson');
for (const file of [out, idsPath, goLineageIdsPath, textExcludedPath, normalizedPath]) if (existsSync(file)) throw new Error(`OUTPUT_EXISTS:${file}`);

const env = loadRepoEnv();
const qdrant = (env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/+$/, '');
const { Client } = createRequire(path.join(REPO_ROOT, 'sveltekit-frontend/package.json'))('pg');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const tally = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };

// 1. Today's admitted workspace.
const report = (name) => path.join(REPO_ROOT, 'docs/reports', name);
const admission = readJson(report('workspace-revision-tournament-admission-v1.json'));
const selection = readJson(report('graphify-source-selection-plan-v1.json'));
const snapshot = readJson(report(`workspace-source-snapshots/${admission.snapshotRevision.slice(7)}.json`));
const reconciliation = reconcileSelectedSourceManifestV1({ admission, selectionPlan: selection, snapshot });
if (!reconciliation.valid) throw new Error(`ADMITTED_SNAPSHOT_NOT_RECONCILED:${JSON.stringify(reconciliation.checks)}`);
const { workspaceRevision, workspaceId } = admission;
const today = new Map(reconciliation.rows.map((r) => [r.sourceRef, r.sourceRevision]));

// 2. Points already in each collection.
async function readCollection({ collection, dimensions }) {
  const info = (await (await fetchWithRetryV1(`${qdrant}/collections/${collection}`, {}, { replaySafe: true })).json()).result;
  const config = info.config.params.vectors.content;
  if (config?.size !== dimensions || config.distance !== 'Cosine' || config.datatype !== 'turbo8') throw new Error(`VECTOR_CONFIG_MISMATCH:${collection}`);
  const points = new Map();
  let offset, idDiffers = 0;
  do {
    const response = await fetchWithRetryV1(`${qdrant}/collections/${collection}/points/scroll`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 10000, offset, with_vector: false, with_payload: ['pg_id', 'workspace_id', 'workspace_revision', 'projection_revision', 'representation_id', 'model_revision', 'input_sha256', 'content_hash', 'source_ref', 'source_revision'] }),
    }, { replaySafe: true });
    const { result } = await response.json();
    for (const p of result.points) { if (p.id !== p.payload.pg_id) idDiffers++; points.set(p.id, p.payload); }
    offset = result.next_page_offset;
  } while (offset);
  // One fully stamped point gives the field list that new payloads must match.
  const sample = await (await fetchWithRetryV1(`${qdrant}/collections/${collection}/points/scroll`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ limit: 1, with_payload: true, filter: { must: [{ key: 'is_current', match: { value: true } }] } }),
  }, { replaySafe: true })).json();
  return { collection, pointsCount: info.points_count, status: info.status, points, idDiffers, fields: Object.keys(sample.result.points[0]?.payload ?? {}).sort() };
}
const collections = await Promise.all(EG2_TURBO8_TARGETS_V1.map(readCollection));
const [full, mrl] = collections;
const pairMismatch = [...full.points.keys()].filter((id) => !mrl.points.has(id)).length + [...mrl.points.keys()].filter((id) => !full.points.has(id)).length;

// 3. Stored vectors, inside one read-only snapshot of the database.
const db = new Client({ connectionString: resolveDatabaseUrl(env) });
const readers = [1, 2, 3].map(() => new Client({ connectionString: resolveDatabaseUrl(env) }));
await Promise.all([db, ...readers].map((c) => c.connect()));
let result;
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='60s'");
  const identity = (await db.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.read_only !== 'on') throw new Error('READ_ONLY_TRANSACTION_REQUIRED');
  // The page readers share this exact database snapshot.
  const shared = (await db.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
  if (!/^[0-9A-F-]+$/i.test(shared)) throw new Error('SNAPSHOT_ID_INVALID');
  for (const reader of readers) {
    await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await reader.query(`SET TRANSACTION SNAPSHOT '${shared}'`);
    await reader.query("SET LOCAL statement_timeout='60s'");
  }
  const registry = (await db.query('SELECT * FROM atlas_representations WHERE representation_id = ANY($1)', [EG2_TURBO8_TARGETS_V1.map((t) => t.representationId)])).rows;
  const representationRevision = Object.fromEntries(EG2_TURBO8_TARGETS_V1.map((t) =>
    [t.collection, proposeEg2RegistryRepresentationRevisionV1(registry.find((r) => r.representation_id === t.representationId))]));
  const mappings = (await db.query('SELECT collection_name, vector_name, workspace_revision, verification_status FROM atlas_qdrant_collection_mappings WHERE collection_name = ANY($1)', [EG2_TURBO8_TARGETS_V1.map((t) => t.collection)])).rows;

  const metadata = (await db.query(`
    SELECT e.source_id::text AS id, e.model_revision, e.relative_path, e.content_hash AS embedding_content_hash, e.input_sha256,
           e.input_truncated, e.embedding_fp32 IS NOT NULL AS has_fp32, c.source_ref, c.source_revision, c.content_hash,
           b.canonical_source_ref IS NOT NULL AS bound_today,
           b.canonical_source_ref IS NOT NULL AND coalesce(g.n = 1 AND g.packet_key <> '', false) AS go_lineage_qualified
    FROM codebase_chunk_eg2_embeddings e
    JOIN codebase_chunk_index c ON c.id = e.source_id
    LEFT JOIN atlas_workspace_source_bindings b ON b.repo_id = 'deeds-web-app' AND b.workspace_revision = $2
      AND b.canonical_source_ref = c.source_ref AND b.source_revision = c.source_revision
    LEFT JOIN (
      -- Match canonicalChunkLineageSQLByID's grouping before checking for one result.
      -- Apart from packet key and membership status, its other grouping fields
      -- are fixed by the chunk row and the exact source and revision predicates.
      SELECT c2.id, count(DISTINCT (l.packet_key, l.membership_status))::int AS n, min(l.packet_key) AS packet_key
      FROM codebase_chunk_index c2
      JOIN atlas_packet_chunk_lineage l ON l.chunk_row_id = c2.id AND l.revision_status = 'PROVEN'
        AND l.source_revision = c2.source_revision AND l.source_ref = c2.source_ref AND l.canonical_chunk_id = c2.chunk_id
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER', 'EXACT_MULTI_MEMBER') AND coalesce(l.lineage_producer_revision, '') <> ''
      JOIN atlas_packets p ON p.packet_key = l.packet_key AND p.source_ref = l.source_ref AND p.source_revision = l.source_revision
        AND p.workspace_revision_key = c2.workspace_revision AND p.lineage_binding_checksum = c2.lineage_binding_checksum
      WHERE coalesce(c2.chunk_id, '') <> ''
      GROUP BY c2.id
    ) g ON g.id = c.id
    WHERE e.representation_id = $1`, [EG2_TURBO8_TARGETS_V1[0].representationId, workspaceRevision])).rows;
  if (new Set(metadata.map((r) => r.id)).size !== metadata.length) throw new Error('MULTIPLE_MODEL_REVISIONS_PER_CHUNK');

  const excluded = {}, existing = { alreadyAtTodaysRevision: 0, needTodaysRevision: 0, needTodaysRevisionWithoutProjectionStamp: 0, notReusableToday: {} };
  const eligible = [], byId = new Map(metadata.map((r) => [r.id, r]));
  // Points without a workspace_id can never pass a workspace-scoped search. Some need only new metadata.
  const unscoped = { points: 0, excludedByReason: {}, candidates: [] };
  let restampReturnable = 0;
  for (const row of metadata) {
    const reason = classifyReuseMetadataV1(row, today);
    const point = full.points.get(row.id);
    if (point && !point.workspace_id) {
      unscoped.points++;
      const identity = reason !== 'ELIGIBLE' ? reason
        : EG2_TURBO8_TARGETS_V1.map((t, i) => classifyRebindPointV1(collections[i].points.get(row.id) ?? {}, row, t)).find((r) => r !== 'IDENTITY_MATCHES') ?? 'ELIGIBLE';
      if (identity === 'ELIGIBLE') unscoped.candidates.push(row.id); else tally(unscoped.excludedByReason, identity);
    }
    if (point && reason === 'ELIGIBLE' && row.go_lineage_qualified) restampReturnable++;
    if (!point) { if (reason === 'ELIGIBLE') eligible.push(row.id); else tally(excluded, reason); continue; }
    if (reason !== 'ELIGIBLE') tally(existing.notReusableToday, reason);
    else if (point.workspace_revision === workspaceRevision) existing.alreadyAtTodaysRevision++;
    else { existing.needTodaysRevision++; if (!point.projection_revision) existing.needTodaysRevisionWithoutProjectionStamp++; }
  }

  // 4. Recompute every input hash, vector check and payload for the eligible rows.
  eligible.sort();
  const ready = [], models = {}, payloadSha = Object.fromEntries(collections.map((c) => [c.collection, []]));
  const fieldDiffs = new Set();
  let minNorm = Infinity, maxNorm = 0, textBytes = 0;
  const readPages = async (ids, onRow) => {
    const pages = [];
    for (let i = 0; i < ids.length; i += 1000) pages.push(ids.slice(i, i + 1000));
    const done = new Array(pages.length);
    let next = 0;
    await Promise.all(readers.map(async (reader) => {
      while (next < pages.length) {
        const n = next++;
        const { rows } = await reader.query(`
      SELECT e.source_id::text AS id, e.representation_id, e.model_revision, e.relative_path, e.language, e.domain, e.input_sha256,
             e.input_truncated, e.embedding_fp32::text AS embedding_text, c.symbol, c.source_ref, c.source_revision, c.content_hash, c.content,
             $3::text AS workspace_revision
      FROM codebase_chunk_eg2_embeddings e JOIN codebase_chunk_index c ON c.id = e.source_id
      WHERE e.representation_id = $1 AND e.source_id = ANY($2::uuid[]) ORDER BY e.source_id`,
        [EG2_TURBO8_TARGETS_V1[0].representationId, pages[n], workspaceRevision]);
        done[n] = rows.map(onRow);
      }
    }));
    return done.flat();
  };
  const boundFiles = new Map();
  const boundFile = (row) => {
    if (!boundFiles.has(row.source_ref)) {
      let bytes = null;
      try { bytes = readFileSync(path.join(REPO_ROOT, row.source_ref)); } catch { /* reported as FILE_UNREADABLE */ }
      boundFiles.set(row.source_ref, openBoundFileV1(bytes, today.get(row.source_ref)));
    }
    return boundFiles.get(row.source_ref);
  };
  const text = { checked: 0, exact: 0, normalizedLineEndings: 0, refusedByReason: {} }, textExcluded = [], normalized = [];
  const checked = await readPages(eligible, (row) => {
      const failure = verifyReuseRowV1(row);
      if (failure) { tally(excluded, failure); return null; }
      text.checked++;
      const { refused, match, span } = qualifyReuseTextV1(row, boundFile(row));
      if (refused) { tally(excluded, refused); tally(text.refusedByReason, refused); textExcluded.push({ id: row.id, reason: refused, source_ref: row.source_ref }); return null; }
      if (match === 'EXACT') text.exact++;
      else { text.normalizedLineEndings++; normalized.push({ id: row.id, match, source_ref: row.source_ref, source_revision: row.source_revision, ...span }); }
      const vector = JSON.parse(row.embedding_text);
      const norm = Math.sqrt(vector.reduce((s, v) => s + v * v, 0));
      minNorm = Math.min(minNorm, norm); maxNorm = Math.max(maxNorm, norm);
      mrl512PrefixV1(vector);
      const digests = [];
      for (const target of EG2_TURBO8_TARGETS_V1) {
        const payload = buildReusePayloadV1(row, target, { workspaceId, workspaceRevision, representationRevision: representationRevision[target.collection] });
        const live = collections.find((c) => c.collection === target.collection).fields;
        const keys = Object.keys(payload);
        for (const k of keys) if (!live.includes(k)) fieldDiffs.add(`${target.collection}:extra:${k}`);
        for (const k of live) if (!keys.includes(k)) fieldDiffs.add(`${target.collection}:missing:${k}`);
        digests.push(sha256Hex(JSON.stringify(payload)));
        if (target.dimensions === 768) textBytes += Buffer.byteLength(payload.code_text);
      }
      tally(models, row.model_revision);
      return { id: row.id, digests };
  });
  for (const item of checked) if (item) {
    ready.push(item.id);
    EG2_TURBO8_TARGETS_V1.forEach((t, i) => payloadSha[t.collection].push(item.digests[i]));
  }
  if (ready.some((id, i) => i && ready[i - 1] >= id)) throw new Error('PLAN_ORDER_NOT_DETERMINISTIC');

  // 5. Rebind group: verify rows in full, then compare a fixed sample of stored vectors with FP32.
  unscoped.candidates.sort();
  const sample = new Set([...unscoped.candidates].sort((a, b) => sha256Hex(a).localeCompare(sha256Hex(b))).slice(0, 500));
  const sampleVectors = new Map(), rebind = [];
  for (const item of await readPages(unscoped.candidates, (row) => {
    const failure = verifyReuseRowV1(row) ?? verifyReuseTextV1(row, boundFile(row));
    if (failure) { tally(unscoped.excludedByReason, failure); return null; }
    if (sample.has(row.id)) sampleVectors.set(row.id, JSON.parse(row.embedding_text));
    return row.id;
  })) if (item) rebind.push(item);
  const vectorSample = [];
  for (const target of EG2_TURBO8_TARGETS_V1) {
    const { result: points } = await (await fetchWithRetryV1(`${qdrant}/collections/${target.collection}/points`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [...sampleVectors.keys()], with_payload: false, with_vector: ['content'] }),
    }, { replaySafe: true })).json();
    const cosines = points.map((p) => {
      const a = p.vector.content, b = sampleVectors.get(p.id).slice(0, target.dimensions);
      let ab = 0, aa = 0, bb = 0;
      for (let i = 0; i < b.length; i++) { ab += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
      return ab / Math.sqrt(aa * bb);
    });
    vectorSample.push({ collection: target.collection, compared: cosines.length, minCosine: cosines.length ? Math.min(...cosines) : null, meanCosine: cosines.length ? cosines.reduce((a, b) => a + b, 0) / cosines.length : null });
  }
  normalized.sort((a, b) => (a.id < b.id ? -1 : 1));
  const goLineageIds = (ids) => ids.filter((id) => byId.get(id).go_lineage_qualified);
  const readyWithGoLineage = goLineageIds(ready);
  const goLineageIdList = readyWithGoLineage.join('\n');
  const missingTotal = metadata.filter((r) => !full.points.has(r.id)).length;
  const excludedTotal = Object.values(excluded).reduce((a, b) => a + b, 0);
  const addBlockers = [
    ...(pairMismatch ? [`COLLECTION_PAIR_POINT_IDS_DIFFER:${pairMismatch}`] : []),
    ...(full.idDiffers + mrl.idDiffers ? ['EXISTING_POINT_ID_DIFFERS_FROM_PG_ID'] : []),
    ...(fieldDiffs.size ? ['PAYLOAD_FIELDS_DIFFER_FROM_LIVE_POINTS'] : []),
    ...(ready.length + excludedTotal !== missingTotal ? ['COUNTS_DO_NOT_ADD_UP'] : []),
    ...(text.checked !== ready.length + textExcluded.length || ready.length !== text.exact + normalized.length ? ['TEXT_CHECK_COUNTS_DO_NOT_ADD_UP'] : []),
    ...(ready.some((id) => mrl.points.has(id)) ? ['PLANNED_POINT_ALREADY_IN_MRL512'] : []),
  ];
  result = {
    schema: 'atlas.eg2-turbo8-vector-reuse-plan.v1', generatedAt: new Date().toISOString(), mode: 'READ_ONLY_PLAN',
    writesPerformed: false, writeAuthorized: false, canonicalAuthority: false, identity,
    workspace: { workspaceId, workspaceRevision, snapshotRevision: admission.snapshotRevision, selectedSources: today.size },
    counts: { storedVectors: metadata.length, inQdrant: metadata.length - missingTotal, missingFromQdrant: missingTotal, planned: ready.length, excluded: excludedTotal },
    excludedByReason: excluded, textInFile: { ...text, normalizedIdsSha256: sha256Hex(normalized.map((r) => r.id).join('\n')), normalizedFile: path.relative(REPO_ROOT, normalizedPath).replaceAll('\\', '/'), refusedFile: path.relative(REPO_ROOT, textExcludedPath).replaceAll('\\', '/') }, plannedModelRevisions: models, plannedNormRange: ready.length ? [minNorm, maxNorm] : null,
    goSearch: {
      rule: 'One grouped Go packet lineage match and one exact workspace source binding. Paired projection registration and point readback remain required.',
      plannedReturnable: readyWithGoLineage.length, plannedNotReturnable: ready.length - readyWithGoLineage.length,
      lineageQualifiedPointIdsFile: path.relative(REPO_ROOT, goLineageIdsPath).replaceAll('\\', '/'),
      lineageQualifiedPointIdsSha256: sha256Hex(goLineageIdList),
      existingEligibleReturnable: restampReturnable,
    },
    unscopedPoints: {
      points: unscoped.points, qualifyForMetadataRebind: rebind.length, excludedByReason: unscoped.excludedByReason,
      goReturnableAfterRebind: goLineageIds(rebind).length, pointIdsSha256: sha256Hex(rebind.join('\n')), vectorSample,
      note: 'The writer that created these points read the half-precision column. Claiming FP32 input for them needs an explicit decision or a vector upload.',
    },
    projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1(),
    collections: collections.map(({ points, ...c }) => ({ ...c, scanned: points.size, representationRevision: representationRevision[c.collection], payloadsSha256: sha256Hex(payloadSha[c.collection].join('\n')) })),
    payloadFieldDifferences: [...fieldDiffs], codeTextBytesPerCollection: textBytes,
    batches: { batchSize, perCollection: Math.ceil(ready.length / batchSize), list: planBatchesV1(ready, batchSize) },
    rollback: {
      method: 'Remove exactly the listed point IDs from both collections. All of them were absent when this plan was made.',
      pointIdsFile: path.relative(REPO_ROOT, idsPath).replaceAll('\\', '/'), pointIds: ready.length, pointIdsSha256: sha256Hex(ready.join('\n')),
    },
    addBlockers,
    serving: { mappings, existingPoints: existing, blockers: assessServingV1({ mappings, workspaceRevision, restampPoints: existing.needTodaysRevision }) },
    status: addBlockers.length ? 'BLOCKED' : 'PLAN_READY_NEEDS_WRITE_APPROVAL',
  };
  mkdirSync(reviewDir, { recursive: true });
  textExcluded.sort((a, b) => (a.id < b.id ? -1 : 1));
  writeFileSync(normalizedPath, normalized.map((r) => `${JSON.stringify(r)}\n`).join(''), { flag: 'wx' });
  writeFileSync(textExcludedPath, textExcluded.map((r) => `${JSON.stringify(r)}\n`).join(''), { flag: 'wx' });
  writeFileSync(idsPath, ready.join('\n'), { flag: 'wx' });
  writeFileSync(goLineageIdsPath, goLineageIdList, { flag: 'wx' });
} finally {
  await Promise.all([...readers, db].map(async (c) => { await c.query('ROLLBACK').catch(() => {}); await c.end(); }));
}
result.elapsedSeconds = Math.round((Date.now() - started) / 100) / 10;
writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
const { batches, ...summary } = result;
console.log(JSON.stringify({ ...summary, batches: { batchSize, perCollection: batches.perCollection } }, null, 2));
if (result.addBlockers.length) process.exitCode = 1;
