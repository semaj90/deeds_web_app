import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CANONICAL_PROJECTION_PREDICATES_V1 } from './canonical-projection-admission-summary-v1.mjs';
import { AUTHORIZATION_ENV, promoteDailyStagedOutputV1 } from './promote-daily-staged-output-v1.mjs';
import {
  POSTGRES_TARGETS, createQdrantPayloadClientV1, createStagedStepWriterV1, loadStagedManifestV1, mergeFeatureMapRowV1,
  readStagedBatchesV1, resolveRunId, runDirectory, sameValue, stageAstFactsV1, stageFeatureMapV1, stageQdrantTagMirrorV1,
} from './lib/daily-staged-output-v1.mjs';

const REV = `sha256:${'a'.repeat(64)}`;
const OTHER_REV = `sha256:${'b'.repeat(64)}`;
const SRC = `sha256:${'c'.repeat(64)}`;
const NOW = new Date('2026-12-24T12:00:00.000Z');
const RUN = 'run-1';
const EG2 = 'codebase_chunks_eg2_768_turbo8';
const EG1 = 'codebase_chunks_768';
const tempRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), 'daily-staged-'));
const clone = (value) => structuredClone(value);

/** Emulates only the statements the module issues, with transaction snapshots. */
class FakePg {
  constructor({ chunks = {}, featureMap = {} } = {}) {
    this.tables = { codebase_chunk_index: clone(chunks), atlas_feature_map: clone(featureMap) };
    this.log = []; this.saved = null; this.readOnly = false; this.cursor = null; this.hooks = {}; this.system = '1';
  }
  async query(sql, params = []) {
    const s = sql.trim();
    this.log.push(s.split(/\s+/).slice(0, 2).join(' '));
    this.hooks.before?.(s, this);
    if (s.startsWith('BEGIN')) { this.saved = clone(this.tables); this.readOnly = /READ ONLY/.test(s); return { rows: [] }; }
    if (s === 'COMMIT') { this.saved = null; this.hooks.afterCommit?.(this); return { rows: [] }; }
    if (s === 'ROLLBACK') { if (this.saved) this.tables = this.saved; this.saved = null; return { rows: [] }; }
    if (s.includes('pg_control_system')) return { rows: [{ database: 'db', system_identifier: this.system }] };
    if (s.startsWith('DECLARE')) { this.cursor = Object.keys(this.tables.codebase_chunk_index).map((id) => ({ id })); return { rows: [] }; }
    if (s.startsWith('FETCH')) return { rows: this.cursor.splice(0, Number(s.split(' ')[1])) };
    const [table, target] = Object.entries(POSTGRES_TARGETS).find(([, t]) => [t.read, t.update, t.insert].some((q) => q && s.startsWith(q.trim())));
    const data = this.tables[table];
    if (s.startsWith('SELECT')) {
      return { rows: params[0].filter((key) => data[key]).map((key) => ({ [target.keyColumn]: key, ...clone(data[key]) })) };
    }
    assert.equal(this.readOnly, false, 'write inside a READ ONLY transaction');
    const rows = JSON.parse(params[0]);
    let rowCount = 0;
    for (const { [target.keyColumn]: key, ...values } of rows) {
      const insert = s.startsWith('INSERT');
      if (insert === Boolean(data[key])) continue;
      data[key] = { ...data[key], ...values, ...(table === 'codebase_chunk_index' ? { ast_facts_at: 'promoted' } : {}) };
      this.hooks.afterWrite?.(data, key);
      rowCount += 1;
    }
    return { rows: [], rowCount };
  }
  get writes() { return this.log.filter((s) => /^(UPDATE|INSERT)/.test(s)).length; }
}

class FakeQdrant {
  constructor(points) { this.origin = 'http://q'; this.points = clone(points); this.writes = 0; this.failAt = null; this.applyBeforeFail = false; this.failReads = false; }
  async read(collection, ids) {
    if (this.failReads) throw new Error('QDRANT_HTTP_503');
    if (!this.points[collection]) throw Object.assign(new Error('QDRANT_HTTP_404'), { status: 404 });
    return new Map(ids.filter((id) => this.points[collection][id]).map((id) => [id, clone(this.points[collection][id])]));
  }
  async setPayload(collection, id, payload) {
    this.writes += 1;
    const fail = this.failAt === this.writes;
    if (!fail || this.applyBeforeFail) Object.assign(this.points[collection][id], payload);
    if (fail) throw new Error('QDRANT_HTTP_500');
  }
}

const chunk = (over = {}) => ({
  source_ref: 'src/a.ts', relative_path: 'src/a.ts', language: 'typescript', line_start: 1, line_end: 9, content_hash: 'h',
  ast_symbols: [], ast_imports: [], ast_exports: [], ast_facts_at: null, ...over,
});
const facts = async () => ({ symbols: [{ name: 'f', kind: 'function' }], imports: ['x'], exports: ['f'], repoPath: 'src/a.ts', sourceSha256: SRC });
const packet = (id, over = {}) => ({ packet_key: `p${id}`, qdrant_point_id: String(id), qdrant_collection: 'c', tags: ['t'], ...over });
const buildPatch = ({ packet_key, tags }) => ({ packet_key, tags, payload_backfilled_at: 'stage-time' });
const entry = (over = {}) => ({ sourceRef: 'src/a.ts', featureId: 'new', featureIds: ['new', 'r1'], laneIds: [], somCluster: '3', centroidId: null, clusterId: null, qdrantPointId: '1', packetId: null, ...over });

