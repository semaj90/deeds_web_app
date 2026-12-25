/**
 * Unpromoted state for daily Graphify output (parent-atlas-projection-admission-gate-split, task 2.1a).
 *
 * A daily step run with --stage records the changes it would make in
 * `.tmp/atlas/daily-staged/<runId>/<step>.ndjson` plus `<step>.manifest.json`. Both are exclusive-create.
 * The manifest is written last, so a step without one is incomplete and can never be promoted.
 * Nothing here writes to PostgreSQL or Qdrant. `promote-daily-staged-output-v1.mjs` is the only promoter.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { stableStringify } from './stable-json.mjs';

export const STAGED_MANIFEST_SCHEMA = 'atlas.daily-staged-output-manifest.v1';
export const ADMISSION_RECEIPT_PATH = 'docs/reports/workspace-revision-tournament-admission-v1.json';
export const QDRANT_PROMOTION_STAMP = 'payload_backfilled_at';

/** Promotion order. The feature map is derived from Qdrant payloads, so it comes last. */
export const STAGED_STEPS = Object.freeze({
  'ast-treesitter-facts': Object.freeze({ store: 'postgres', table: 'codebase_chunk_index' }),
  'qdrant-tag-mirror': Object.freeze({ store: 'qdrant' }),
  'atlas-feature-map': Object.freeze({ store: 'postgres', table: 'atlas_feature_map' }),
});

/** Which representation each Qdrant collection holds. A collection that is not listed is never promoted. */
export const COLLECTION_REPRESENTATIONS = Object.freeze({
  codebase_chunks_768: 'semantic_768',
  codebase_chunks_768_v2: 'semantic_768',
  codebase_chunks_eg2_768_turbo8: 'semantic_768_eg2_trt_rtx_v1',
  codebase_chunks_eg2_mrl512_turbo8: 'semantic_768_eg2_trt_rtx_v1_mrl512',
});

/** Collections a staged step was read from or will write to. The AST step uses none. */
export function stagedCollectionsV1({ step, target, input }) {
  if (step === 'qdrant-tag-mirror') return Object.keys(target.collections ?? {});
  if (step === 'atlas-feature-map') return [input?.collection ?? 'NO_COLLECTION'];
  return [];
}

const REVISION = /^sha256:[0-9a-f]{64}$/;
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const sha256 = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
export const sameValue = (a, b) => stableStringify(a ?? null) === stableStringify(b ?? null);

export function defaultStagedRoot(repoRoot) {
  return path.join(repoRoot, '.tmp', 'atlas', 'daily-staged');
}

export function runDirectory(stagedRoot, runId) {
  if (!RUN_ID.test(String(runId ?? '')) || String(runId).includes('..')) throw new Error('STAGED_RUN_ID_INVALID');
  return path.join(stagedRoot, runId);
}

/** --run-id=<id>, then ATLAS_DAILY_RUN_ID, then a new id. */
export function resolveRunId(argv, env, now = new Date()) {
  const flag = argv.find((arg) => arg.startsWith('--run-id='))?.slice('--run-id='.length);
  return flag ?? env.ATLAS_DAILY_RUN_ID
    ?? `daily-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${randomBytes(3).toString('hex')}`;
}

export function assertStageModeExclusive(argv) {
  const clash = ['--apply', '--dry-run'].filter((flag) => argv.includes(flag));
  if (clash.length) throw new Error(`STAGE_MODE_EXCLUSIVE:${clash.join(',')}`);
}

export function readAdmittedRevisionV1(repoRoot) {
  const file = path.join(repoRoot, ADMISSION_RECEIPT_PATH);
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (receipt.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || receipt.authority !== true
    || !REVISION.test(receipt.workspaceRevision ?? '')) throw new Error('STAGED_WORKSPACE_REVISION_NOT_ADMITTED');
  return {
    workspaceRevision: receipt.workspaceRevision, admittedAt: receipt.generatedAt,
    snapshotPath: receipt.manifestPath, snapshotSha256: receipt.manifestSha256,
  };
}

