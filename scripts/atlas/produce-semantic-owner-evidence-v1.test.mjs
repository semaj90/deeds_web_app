import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_ADMISSION_PATH_V1, verifyAdmittedWorkspaceSnapshotV1 } from './lib/admitted-workspace-snapshot-v1.mjs';
import { EG2_REPRESENTATION_ID_V1 as EG2 } from './lib/projection-gate-evidence-v1.mjs';
import { GATE_EVIDENCE_DIR_V1, applyProjectionGateEvidenceV1, semanticLedgerSqlV1 } from './lib/projection-gate-live-evidence-v1.mjs';
import { buildSemanticOwnerEvidenceV1, measureWriterGuardV1, parseArgsV1, writeSemanticOwnerEvidenceV1 } from './produce-semantic-owner-evidence-v1.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const sha = (c) => `sha256:${c.repeat(64)}`;
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const admission = { workspaceRevision: sha('1'), snapshotRevision: sha('2'), generatedAt: '2026-12-24T06:00:00.000Z' };
const fixtureRows = () => ['a', 'b', 'c'].map((id) => ({ id, model: 'eg2@r1', vector: `v-${id}`, ok: true }));

/** Fake database: the ledger digest is computed from its rows, so changing a row changes the digest. */
function fakeDb({ rows = fixtureRows(), registry = [{ verification_status: 'SAMPLE_VERIFIED', artifact_digest: sha('b'), upstream_revision: 'eg2@r1' }], chunks = 5 } = {}) {
  const calls = [];
  return { calls, q: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('atlas_representations')) return { rows: registry.map((r) => ({ representation_id: EG2, ...r })) };
    if (sql.includes('embedding_fp32 IS NULL')) return { rows: [{ row_count: 1 }] };
    assert.equal(sql, semanticLedgerSqlV1(EG2));
    return { rows: [{
      row_count: rows.length, qualified_row_count: rows.filter((r) => r.ok).length, model_revisions: [...new Set(rows.map((r) => r.model))],
      ledger_digest: `sha256:${createHash('sha256').update(JSON.stringify(rows)).digest('hex')}`, cohort_chunk_count: chunks,
    }] };
  } };
}
const build = (db = fakeDb(), over = {}) => buildSemanticOwnerEvidenceV1({ q: db.q, readAdmission: () => ({ verified: true, error: null, admission }), now: () => NOW, ...over });
const audit = async (evidenceDir, db, over = {}) => (await applyProjectionGateEvidenceV1({
  repoRoot: REPO_ROOT, evidenceDir, admission, q: db.q, now: NOW + 1000, predicates: { SEMANTIC_OWNER_PROVEN: { verdict: 'PARTIAL_PROVEN' } }, ...over,
})).SEMANTIC_OWNER_PROVEN.by_representation[EG2];
const scratch = () => mkdtempSync(join(tmpdir(), 'semantic-owner-evidence-'));

test('a produced receipt passes the real evaluator through the audit loader', async () => {
  const root = scratch();
  const result = await build();
  assert.equal(result.status, 'RECEIPT_READY');
  const { path } = writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt: result.receipt, now: NOW });
  assert.equal(path, `${GATE_EVIDENCE_DIR_V1}/SEMANTIC_OWNER_PROVEN.${EG2}.json`);
  const verdict = await audit(resolve(root, GATE_EVIDENCE_DIR_V1), fakeDb());
  assert.equal(verdict.verdict, 'PASS');
  assert.equal(verdict.reason_code, null);
});

test('a ledger row changed after the receipt gives a non-PASS', async () => {
  const root = scratch();
  writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt: (await build()).receipt, now: NOW });
  const rows = fixtureRows();
  rows[1].vector = 'changed';
  const verdict = await audit(resolve(root, GATE_EVIDENCE_DIR_V1), fakeDb({ rows }));
  assert.equal(verdict.verdict, 'PARTIAL_PROVEN');
  assert.equal(verdict.reason_code, 'LEDGER_DIGEST_MISMATCH');
});

test('a receipt goes stale when a new workspace snapshot is admitted', async () => {
  const root = scratch();
  writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt: (await build()).receipt, now: NOW });
  const verdict = await audit(resolve(root, GATE_EVIDENCE_DIR_V1), fakeDb(), { admission: { ...admission, workspaceRevision: sha('9') } });
  assert.equal(verdict.reason_code, 'EVIDENCE_WRONG_WORKSPACE_REVISION');
});

test('coverage is reported beside the receipt, never inside it', async () => {
  const { coverage, receipt } = await build();
  assert.deepEqual([coverage.cohortChunkCount, coverage.chunksWithVector, coverage.chunksWithoutVector, coverage.coveragePercent, coverage.eg2RowsWithoutFp32, coverage.fullCoverage], [5, 3, 2, 60, 1, false]);
  assert.equal('coverage' in receipt, false);
  assert.equal((await build(fakeDb({ chunks: 3 }))).coverage.fullCoverage, true);
});