async function stagedRun({ chunks = { c1: chunk(), c2: chunk() }, points = { 1: {}, 2: { tags: ['old'] }, 3: {} }, runId = RUN, revision = REV, inputModifiedAt = '2026-12-24T11:30:00.000Z', tagCollection = EG2, ...over } = {}) {
  const mapCollection = 'mapCollection' in over ? over.mapCollection : EG2;
  const stagedRoot = tempRoot();
  const pg = new FakePg({ chunks, featureMap: { 'src/a.ts': { ...mergeFeatureMapRowV1(null, entry({ featureId: 'old', featureIds: ['old'] })), packet_id: 'keep' } } });
  const qdrant = new FakeQdrant({ [tagCollection]: points });
  const writer = (step) => createStagedStepWriterV1({ stagedRoot, runId, step, workspaceRevision: revision });
  const ast = writer('ast-treesitter-facts');
  const astOut = await stageAstFactsV1({ client: pg, writer: ast, deriveFacts: facts, admittedSources: new Map([['src/a.ts', SRC]]) });
  ast.finish({ ...astOut, input: { revisionBinding: 'x' } });
  const tag = writer('qdrant-tag-mirror');
  const tagOut = await stageQdrantTagMirrorV1({ packets: () => Object.keys(points).map((id) => packet(id, { qdrant_collection: tagCollection })), buildPatch, client: qdrant, writer: tag });
  tag.finish({ ...tagOut, input: { modifiedAt: inputModifiedAt } });
  const map = writer('atlas-feature-map');
  const mapOut = await stageFeatureMapV1({ client: pg, writer: map, entries: [entry(), entry({ sourceRef: 'src/b.ts' })] });
  map.finish({ ...mapOut, input: { collection: mapCollection } });
  return { stagedRoot, pg, qdrant, counts: { ast: astOut.counts, tag: tagOut.counts, map: mapOut.counts } };
}

const auditReport = (over = {}) => ({
  overall_verdict: 'SAFE_TO_PROJECT', generated_at: '2026-12-24T11:59:00.000Z',
  predicates: Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((id) => [id, { verdict: 'PASS', admitted_workspace_revision: REV }])), ...over,
});
const promote = (run, over = {}) => promoteDailyStagedOutputV1({
  stagedRoot: run.stagedRoot, runId: RUN, representationId: 'semantic_768_eg2_trt_rtx_v1', apply: true, env: { [AUTHORIZATION_ENV]: RUN }, now: () => NOW,
  loadAdmitted: () => ({ workspaceRevision: REV, admittedAt: '2026-12-24T11:00:00.000Z' }), loadAuditReport: () => auditReport(),
  stores: { postgres: async () => ({ client: run.pg, close: async () => { run.closed = true; } }), qdrant: () => run.qdrant }, ...over,
});
const has = (run, name) => fs.existsSync(path.join(run.stagedRoot, RUN, name));
const assertNoWrites = (run) => { assert.equal(run.pg.writes, 0); assert.equal(run.qdrant.writes, 0); };

test('stage records changes, pre-images and digests without writing to a store', async () => {
  const run = await stagedRun();
  assertNoWrites(run);
  assert.deepEqual(run.counts.ast, { examined: 2, staged: 2, skipped: {} });
  assert.equal(run.counts.tag.staged, 3);
  assert.deepEqual(run.counts.map, { examined: 2, staged: 2, inserts: 1, updates: 1, unchanged: 0 });
  const staged = loadStagedManifestV1({ stagedRoot: run.stagedRoot, runId: RUN, step: 'atlas-feature-map' });
  assert.equal(staged.manifest.state, 'UNPROMOTED');
  assert.equal(staged.manifest.workspaceRevision, REV);
  assert.equal(staged.manifest.target.systemIdentifier, '1');
  const rows = [];
  for await (const batch of readStagedBatchesV1(staged)) rows.push(...batch);
  const update = rows.find((row) => row.key.normalized_path === 'src/a.ts');
  assert.equal(update.preImage.feature_id, 'old');
  assert.equal(update.newValue.feature_id, 'new');
  assert.equal(update.newValue.packet_id, 'keep', 'a missing value keeps the current one, as the live upsert does');
  assert.equal(rows.find((row) => row.key.normalized_path === 'src/b.ts').preImage, null);
});

test('AST stage leaves out files that are missing from, or differ from, the admitted revision', async () => {
  for (const [admitted, reason] of [[new Map(), 'SOURCE_NOT_IN_ADMITTED_REVISION'], [new Map([['src/a.ts', OTHER_REV]]), 'SOURCE_BYTES_DIFFER_FROM_ADMITTED_REVISION']]) {
    const writer = createStagedStepWriterV1({ stagedRoot: tempRoot(), runId: RUN, step: 'ast-treesitter-facts', workspaceRevision: REV });
    const { counts } = await stageAstFactsV1({ client: new FakePg({ chunks: { c1: chunk() } }), writer, deriveFacts: facts, admittedSources: admitted });
    writer.abandon();
    assert.deepEqual(counts, { examined: 1, staged: 0, skipped: { [reason]: 1 } });
  }
});