/** Repository-relative path -> source revision, from the admitted snapshot after its own digest is checked. */
export function loadAdmittedSourceRevisionsV1(admitted) {
  const bytes = fs.readFileSync(admitted.snapshotPath);
  if (sha256(bytes) !== admitted.snapshotSha256) throw new Error('ADMITTED_SNAPSHOT_DIGEST_MISMATCH');
  return new Map(JSON.parse(bytes.toString('utf8')).sources.map((source) => [source.sourceRef, source.sourceRevision]));
}

export function createStagedStepWriterV1({ stagedRoot, runId, step, workspaceRevision, admittedAt = null, now = () => new Date() }) {
  if (!Object.hasOwn(STAGED_STEPS, step)) throw new Error(`STAGED_STEP_UNKNOWN:${step}`);
  if (!REVISION.test(workspaceRevision ?? '')) throw new Error('STAGED_WORKSPACE_REVISION_REQUIRED');
  const directory = runDirectory(stagedRoot, runId);
  fs.mkdirSync(directory, { recursive: true });
  const dataFile = path.join(directory, `${step}.ndjson`);
  const fd = fs.openSync(dataFile, 'wx');
  const hash = createHash('sha256');
  const keys = new Set();
  let byteLength = 0;
  let open = true;
  const close = () => { if (open) { fs.closeSync(fd); open = false; } };
  return {
    dataFile,
    get rowCount() { return keys.size; },
    append({ key, preImage, newValue, evidence }) {
      const id = stableStringify(key);
      if (keys.has(id)) throw new Error(`STAGED_DUPLICATE_KEY:${id}`);
      const line = Buffer.from(`${stableStringify({ key, preImage: preImage ?? null, newValue, ...(evidence ? { evidence } : {}) })}\n`);
      fs.writeSync(fd, line);
      hash.update(line);
      keys.add(id);
      byteLength += line.length;
    },
    /** Close without a manifest. The step stays incomplete. */
    abandon: close,
    finish({ target, input, scope = {}, counts = {} }) {
      close();
      const body = {
        schema: STAGED_MANIFEST_SCHEMA, runId, step, state: 'UNPROMOTED',
        stagedAt: now().toISOString(), workspaceRevision, admittedAt,
        target: { ...STAGED_STEPS[step], ...target }, input, scope, counts,
        dataFile: `${step}.ndjson`, rowCount: keys.size, byteLength, sha256: `sha256:${hash.digest('hex')}`,
        liveWritesPerformed: false, canonicalAuthority: false,
      };
      const manifest = { ...body, manifestChecksum: sha256(stableStringify(body)) };
      fs.writeFileSync(path.join(directory, `${step}.manifest.json`), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
      return manifest;
    },
  };
}

export function loadStagedManifestV1({ stagedRoot, runId, step }) {
  const directory = runDirectory(stagedRoot, runId);
  const file = path.join(directory, `${step}.manifest.json`);
  if (!fs.existsSync(file)) throw new Error(`STAGED_STEP_INCOMPLETE:${step}`);
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { manifestChecksum, ...body } = manifest;
  if (sha256(stableStringify(body)) !== manifestChecksum) throw new Error(`STAGED_MANIFEST_DIGEST_MISMATCH:${step}`);
  const expected = STAGED_STEPS[step];
  if (body.schema !== STAGED_MANIFEST_SCHEMA || body.runId !== runId || body.step !== step || body.dataFile !== `${step}.ndjson`
    || body.target?.store !== expected.store || body.target?.table !== expected.table) throw new Error(`STAGED_MANIFEST_IDENTITY_MISMATCH:${step}`);
  return { manifest, dataPath: path.join(directory, body.dataFile) };
}

/**
 * Yield staged rows in batches. The digest, byte length, row count and key uniqueness are checked at the
 * end of the file, so a caller must not commit until the iteration has finished without throwing.
 */
export async function* readStagedBatchesV1({ manifest, dataPath }, batchSize = 200) {
  const hash = createHash('sha256');
  const keys = new Set();
  let byteLength = 0;
  let rest = [];
  let batch = [];
  const parse = (line) => {
    let row;
    try { row = JSON.parse(line.toString('utf8')); } catch { throw new Error(`STAGED_DATA_DIGEST_MISMATCH:${manifest.step}`); }
    const id = stableStringify(row.key);
    if (keys.has(id)) throw new Error(`STAGED_DUPLICATE_KEY:${id}`);
    keys.add(id);
    return { ...row, id };
  };
  for await (const chunk of fs.createReadStream(dataPath)) {
    hash.update(chunk);
    byteLength += chunk.length;
    let start = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
      batch.push(parse(Buffer.concat([...rest, chunk.subarray(start, end)])));
      rest = [];
      start = end + 1;
      if (batch.length === batchSize) { yield batch; batch = []; }
    }
    if (start < chunk.length) rest.push(chunk.subarray(start));
  }
  if (rest.length || byteLength !== manifest.byteLength || keys.size !== manifest.rowCount
    || `sha256:${hash.digest('hex')}` !== manifest.sha256) throw new Error(`STAGED_DATA_DIGEST_MISMATCH:${manifest.step}`);
  if (batch.length) yield batch;
}