test('owner qualification and corpus coverage are separate results', async () => {
  const partial = await build();
  assert.deepEqual(partial.ownerQualification, { status: 'QUALIFIED', reason_code: null, rowCount: 3, qualifiedRowCount: 3 });
  assert.deepEqual([partial.coverage.status, partial.coverage.chunksNeedingEmbedding], ['PARTIAL', null]);
  const full = await build(fakeDb({ chunks: 3 }));
  assert.equal(full.coverage.status, 'FULL');
  assert.deepEqual(full.receipt, partial.receipt); // coverage never changes the receipt
  const bad = fixtureRows(); bad[0].ok = false;
  const covered = await build(fakeDb({ rows: bad, chunks: 3 }));
  assert.equal(covered.coverage.status, 'FULL');
  assert.deepEqual([covered.ownerQualification, covered.receipt], [{ status: 'NOT_QUALIFIED', reason_code: 'LIVE_ROWS_UNQUALIFIED' }, null]);
});

test('rows the writer guard would refuse are counted and never gate or enter the receipt', async () => {
  const bytes = Buffer.from('const a = 1;\nconst b = 2;\n');
  const hex = (v) => createHash('sha256').update(v).digest('hex');
  const rev = `sha256:${hex(bytes)}`;
  const row = (id, content) => ({
    id, source_ref: 'a.ts', relative_path: 'a.ts', chunk_id: `fullrepo:a.ts:${id}`, content, content_hash: hex(content), file_content_hash: hex(bytes),
    content_hash_scope: 'chunk', content_hash_algorithm: 'sha256', content_hash_length: 64, content_hash_version: 1, line_start: null, line_end: null,
    workspace_revision: null, source_revision: rev, source_span: null, input_sha256: hex(`a.ts|${content}`), canonical_source_ref: 'a.ts', repo_id: 'deeds-web-app',
    b_source_revision: rev, b_workspace_revision: sha('1'), content_digest: rev, byte_length: String(bytes.length), producer_revision: 'p',
    binding_checksum: hex(`deeds-web-app:${sha('1')}:a.ts:${rev}:${hex(bytes)}:${bytes.length}:p`),
  });
  const measure = (readBytes) => {
    const pages = [[row('1', 'const a = 1;')], [row('2', 'not in the file')], []];
    return measureWriterGuardV1({ q: async (sql) => ({ rows: sql.startsWith('FETCH') ? pages.shift() : [] }), workspaceRevision: sha('1'), readBytes, formatInput: (text, title) => `${title}|${text}` });
  };
  const guard = await measure(() => bytes);
  assert.deepEqual([guard.checked, guard.verified, guard.refused, guard.gating], [2, 1, 1, false]);
  assert.deepEqual(guard.refusalReasons, { CHUNK_CONTENT_NOT_FOUND_IN_SOURCE: 1 });
  assert.equal((await measure(() => { throw new Error('absent'); })).refused, 2);
  const plain = await build();
  const withGuard = await build(fakeDb(), { readWriterGuard: async () => guard });
  assert.equal(plain.writerGuard.status, 'NOT_ASSESSED');
  assert.deepEqual([withGuard.status, withGuard.writerGuard.refused], ['RECEIPT_READY', 1]);
  assert.deepEqual(withGuard.receipt, plain.receipt);
});

test('every failed qualification refuses and returns no receipt', async () => {
  const bad = fixtureRows(); bad[0].ok = false;
  const mixed = fixtureRows(); mixed[0].model = 'eg2@r2';
  const cases = [
    [fakeDb({ rows: bad }), {}, 'LIVE_ROWS_UNQUALIFIED'],
    [fakeDb({ rows: [] }), {}, 'LIVE_COHORT_EMPTY'],
    [fakeDb({ rows: mixed }), {}, 'MODEL_REVISION_MISMATCH'],
    [fakeDb({ registry: [] }), {}, 'REPRESENTATION_REGISTRY_UNVERIFIED'],
    [fakeDb({ registry: [{ verification_status: 'UNVERIFIED', artifact_digest: sha('b') }] }), {}, 'REPRESENTATION_REGISTRY_UNVERIFIED'],
    [fakeDb({ registry: [{ verification_status: 'SAMPLE_VERIFIED', artifact_digest: 'unknown' }] }), {}, 'REPRESENTATION_REGISTRY_UNVERIFIED'],
    [fakeDb({ registry: [{ verification_status: 'SAMPLE_VERIFIED', artifact_digest: sha('b') }] }), {}, 'REGISTRY_MODEL_REVISION_MISMATCH'],
    [fakeDb({ registry: [{ verification_status: 'SAMPLE_VERIFIED', artifact_digest: sha('b'), upstream_revision: 'eg2@r2' }] }), {}, 'REGISTRY_MODEL_REVISION_MISMATCH'],
    [fakeDb(), { hashFile: () => null }, 'WRITER_FILE_MISMATCH'],
  ];
  for (const [db, over, reason] of cases) {
    const result = await build(db, over);
    assert.deepEqual([result.status, result.reason_code, result.receipt], ['REFUSED', reason, null]);
  }
});