test('tag mirror stage skips contested, missing, invalid and unchanged points', async () => {
  const writer = createStagedStepWriterV1({ stagedRoot: tempRoot(), runId: RUN, step: 'qdrant-tag-mirror', workspaceRevision: REV });
  const packets = () => [
    packet(1), packet(1, { packet_key: 'other' }), packet(2), packet(2), packet(9), packet('bad:id'),
    packet(3), packet(4, { qdrant_collection: 'gone' }), packet('', {}), packet(5),
  ];
  const client = new FakeQdrant({ c: { 1: {}, 2: {}, 3: { packet_key: 'p3', tags: ['t'], extra: 1 }, 5: {} } });
  const { counts } = await stageQdrantTagMirrorV1({ packets, buildPatch, client, writer, limit: 9 });
  writer.abandon();
  assert.equal(counts.staged, 1);
  assert.equal(counts.unchanged, 1);
  assert.deepEqual(counts.skipped, {
    POINT_CLAIMED_BY_DIFFERENT_PACKETS: 2, DUPLICATE_IDENTICAL_PATCH: 1, POINT_ID_INVALID: 1, NO_POINT_OR_COLLECTION: 1, POINT_MISSING: 1, COLLECTION_MISSING: 1,
  });
});

test('staged files are exclusive-create, need a sha256 revision, and reject duplicate keys and unsafe run ids', () => {
  const options = { stagedRoot: tempRoot(), runId: RUN, step: 'atlas-feature-map', workspaceRevision: REV };
  const writer = createStagedStepWriterV1(options);
  assert.throws(() => createStagedStepWriterV1(options), /EEXIST/);
  writer.append({ key: { a: 1 }, preImage: null, newValue: {} });
  assert.throws(() => writer.append({ key: { a: 1 }, preImage: null, newValue: {} }), /STAGED_DUPLICATE_KEY/);
  writer.abandon();
  assert.throws(() => createStagedStepWriterV1({ ...options, runId: 'r2', workspaceRevision: '0' }), /STAGED_WORKSPACE_REVISION_REQUIRED/);
  for (const bad of ['../x', 'a/b', 'a..b', '']) assert.throws(() => runDirectory('r', bad), /STAGED_RUN_ID_INVALID/);
  assert.equal(resolveRunId(['--run-id=x'], { ATLAS_DAILY_RUN_ID: 'y' }), 'x');
  assert.equal(resolveRunId([], { ATLAS_DAILY_RUN_ID: 'y' }), 'y');
});

test('dry run is the default, compares live state and writes only a receipt', async () => {
  const run = await stagedRun();
  const receipt = await promote(run, { apply: undefined, env: {}, loadAuditReport: () => auditReport({ overall_verdict: 'NOT_SAFE_TO_PROJECT' }) });
  assert.equal(receipt.status, 'DRY_RUN_READY');
  assert.deepEqual(receipt.applyWouldBeRefusedFor, ['AUTHORIZATION_MISSING_OR_FOR_ANOTHER_RUN', 'CANONICAL_PROJECTION_NOT_ADMITTED']);
  assert.equal(receipt.steps['qdrant-tag-mirror'].preflight.pending, 3);
  assertNoWrites(run);
  assert.equal(has(run, 'run.promoted.json'), false);
  assert.ok(fs.existsSync(receipt.receiptPath));
  assert.equal(run.closed, true);
});

test('apply writes every step, reads all rows back and marks the run PROMOTED', async () => {
  const run = await stagedRun();
  const receipt = await promote(run);
  assert.equal(receipt.status, 'PROMOTED', JSON.stringify(receipt.reasons));
  assert.deepEqual(Object.keys(receipt.steps), ['ast-treesitter-facts', 'qdrant-tag-mirror', 'atlas-feature-map']);
  for (const step of Object.values(receipt.steps)) {
    assert.equal(step.counts.readbackMatched, step.rowCount);
    assert.equal(step.counts.written, step.rowCount);
  }
  assert.deepEqual(run.pg.tables.codebase_chunk_index.c1.ast_imports, ['x']);
  assert.equal(run.pg.tables.atlas_feature_map['src/b.ts'].feature_id, 'new');
  assert.equal(run.qdrant.points[EG2][1].payload_backfilled_at, NOW.toISOString());
  assert.ok(has(run, 'run.promoted.json'));
  assert.equal((await promote(run)).reasons[0], 'ALREADY_PROMOTED:ast-treesitter-facts');
});

test('a subset of steps is promoted but the run is not', async () => {
  const run = await stagedRun();
  assert.equal((await promote(run, { steps: ['atlas-feature-map'] })).status, 'STEPS_PROMOTED');
  assert.equal(has(run, 'atlas-feature-map.promoted.json'), true);
  assert.equal(has(run, 'run.promoted.json'), false);
});

test('a pre-image that changed in any step stops the whole run before the first write', async () => {
  const run = await stagedRun();
  run.pg.tables.atlas_feature_map['src/a.ts'].feature_id = 'someone-else';
  const receipt = await promote(run);
  assert.equal(receipt.status, 'CONFLICT');
  assert.deepEqual(receipt.reasons, ['PRE_IMAGE_CHANGED:atlas-feature-map']);
  assertNoWrites(run);
});