// ── PostgreSQL ────────────────────────────────────────────────────────────────

export const POSTGRES_IDENTITY_SQL = `SELECT current_database() AS database, system_identifier::text AS system_identifier FROM pg_control_system()`;

export async function readPostgresIdentityV1(client) {
  const { rows: [row] } = await client.query(POSTGRES_IDENTITY_SQL);
  return { database: row.database, systemIdentifier: row.system_identifier };
}

/** SQL per target table. `read` returns the pre-image shape; `write` takes the staged new values as one JSON array. */
export const POSTGRES_TARGETS = Object.freeze({
  codebase_chunk_index: {
    keyColumn: 'id',
    read: `SELECT id::text AS id, source_ref, relative_path, language, line_start, line_end, content_hash,
             ast_symbols, ast_imports, ast_exports, (ast_facts_at AT TIME ZONE 'UTC')::text AS ast_facts_at
           FROM codebase_chunk_index WHERE id = ANY($1::uuid[]) ORDER BY id`,
    update: `UPDATE codebase_chunk_index AS t SET
               ast_symbols = s.ast_symbols, ast_imports = s.ast_imports, ast_exports = s.ast_exports,
               ast_facts_at = now(), updated_at = now()
             FROM jsonb_to_recordset($1::jsonb) AS s(id uuid, ast_symbols jsonb, ast_imports text[], ast_exports text[])
             WHERE t.id = s.id`,
    insert: null,
  },
  atlas_feature_map: {
    keyColumn: 'normalized_path',
    read: `SELECT normalized_path, source_ref, feature_id, related_feature_ids, cluster_id, centroid_id,
             som_cluster, qdrant_point_id, lane_ids, packet_id
           FROM atlas_feature_map WHERE normalized_path = ANY($1::text[]) ORDER BY normalized_path`,
    update: `UPDATE atlas_feature_map AS t SET
               source_ref = s.source_ref, feature_id = s.feature_id, related_feature_ids = s.related_feature_ids,
               cluster_id = s.cluster_id, centroid_id = s.centroid_id, som_cluster = s.som_cluster,
               qdrant_point_id = s.qdrant_point_id, lane_ids = s.lane_ids, packet_id = s.packet_id, indexed_at = now()
             FROM jsonb_to_recordset($1::jsonb) AS s(normalized_path text, source_ref text, feature_id text,
               related_feature_ids jsonb, cluster_id text, centroid_id text, som_cluster text, qdrant_point_id text,
               lane_ids text[], packet_id text)
             WHERE t.normalized_path = s.normalized_path`,
    insert: `INSERT INTO atlas_feature_map (normalized_path, source_ref, feature_id, related_feature_ids,
               cluster_id, centroid_id, som_cluster, qdrant_point_id, lane_ids, packet_id, indexed_at)
             SELECT s.normalized_path, s.source_ref, s.feature_id, s.related_feature_ids, s.cluster_id, s.centroid_id,
               s.som_cluster, s.qdrant_point_id, s.lane_ids, s.packet_id, now()
             FROM jsonb_to_recordset($1::jsonb) AS s(normalized_path text, source_ref text, feature_id text,
               related_feature_ids jsonb, cluster_id text, centroid_id text, som_cluster text, qdrant_point_id text,
               lane_ids text[], packet_id text)
             ON CONFLICT (normalized_path) DO NOTHING`,
  },
});