test('an unverified or changing admission refuses', async () => {
  const db = fakeDb();
  const unverified = await build(db, { readAdmission: () => ({ verified: false, error: 'ADMITTED_SNAPSHOT_INVALID', admission }) });
  assert.equal(unverified.reason_code, 'ADMISSION_NOT_VERIFIED:ADMITTED_SNAPSHOT_INVALID');
  assert.equal(db.calls.length, 0);
  let reads = 0;
  const changed = await build(fakeDb(), { readAdmission: () => ({ verified: true, error: null, admission: reads++ ? { ...admission, snapshotRevision: sha('8') } : admission }) });
  assert.deepEqual([changed.reason_code, changed.receipt], ['ADMISSION_CHANGED_DURING_READ', null]);
});

test('an existing receipt is archived byte for byte, and a failed archive leaves it in place', async () => {
  const root = scratch();
  const { receipt } = await build();
  const path = resolve(root, GATE_EVIDENCE_DIR_V1, `SEMANTIC_OWNER_PROVEN.${EG2}.json`);
  assert.equal(writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt, now: NOW }).archivedTo, null);
  writeFileSync(path, 'older receipt');
  const { archivedTo } = writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt, now: NOW });
  assert.match(archivedTo, /^docs\/reports\/archive\/2026-12-24T12-00-00-000Z\//);
  assert.equal(readFileSync(resolve(root, archivedTo), 'utf8'), 'older receipt');
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), receipt);
  writeFileSync(path, 'newer receipt');
  assert.throws(() => writeSemanticOwnerEvidenceV1({ repoRoot: root, receipt, now: NOW }), /EEXIST/);
  assert.equal(readFileSync(path, 'utf8'), 'newer receipt');
  assert.equal(readFileSync(resolve(root, archivedTo), 'utf8'), 'older receipt');
  assert.equal(readdirSync(dirname(path)).length, 1);
});

test('only --write is accepted, and printing is the default', () => {
  assert.deepEqual(parseArgsV1([]), { write: false });
  assert.deepEqual(parseArgsV1(['--write']), { write: true });
  for (const args of [['--workspace-revision=x'], ['--write', '--write'], ['x']]) assert.throws(() => parseArgsV1(args), /USAGE/);
});

test('snapshot verification accepts a sealed snapshot and rejects each broken binding', () => {
  const digest = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
  const verify = ({ admission: a = {}, snapshot: s = {} } = {}) => {
    const root = scratch();
    const sources = [{ repositoryId: 'repo:root', sourceRef: 'a.ts', repositoryRelativePath: 'a.ts', sourceIdentityKey: 'repo:root:a.ts', sourceRevision: sha('3'), byteLength: 1 }];
    const body = { sources, violations: [], sourceMembershipChecksum: digest(['repo:root:a.ts']), sourceContentChecksum: digest([['repo:root:a.ts', sha('3'), 1]]) };
    const snapshot = { schema: 'atlas.workspace-source-snapshot-capture.v1', snapshotRevision: digest(body), workspaceRevision: null, status: 'CAPTURE_VERIFIED_REQUIRES_PROCESSING_READBACK', canonicalAuthority: false, datastoreWritesPerformed: false, ...body, ...s };
    mkdirSync(resolve(root, 'docs/reports/workspace-source-snapshots'), { recursive: true });
    writeFileSync(resolve(root, 'docs/reports/workspace-source-snapshots/s.json'), JSON.stringify(snapshot));
    writeFileSync(resolve(root, WORKSPACE_ADMISSION_PATH_V1), JSON.stringify({ status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED', authority: true, workspaceRevision: sha('1'), snapshotRevision: digest(body), snapshotMembershipChecksum: body.sourceMembershipChecksum, manifestPath: 'docs/reports/workspace-source-snapshots/s.json', ...a }));
    return verifyAdmittedWorkspaceSnapshotV1(root);
  };
  const good = verify();
  assert.deepEqual([good.verified, good.error, good.rootSourceRevisionByRef.get('a.ts')], [true, null, sha('3')]);
  assert.equal(verify({ admission: { authority: false } }).error, 'ADMISSION_BINDING_INVALID');
  assert.equal(verify({ admission: { workspaceRevision: null } }).error, 'ADMISSION_BINDING_INVALID');
  assert.equal(verify({ admission: { manifestPath: 'elsewhere.json' } }).error, 'MANIFEST_OUTSIDE_SNAPSHOT_ROOT');
  assert.equal(verify({ admission: { snapshotRevision: sha('0') } }).error, 'ADMITTED_SNAPSHOT_INVALID');
  assert.equal(verify({ snapshot: { sources: [] } }).error, 'ADMITTED_SNAPSHOT_INVALID');
  assert.equal(verifyAdmittedWorkspaceSnapshotV1(scratch()).verified, false);
});

test('the script opens a read-only transaction and never commits', () => {
  const source = readFileSync(resolve(REPO_ROOT, 'scripts/atlas/produce-semantic-owner-evidence-v1.mjs'), 'utf8');
  assert.match(source, /BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
  assert.doesNotMatch(source, /COMMIT/);
  assert.equal(existsSync(resolve(REPO_ROOT, WORKSPACE_ADMISSION_PATH_V1)), true);
});