test('a row created after staging is a conflict, not an overwrite', async () => {
  const run = await stagedRun();
  run.pg.tables.atlas_feature_map['src/b.ts'] = mergeFeatureMapRowV1(null, entry({ sourceRef: 'src/b.ts', featureId: 'theirs' }));
  assert.equal((await promote(run)).status, 'CONFLICT');
  assertNoWrites(run);
});

test('a PostgreSQL conflict that appears after the comparison rolls the step back', async () => {
  const run = await stagedRun();
  run.pg.hooks.before = (sql, pg) => {
    if (sql === 'BEGIN') { pg.tables.codebase_chunk_index.c2.content_hash = 'changed'; pg.hooks.before = null; }
  };
  const receipt = await promote(run, { steps: ['ast-treesitter-facts'] });
  assert.equal(receipt.status, 'CONFLICT');
  assert.equal(receipt.livePersisted, false);
  assert.deepEqual(run.pg.tables.codebase_chunk_index.c1.ast_imports, []);
  assert.equal(has(run, 'ast-treesitter-facts.promoted.json'), false);
});

test('changed staged data or a changed manifest is refused with no writes', async () => {
  const data = await stagedRun();
  const file = path.join(data.stagedRoot, RUN, 'atlas-feature-map.ndjson');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('"new"', '"bad"'));
  const receipt = await promote(data);
  assert.equal(receipt.status, 'FAILED');
  assert.match(receipt.reasons[0], /STAGED_DATA_DIGEST_MISMATCH/);
  assertNoWrites(data);

  const manifestRun = await stagedRun();
  const manifestFile = path.join(manifestRun.stagedRoot, RUN, 'atlas-feature-map.manifest.json');
  fs.writeFileSync(manifestFile, fs.readFileSync(manifestFile, 'utf8').replace('"rowCount": 2', '"rowCount": 1'));
  assert.deepEqual((await promote(manifestRun)).reasons, ['STAGED_MANIFEST_DIGEST_MISMATCH:atlas-feature-map']);
  assertNoWrites(manifestRun);
});

test('data changed between the comparison and the write rolls back at the end of the file', async () => {
  const run = await stagedRun();
  const file = path.join(run.stagedRoot, RUN, 'atlas-feature-map.ndjson');
  run.pg.hooks.before = (sql) => { if (sql === 'BEGIN') fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replaceAll('"new"', '"bad"')); };
  const before = clone(run.pg.tables.atlas_feature_map);
  const receipt = await promote(run, { steps: ['atlas-feature-map'] });
  assert.equal(receipt.status, 'FAILED');
  assert.deepEqual(run.pg.tables.atlas_feature_map, before);
});

test('a step without a manifest blocks the run', async () => {
  const run = await stagedRun();
  fs.renameSync(path.join(run.stagedRoot, RUN, 'qdrant-tag-mirror.manifest.json'), path.join(run.stagedRoot, 'moved.json'));
  assert.deepEqual((await promote(run)).reasons, ['STAGED_STEP_INCOMPLETE:qdrant-tag-mirror']);
});

test('refusals: other revision, not admitted, stale or other-revision audit, old input, no authorization', async () => {
  const run = await stagedRun();
  const cases = [
    [{ loadAdmitted: () => ({ workspaceRevision: OTHER_REV, admittedAt: NOW.toISOString() }) }, 'STAGED_REVISION_NOT_CURRENT:ast-treesitter-facts'],
    [{ loadAuditReport: () => auditReport({ overall_verdict: 'NOT_SAFE_TO_PROJECT' }) }, 'CANONICAL_PROJECTION_NOT_ADMITTED'],
    [{ loadAuditReport: () => { const r = auditReport(); r.predicates.ACE_EVIDENCE_GROUNDED.verdict = 'PARTIAL'; return r; } }, 'CANONICAL_PROJECTION_NOT_ADMITTED'],
    [{ loadAuditReport: () => auditReport({ generated_at: '2026-12-24T11:00:00.000Z' }) }, 'PROJECTION_AUDIT_NOT_CURRENT'],
    [{ loadAuditReport: () => { const r = auditReport(); r.predicates.REVISION_QUALIFIED.admitted_workspace_revision = OTHER_REV; return r; } }, 'PROJECTION_AUDIT_FOR_ANOTHER_REVISION'],
    [{ loadAuditReport: () => { throw new Error('ENOENT'); } }, 'PROJECTION_AUDIT_UNAVAILABLE:ENOENT'],
    [{ env: {} }, 'AUTHORIZATION_MISSING_OR_FOR_ANOTHER_RUN'],
    [{ env: { [AUTHORIZATION_ENV]: 'run-2' } }, 'AUTHORIZATION_MISSING_OR_FOR_ANOTHER_RUN'],
    [{ steps: ['nope'] }, 'STAGED_STEP_UNKNOWN:nope'],
  ];
  for (const [over, reason] of cases) {
    const receipt = await promote(run, over);
    assert.equal(receipt.status, 'REFUSED', reason);
    assert.ok(receipt.reasons.includes(reason), `${reason}: ${receipt.reasons}`);
  }
  const old = await stagedRun({ inputModifiedAt: '2026-09-07T00:00:00.000Z' });
  assert.deepEqual((await promote(old)).reasons, ['STAGED_INPUT_OLDER_THAN_ADMITTED_REVISION:qdrant-tag-mirror']);
  assertNoWrites(run);
});