/** Map of stableStringify(key) -> current state without its key column. Absent rows are absent from the map. */
export async function readPostgresStatesV1(client, table, keys, { lock = false } = {}) {
  const target = POSTGRES_TARGETS[table];
  const { rows } = await client.query(`${target.read}${lock ? ' FOR UPDATE' : ''}`, [keys.map((key) => key[target.keyColumn])]);
  return new Map(rows.map(({ [target.keyColumn]: key, ...state }) => [stableStringify({ [target.keyColumn]: key }), state]));
}

// ── Qdrant ────────────────────────────────────────────────────────────────────

const POINT_ID = /^(\d+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
export const isQdrantPointId = (value) => POINT_ID.test(String(value ?? ''));
// Numeric ids can exceed 2^53, so they are never converted to a JavaScript number.
const rawPointId = (id) => (/^\d+$/.test(id) ? id : JSON.stringify(id));

export function createQdrantPayloadClientV1({ url, fetchImpl = fetch, timeoutMs = 20_000 }) {
  const origin = new URL(url).origin;
  const post = async (pathname, body) => {
    const response = await fetchImpl(`${origin}${pathname}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error(`QDRANT_HTTP_${response.status}`), { status: response.status });
    return JSON.parse(text.replace(/"id":(\d{16,})/g, '"id":"$1"'));
  };
  return {
    origin,
    /** Map of point id string -> payload limited to `fields`. Missing points are absent. */
    async read(collection, ids, fields) {
      const parsed = await post(`/collections/${encodeURIComponent(collection)}/points`,
        `{"ids":[${ids.map(rawPointId).join(',')}],"with_payload":${JSON.stringify([...fields])},"with_vector":false}`);
      if (!Array.isArray(parsed?.result)) throw new Error('QDRANT_READ_RESPONSE_INVALID');
      return new Map(parsed.result.map((point) => [String(point.id), point.payload ?? {}]));
    },
    /** Merges the given keys into one point's payload. */
    async setPayload(collection, id, payload) {
      const parsed = await post(`/collections/${encodeURIComponent(collection)}/points/payload?wait=true`,
        `{"points":[${rawPointId(id)}],"payload":${JSON.stringify(payload)}}`);
      if (parsed?.result?.status !== 'completed') throw new Error('QDRANT_WRITE_NOT_COMPLETED');
    },
  };
}

export const pickPresent = (payload, fields) =>
  Object.fromEntries(fields.filter((field) => Object.hasOwn(payload, field)).map((field) => [field, payload[field]]));

/** States for staged Qdrant rows, each limited to the keys that row changes. */
export async function readQdrantStatesV1(client, rows) {
  const states = new Map();
  for (const collection of new Set(rows.map((row) => row.key.collection))) {
    const group = rows.filter((row) => row.key.collection === collection);
    const fields = new Set([QDRANT_PROMOTION_STAMP, ...group.flatMap((row) => Object.keys(row.newValue))]);
    const payloads = await client.read(collection, group.map((row) => row.key.pointId), fields);
    for (const row of group) {
      const payload = payloads.get(row.key.pointId);
      if (payload) states.set(row.id ?? stableStringify(row.key), { payload, values: pickPresent(payload, Object.keys(row.newValue)) });
    }
  }
  return states;
}

// ── Stage producers. Each one only reads from the stores. ─────────────────────

/**
 * `deriveFacts(row)` returns { symbols, imports, exports, repoPath, sourceSha256 } or { skip: reason }.
 * A row is staged only when the parsed bytes are the ones in the admitted snapshot.
 */
export async function stageAstFactsV1({ client, writer, deriveFacts, admittedSources, sourceRef = null, limit = 0, batch = 200 }) {
  const counts = { examined: 0, staged: 0, skipped: {} };
  const skip = (reason) => { counts.skipped[reason] = (counts.skipped[reason] ?? 0) + 1; };
  const where = sourceRef
    ? 'cci.source_ref = $1 OR cci.relative_path = $1'
    : `cci.ast_facts_at IS NULL AND cci.source_ref IS NOT NULL AND cci.language IN ('typescript','javascript','svelte','tsx')`;
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const identity = await readPostgresIdentityV1(client);
    // Staging does not mark rows as done, so a cursor walks the set once instead of re-reading the first page.
    await client.query(`DECLARE daily_stage_ast NO SCROLL CURSOR FOR
      SELECT cci.id::text AS id FROM codebase_chunk_index cci WHERE ${where}
      ORDER BY cci.source_ref, cci.line_start, cci.id${limit ? ` LIMIT ${Number(limit)}` : ''}`, sourceRef ? [sourceRef] : []);
    for (;;) {
      const { rows } = await client.query(`FETCH ${Number(batch)} FROM daily_stage_ast`);
      if (!rows.length) break;
      const states = await readPostgresStatesV1(client, 'codebase_chunk_index', rows);
      for (const { id } of rows) {
        counts.examined += 1;
        const preImage = states.get(stableStringify({ id }));
        const facts = await deriveFacts({ id, ...preImage });
        if (facts.skip) { skip(facts.skip); continue; }
        const admitted = admittedSources.get(facts.repoPath);
        if (!admitted) { skip('SOURCE_NOT_IN_ADMITTED_REVISION'); continue; }
        if (admitted !== facts.sourceSha256) { skip('SOURCE_BYTES_DIFFER_FROM_ADMITTED_REVISION'); continue; }
        writer.append({
          key: { id }, preImage,
          newValue: { ast_symbols: facts.symbols, ast_imports: facts.imports, ast_exports: facts.exports },
          evidence: { repoPath: facts.repoPath, sourceRevision: facts.sourceSha256 },
        });
        counts.staged += 1;
      }
    }
    return { target: identity, counts };
  } finally {
    await client.query('ROLLBACK');
  }
}

/**
 * `packets()` returns a fresh iterable of parsed packets on every call; it is read twice.
 * Points claimed by packets with different patches are left out: which packet wins would depend on file order.
 */
export async function stageQdrantTagMirrorV1({ packets, buildPatch, client, writer, limit = 0, batch = 128 }) {
  const counts = { examined: 0, staged: 0, unchanged: 0, skipped: {} };
  const skip = (reason) => { counts.skipped[reason] = (counts.skipped[reason] ?? 0) + 1; };
  const target = (packet) => {
    const pointId = String(packet.qdrant_point_id ?? '').trim();
    const collection = String(packet.qdrant_collection ?? '').trim();
    return pointId && collection ? { collection, pointId } : null;
  };
  const patchOf = (packet) => {
    const { [QDRANT_PROMOTION_STAMP]: _stamp, ...patch } = buildPatch(packet);
    return patch;
  };
  const claims = new Map();
  for await (const packet of packets()) {
    const key = target(packet);
    if (!key) continue;
    const id = stableStringify(key);
    const digest = sha256(stableStringify(patchOf(packet)));
    claims.set(id, claims.has(id) && claims.get(id) !== digest ? 'CONFLICT' : digest);
  }
  const collections = {};
  let pending = [];
  const flush = async () => {
    for (const collection of new Set(pending.map((row) => row.key.collection))) {
      const group = pending.filter((row) => row.key.collection === collection);
      let states;
      try { states = await readQdrantStatesV1(client, group); } catch (error) {
        if (error.status !== 404) throw error;
        group.forEach(() => skip('COLLECTION_MISSING'));
        continue;
      }
      for (const row of group) {
        const state = states.get(row.id);
        if (!state) { skip('POINT_MISSING'); continue; }
        if (sameValue(state.values, row.newValue)) { counts.unchanged += 1; continue; }
        writer.append({ key: row.key, preImage: state.values, newValue: row.newValue, evidence: row.evidence });
        collections[collection] = (collections[collection] ?? 0) + 1;
        counts.staged += 1;
      }
    }
    pending = [];
  };
  const seen = new Set();
  for await (const packet of packets()) {
    if (limit && counts.examined >= limit) break;
    counts.examined += 1;
    const key = target(packet);
    if (!key) { skip('NO_POINT_OR_COLLECTION'); continue; }
    if (!isQdrantPointId(key.pointId)) { skip('POINT_ID_INVALID'); continue; }
    const id = stableStringify(key);
    if (claims.get(id) === 'CONFLICT') { skip('POINT_CLAIMED_BY_DIFFERENT_PACKETS'); continue; }
    if (seen.has(id)) { skip('DUPLICATE_IDENTICAL_PATCH'); continue; }
    seen.add(id);
    pending.push({ id, key, newValue: patchOf(packet), evidence: { packetKey: packet.packet_key ?? null } });
    if (pending.length === batch) await flush();
  }
  if (pending.length) await flush();
  return { target: { origin: client.origin, collections }, counts };
}

const text = (value) => (value === null || value === undefined ? null : String(value));

/** The row the live UPSERT in sync-atlas-feature-map-from-qdrant.mjs would leave behind. */
export function mergeFeatureMapRowV1(current, entry) {
  const related = entry.featureIds.slice(1, 9);
  const lanes = entry.laneIds.map(String);
  return {
    source_ref: entry.sourceRef,
    feature_id: text(entry.featureId) ?? current?.feature_id ?? null,
    related_feature_ids: related.length ? related : current?.related_feature_ids ?? [],
    cluster_id: text(entry.clusterId) ?? current?.cluster_id ?? null,
    centroid_id: text(entry.centroidId) ?? current?.centroid_id ?? null,
    som_cluster: text(entry.somCluster) ?? current?.som_cluster ?? null,
    qdrant_point_id: text(entry.qdrantPointId) ?? current?.qdrant_point_id ?? null,
    lane_ids: lanes.length ? lanes : current?.lane_ids ?? [],
    packet_id: text(entry.packetId) ?? current?.packet_id ?? null,
  };
}

export async function stageFeatureMapV1({ client, writer, entries, batch = 200 }) {
  const counts = { examined: 0, staged: 0, inserts: 0, updates: 0, unchanged: 0 };
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const identity = await readPostgresIdentityV1(client);
    for (let offset = 0; offset < entries.length; offset += batch) {
      const group = entries.slice(offset, offset + batch);
      const states = await readPostgresStatesV1(client, 'atlas_feature_map', group.map((entry) => ({ normalized_path: entry.sourceRef })));
      for (const entry of group) {
        counts.examined += 1;
        const key = { normalized_path: entry.sourceRef };
        const preImage = states.get(stableStringify(key)) ?? null;
        const newValue = mergeFeatureMapRowV1(preImage, entry);
        if (preImage && sameValue(preImage, newValue)) { counts.unchanged += 1; continue; }
        writer.append({ key, preImage, newValue });
        counts.staged += 1;
        counts[preImage ? 'updates' : 'inserts'] += 1;
      }
    }
    return { target: identity, counts };
  } finally {
    await client.query('ROLLBACK');
  }
}