test('staged output for another database or Qdrant is not promoted', async () => {
  const run = await stagedRun();
  run.pg.system = '2';
  assert.deepEqual((await promote(run)).reasons, ['STAGED_TARGET_STORE_MISMATCH:ast-treesitter-facts']);
  assertNoWrites(run);
});

test('a PostgreSQL readback mismatch before commit rolls back', async () => {
  const run = await stagedRun();
  run.pg.hooks.afterWrite = (data, key) => { data[key].feature_id = 'altered'; };
  const receipt = await promote(run, { steps: ['atlas-feature-map'] });
  assert.equal(receipt.status, 'READBACK_MISMATCH');
  assert.equal(receipt.livePersisted, false);
  assert.equal(run.pg.tables.atlas_feature_map['src/a.ts'].feature_id, 'old');
});

test('a readback mismatch after commit is reported as live and is not PROMOTED', async () => {
  const run = await stagedRun();
  run.pg.hooks.afterCommit = (pg) => { pg.tables.atlas_feature_map['src/a.ts'].feature_id = 'altered'; };
  const receipt = await promote(run, { steps: ['atlas-feature-map'] });
  assert.equal(receipt.status, 'READBACK_MISMATCH');
  assert.equal(receipt.livePersisted, true);
  assert.equal(receipt.steps['atlas-feature-map'].counts.readbackMismatched, 1);
  assert.equal(has(run, 'atlas-feature-map.promoted.json'), false);
});

test('a lost COMMIT reply is reported as unknown', async () => {
  const run = await stagedRun();
  run.pg.hooks.before = (sql) => { if (sql === 'COMMIT') throw new Error('connection lost'); };
  const receipt = await promote(run, { steps: ['atlas-feature-map'] });
  assert.equal(receipt.status, 'COMMIT_OUTCOME_UNKNOWN');
  assert.equal(receipt.livePersisted, null);
});

test('a Qdrant failure part-way is PARTIAL, is journalled, and a re-run resumes', async () => {
  const run = await stagedRun();
  run.qdrant.failAt = 2;
  const receipt = await promote(run);
  assert.equal(receipt.status, 'PARTIAL');
  const step = receipt.steps['qdrant-tag-mirror'];
  assert.equal(step.counts.written, 1);
  assert.equal(receipt.steps['ast-treesitter-facts'].status, 'PROMOTED');
  assert.equal(receipt.steps['atlas-feature-map'].status, 'READY', 'later steps do not run');
  const journal = fs.readFileSync(path.join(run.stagedRoot, RUN, step.journal), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(journal.map((line) => line.outcome), ['ATTEMPTED', 'ATTEMPTED', 'CONFIRMED', 'NOT_CONFIRMED']);
  assert.equal(has(run, 'qdrant-tag-mirror.promoted.json'), false);

  run.qdrant.failAt = null;
  const later = () => new Date(NOW.getTime() + 1000);
  const resumed = await promote(run, { steps: ['qdrant-tag-mirror', 'atlas-feature-map'], now: later });
  assert.equal(resumed.status, 'PROMOTED', JSON.stringify(resumed.reasons));
  assert.equal(resumed.steps['qdrant-tag-mirror'].counts.alreadyApplied, 1);
  assert.equal(resumed.steps['qdrant-tag-mirror'].counts.written, 2);
});

test('a Qdrant request that failed but was applied is counted from the readback', async () => {
  const run = await stagedRun();
  Object.assign(run.qdrant, { failAt: 1, applyBeforeFail: true });
  const receipt = await promote(run, { steps: ['qdrant-tag-mirror'] });
  assert.equal(receipt.status, 'PARTIAL');
  assert.equal(receipt.steps['qdrant-tag-mirror'].counts.written, 1);
});

test('a Qdrant failure whose readback also fails is PARTIAL with an unknown live state', async () => {
  const run = await stagedRun();
  run.qdrant.failAt = 1;
  const write = run.qdrant.setPayload.bind(run.qdrant);
  run.qdrant.setPayload = async (...args) => { run.qdrant.failReads = true; return write(...args); };
  const receipt = await promote(run, { steps: ['qdrant-tag-mirror'] });
  assert.equal(receipt.status, 'PARTIAL');
  assert.equal(receipt.livePersisted, null);
});

test('the Qdrant client keeps 64-bit point ids exact', async () => {
  const id = '6154722635406530001';
  const bodies = [];
  const client = createQdrantPayloadClientV1({
    url: 'http://user:secret@q:6333/',
    fetchImpl: async (url, { body }) => {
      bodies.push([url, body]);
      return { ok: true, text: async () => (url.includes('/payload') ? '{"result":{"status":"completed"}}' : `{"result":[{"id":${id},"payload":{"tags":["a"]}}]}`) };
    },
  });
  assert.deepEqual([...(await client.read('c', [id], ['tags'])).keys()], [id]);
  await client.setPayload('c', id, { tags: [] });
  assert.ok(bodies.every(([url, body]) => body.includes(`[${id}]`) && !url.includes('secret')));
});

test('sameValue ignores object key order but not array order or missing keys', () => {
  assert.ok(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 }));
  assert.ok(!sameValue(['a', 'b'], ['b', 'a']));
  assert.ok(!sameValue({ a: null }, {}));
});

test('--stage refuses to combine with --apply or --dry-run before touching a store', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const scripts = [
    ['scripts/atlas/qdrant-tag-mirror.mjs', root], ['scripts/atlas/sync-atlas-feature-map-from-qdrant.mjs', root],
    ['scripts/atlas/ast-treesitter-facts.mjs', path.join(root, 'sveltekit-frontend')],
  ];
  for (const [script, cwd] of scripts) {
    for (const flag of ['--apply', '--dry-run']) {
      const { status, stderr } = spawnSync(process.execPath, [script, '--stage', flag], {
        cwd, encoding: 'utf8', timeout: 60_000, env: { ...process.env, QDRANT_URL: 'http://127.0.0.1:9', DATABASE_URL: 'postgresql://x:x@127.0.0.1:9/x', PG_PORT: '9' },
      });
      assert.equal(status, 1);
      assert.match(stderr, new RegExp(`STAGE_MODE_EXCLUSIVE:${flag}`));
    }
  }
});

const stopsWith = (promise) => Promise.race([promise, new Promise((resolve) => { setTimeout(() => resolve('STILL_RUNNING'), 200); })]);
const newApplyFiles = (run) => fs.readdirSync(path.join(run.stagedRoot, RUN)).filter((name) => /\.apply(\.\d+)?\.receipt\.json$|\.promoted\.json$/.test(name));

test('interrupted staging: a step that stops part-way cannot be promoted, with or without --step', async () => {
  const run = await stagedRun();
  const runId = 'run-cut';
  const writer = createStagedStepWriterV1({ stagedRoot: run.stagedRoot, runId, step: 'ast-treesitter-facts', workspaceRevision: REV });
  let calls = 0;
  await assert.rejects(stageAstFactsV1({
    client: run.pg, writer, admittedSources: new Map([['src/a.ts', SRC]]),
    deriveFacts: async () => { calls += 1; if (calls === 2) throw new Error('killed'); return facts(); },
  }), /killed/);
  writer.abandon();
  assert.equal(fs.readFileSync(writer.dataFile, 'utf8').trim().split('\n').length, 1, 'one row reached the file');
  for (const steps of [null, ['ast-treesitter-facts']]) {
    const receipt = await promote(run, { runId, steps, env: { [AUTHORIZATION_ENV]: runId } });
    assert.equal(receipt.status, 'REFUSED');
    assert.deepEqual(receipt.reasons, ['STAGED_STEP_INCOMPLETE:ast-treesitter-facts']);
  }
  assertNoWrites(run);
});

test('interrupted staging: a run that stopped before a later step began is refused, not promoted as a subset', async () => {
  const run = await stagedRun();
  for (const name of ['atlas-feature-map.ndjson', 'atlas-feature-map.manifest.json']) {
    fs.renameSync(path.join(run.stagedRoot, RUN, name), path.join(run.stagedRoot, name));
  }
  for (const apply of [true, false]) {
    const receipt = await promote(run, { apply });
    assert.equal(receipt.status, 'REFUSED');
    assert.deepEqual(receipt.reasons, ['STAGED_STEP_INCOMPLETE:atlas-feature-map']);
  }
  assertNoWrites(run);
});

test('interrupted staging: a half-written manifest is refused', async () => {
  const run = await stagedRun();
  const file = path.join(run.stagedRoot, RUN, 'atlas-feature-map.manifest.json');
  fs.truncateSync(file, 100);
  assert.equal((await promote(run)).status, 'REFUSED');
  assertNoWrites(run);
});

test('interrupted promotion: a PostgreSQL failure in a later batch undoes the earlier batches, and a re-run promotes', async () => {
  const chunks = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`c${i}`, chunk()]));
  const run = await stagedRun({ chunks });
  let updates = 0;
  run.pg.hooks.before = (sql) => { if (sql.startsWith('UPDATE') && (updates += 1) === 2) throw new Error('connection lost'); };
  const receipt = await promote(run, { steps: ['ast-treesitter-facts'] });
  assert.equal(updates, 2, 'the first batch was written before the failure');
  assert.equal(receipt.status, 'FAILED');
  assert.equal(receipt.livePersisted, false);
  assert.equal(receipt.steps['ast-treesitter-facts'].counts.written, 0);
  assert.deepEqual(run.pg.tables.codebase_chunk_index, chunks);
  assert.equal(has(run, 'ast-treesitter-facts.promoted.json'), false);
  run.pg.hooks.before = null;
  assert.equal((await promote(run)).status, 'PROMOTED');
});

test('interrupted promotion: a process killed between Qdrant batches leaves no success record, and a re-run writes only the rest', async () => {
  const points = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [i + 1, {}]));
  const run = await stagedRun({ points });
  const write = run.qdrant.setPayload.bind(run.qdrant);
  run.qdrant.setPayload = (...args) => (run.qdrant.writes === 70 ? new Promise(() => {}) : write(...args));
  assert.equal(await stopsWith(promote(run, { steps: ['qdrant-tag-mirror'] })), 'STILL_RUNNING');
  assert.deepEqual(newApplyFiles(run), []);
  assert.equal(run.qdrant.writes, 70);

  run.qdrant.setPayload = write;
  const resumed = await promote(run, { now: () => new Date(NOW.getTime() + 1000) });
  assert.equal(resumed.status, 'PROMOTED', JSON.stringify(resumed.reasons));
  const { counts } = resumed.steps['qdrant-tag-mirror'];
  assert.deepEqual([counts.alreadyApplied, counts.written, counts.readbackMatched], [70, 60, 130]);
  assert.equal(run.qdrant.writes, 130);
  assert.equal(run.qdrant.points[EG2][1].payload_backfilled_at, NOW.toISOString(), 'a finished point is not written again');
});

test('interrupted promotion: a process killed after COMMIT but before its marker re-verifies without writing again', async () => {
  const run = await stagedRun();
  const query = run.pg.query.bind(run.pg);
  let committed = false;
  run.pg.query = (sql, params) => {
    if (committed) return new Promise(() => {});
    committed = sql === 'COMMIT';
    return query(sql, params);
  };
  assert.equal(await stopsWith(promote(run, { steps: ['atlas-feature-map'] })), 'STILL_RUNNING');
  assert.deepEqual(newApplyFiles(run), []);
  run.pg.query = query;
  const [writes, tables] = [run.pg.writes, clone(run.pg.tables)];
  const receipt = await promote(run, { steps: ['atlas-feature-map'] });
  assert.equal(receipt.status, 'STEPS_PROMOTED');
  const { counts } = receipt.steps['atlas-feature-map'];
  assert.deepEqual([counts.written, counts.alreadyApplied, counts.readbackMatched], [0, 2, 2]);
  assert.equal(run.pg.writes, writes);
  assert.deepEqual(run.pg.tables, tables);
});

test('replay: promoting the same run again names every step as already promoted and changes nothing', async () => {
  const run = await stagedRun();
  assert.equal((await promote(run)).status, 'PROMOTED');
  const before = clone([run.pg.tables, run.qdrant.points, run.pg.writes, run.qdrant.writes]);
  const receipt = await promote(run, { now: () => new Date(NOW.getTime() + 1000) });
  assert.equal(receipt.status, 'REFUSED');
  assert.deepEqual(receipt.reasons, ['ALREADY_PROMOTED:ast-treesitter-facts', 'ALREADY_PROMOTED:qdrant-tag-mirror', 'ALREADY_PROMOTED:atlas-feature-map']);
  assert.equal(receipt.livePersisted, false);
  assert.deepEqual([run.pg.tables, run.qdrant.points, run.pg.writes, run.qdrant.writes], before);
});

test('stale workspace: another revision is refused in a dry run too, and one admitted mid-apply stops later steps', async () => {
  const stale = await stagedRun({ revision: OTHER_REV });
  for (const apply of [true, false]) {
    const receipt = await promote(stale, { apply });
    assert.equal(receipt.status, 'REFUSED');
    assert.deepEqual(receipt.reasons, ['ast-treesitter-facts', 'qdrant-tag-mirror', 'atlas-feature-map'].map((step) => `STAGED_REVISION_NOT_CURRENT:${step}`));
  }
  assertNoWrites(stale);

  const run = await stagedRun();
  const receipt = await promote(run, {
    loadAdmitted: () => ({ workspaceRevision: has(run, 'ast-treesitter-facts.promoted.json') ? OTHER_REV : REV, admittedAt: '2026-12-24T11:00:00.000Z' }),
  });
  assert.equal(receipt.status, 'PARTIAL');
  assert.deepEqual(receipt.reasons, ['ADMITTED_REVISION_CHANGED_BEFORE:qdrant-tag-mirror']);
  assert.equal(run.qdrant.writes, 0);
  assert.equal(has(run, 'run.promoted.json'), false);
});

test('wrong representation: output staged from or for another representation is refused before any write', async () => {
  const cases = [
    [{ tagCollection: EG1 }, `STAGED_REPRESENTATION_MISMATCH:qdrant-tag-mirror:${EG1}`],
    [{ mapCollection: EG1 }, `STAGED_REPRESENTATION_MISMATCH:atlas-feature-map:${EG1}`],
    [{ mapCollection: 'codebase_chunks_eg2_mrl512_turbo8' }, 'STAGED_REPRESENTATION_MISMATCH:atlas-feature-map:codebase_chunks_eg2_mrl512_turbo8'],
    [{ mapCollection: 'somewhere_else' }, 'STAGED_REPRESENTATION_UNKNOWN:atlas-feature-map:somewhere_else'],
    [{ mapCollection: undefined }, 'STAGED_REPRESENTATION_UNKNOWN:atlas-feature-map:NO_COLLECTION'],
  ];
  for (const [over, reason] of cases) {
    const run = await stagedRun(over);
    for (const apply of [true, false]) {
      const receipt = await promote(run, { apply });
      assert.equal(receipt.status, 'REFUSED', reason);
      assert.deepEqual(receipt.reasons, [reason]);
    }
    assertNoWrites(run);
  }
});

test('wrong representation: apply needs a declared representation unless only the AST step is selected', async () => {
  const run = await stagedRun();
  const undeclared = await promote(run, { representationId: null });
  assert.equal(undeclared.status, 'REFUSED');
  assert.deepEqual(undeclared.reasons, ['REPRESENTATION_NOT_DECLARED']);
  assert.deepEqual((await promote(run, { representationId: null, apply: false })).applyWouldBeRefusedFor, ['REPRESENTATION_NOT_DECLARED']);
  assertNoWrites(run);
  assert.equal((await promote(run, { representationId: null, steps: ['ast-treesitter-facts'] })).status, 'STEPS_PROMOTED');
});

test('wrong representation: a staged row for a collection its manifest does not list is refused', async () => {
  const run = await stagedRun();
  const runId = 'run-hidden';
  const writer = createStagedStepWriterV1({ stagedRoot: run.stagedRoot, runId, step: 'qdrant-tag-mirror', workspaceRevision: REV });
  writer.append({ key: { collection: EG1, pointId: '1' }, preImage: {}, newValue: { tags: ['t'] } });
  writer.finish({ target: { origin: 'http://q', collections: { [EG2]: 1 } }, input: {} });
  run.qdrant.points[EG1] = { 1: {} };
  const receipt = await promote(run, { runId, steps: ['qdrant-tag-mirror'], env: { [AUTHORIZATION_ENV]: runId } });
  assert.equal(receipt.status, 'FAILED');
  assert.deepEqual(receipt.reasons, [`STAGED_COLLECTION_NOT_DECLARED:${EG1}`]);
  assertNoWrites(run);
});

test('independent readback: a Qdrant write that reports success but changes nothing is not promoted', async () => {
  const run = await stagedRun();
  run.qdrant.setPayload = async () => { run.qdrant.writes += 1; };
  const receipt = await promote(run, { steps: ['qdrant-tag-mirror'] });
  assert.equal(run.qdrant.writes, 3);
  assert.equal(receipt.status, 'READBACK_MISMATCH');
  assert.equal(receipt.steps['qdrant-tag-mirror'].counts.written, 0);
  assert.equal(has(run, 'qdrant-tag-mirror.promoted.json'), false);
});

test('independent readback: the final Qdrant pass catches a value lost after its batch was confirmed', async () => {
  const run = await stagedRun();
  const read = run.qdrant.read.bind(run.qdrant);
  let reads = 0;
  run.qdrant.read = async (...args) => {
    reads += 1;
    if (reads === 4) delete run.qdrant.points[EG2][3].tags; // preflight, before, after, then the final pass
    return read(...args);
  };
  const receipt = await promote(run, { steps: ['qdrant-tag-mirror'] });
  assert.equal(receipt.status, 'READBACK_MISMATCH');
  assert.equal(receipt.livePersisted, true);
  const { counts } = receipt.steps['qdrant-tag-mirror'];
  assert.deepEqual([counts.written, counts.readbackMatched, counts.readbackMismatched], [3, 2, 1]);
  assert.equal(has(run, 'qdrant-tag-mirror.promoted.json'), false);
});

test('isolation: only the stage scripts and the promoter refer to the staging location', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const { status, stdout, stderr } = spawnSync('git', [
    'grep', '-lE', '--untracked', 'daily-staged|defaultStagedRoot|ATLAS_DAILY_RUN_ID', '--',
    ...['mjs', 'mts', 'cjs', 'js', 'ts', 'svelte', 'py', 'go', 'rs', 'ps1', 'sh', 'json', 'jsonc', 'yaml', 'yml'].map((ext) => `*.${ext}`),
    ':!docs', ':!openspec', ':!.archive', ':!sveltekit-frontend/docs',
  ], { cwd: root, encoding: 'utf8', timeout: 120_000 });
  assert.equal(status, 0, stderr);
  assert.deepEqual(stdout.trim().split('\n').sort(), [
    'scripts/atlas/lib/daily-staged-output-v1.mjs', 'scripts/atlas/promote-daily-staged-output-v1.mjs',
    'scripts/atlas/promote-daily-staged-output-v1.test.mjs', 'scripts/atlas/qdrant-tag-mirror.mjs',
    'scripts/atlas/sync-atlas-feature-map-from-qdrant.mjs', 'sveltekit-frontend/package.json',
    'sveltekit-frontend/scripts/atlas/ast-treesitter-facts.mjs',
  ]);
});

test('incomplete scan: an apply is refused when the staged scan was cut off', async () => {
  const { applyRefusalsV1 } = await import('./promote-daily-staged-output-v1.mjs');
  const reasons = (scope) => applyRefusalsV1({
    manifests: [{ step: 'atlas-feature-map', scope }], runId: 'r', env: {}, admitted: {}, auditReport: { predicates: {} }, nowMs: 0,
  }).filter((reason) => reason.startsWith('STAGED_SCAN_INCOMPLETE'));
  assert.deepEqual(reasons({ scanComplete: false }), ['STAGED_SCAN_INCOMPLETE:atlas-feature-map']);
  assert.deepEqual(reasons({ scanComplete: true }), []);
  assert.deepEqual(reasons(undefined), []);
});
