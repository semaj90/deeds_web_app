import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assessServingV1, buildReusePayloadV1, classifyRebindPointV1, classifyReuseMetadataV1, EG2_TURBO8_TARGETS_V1, mrl512PrefixV1,
  planBatchesV1, sha256Hex, verifyReuseRowV1,
} from './eg2-turbo8-vector-reuse-plan-v1.mjs';

const rev = (c) => `sha256:${c.repeat(64)}`;
const vector = Array.from({ length: 768 }, () => 1 / Math.sqrt(768));
const row = (over = {}) => ({
  id: '00000000-0000-4000-8000-000000000001', has_fp32: true, source_ref: 'a.ts', relative_path: 'a.ts',
  source_revision: rev('a'), bound_today: true, workspace_revision: rev('b'), content: '\uFEFF const x = 1;\n',
  content_hash: 'c'.repeat(64), embedding_content_hash: 'c'.repeat(64), input_sha256: sha256Hex('title: a.ts | text: const x = 1;'),
  input_truncated: false, representation_id: 'semantic_768_eg2_trt_rtx_v1',
  model_revision: `eg2-trt-epcontext@${rev('d')}`, embedding_text: JSON.stringify(vector), ...over,
});
const today = new Map([['a.ts', rev('a')]]);
const scope = { workspaceId: 'w', workspaceRevision: rev('b'), representationRevision: rev('e') };

test('an unchanged, linked, untruncated row is eligible', () => assert.equal(classifyReuseMetadataV1(row(), today), 'ELIGIBLE'));

for (const [over, reason] of [
  [{ id: 'legacy-1' }, 'POINT_ID_NOT_A_PG_UUID'], [{ has_fp32: false }, 'NO_FP32_VECTOR'],
  [{ source_ref: null }, 'CHUNK_HAS_NO_SOURCE_REF'], [{ source_ref: 'b.ts' }, 'FILE_NOT_IN_TODAYS_SNAPSHOT'],
  [{ source_revision: null }, 'CHUNK_HAS_NO_SOURCE_REVISION'], [{ source_revision: rev('f') }, 'FILE_CHANGED_SINCE_CHUNKING'],
  [{ bound_today: false }, 'NO_SOURCE_LINK_AT_TODAYS_WORKSPACE'], [{ relative_path: 'src/a.ts' }, 'PATH_DIFFERS_FROM_SOURCE_REF'],
  [{ embedding_content_hash: '0'.repeat(64) }, 'CHUNK_CHANGED_SINCE_EMBEDDING'], [{ content_hash: 'ab'.repeat(8), embedding_content_hash: 'ab'.repeat(8) }, 'LEGACY_OR_MISSING_CONTENT_HASH'],
  [{ input_sha256: null }, 'NO_INPUT_HASH'],
  [{ input_truncated: true }, 'INPUT_WAS_TRUNCATED'], [{ input_truncated: null }, 'INPUT_WAS_TRUNCATED'],
]) test(`excludes ${reason} ${JSON.stringify(over)}`, () => assert.equal(classifyReuseMetadataV1(row(over), today), reason));

test('verifies the input hash with JavaScript trim rules and rejects bad vectors', () => {
  assert.equal(verifyReuseRowV1(row()), null);
  assert.equal(verifyReuseRowV1(row({ content: 'const x = 2;' })), 'INPUT_HASH_MISMATCH');
  assert.equal(verifyReuseRowV1(row({ embedding_text: JSON.stringify(vector.map((v) => v * 2)) })), 'EG2_FP32_VECTOR_NOT_NORMALIZED');
  assert.equal(verifyReuseRowV1(row({ embedding_text: JSON.stringify(vector.slice(1)) })), 'EG2_FP32_VECTOR_SHAPE_OR_VALUE_INVALID');
  assert.equal(verifyReuseRowV1(row({ embedding_text: '[NaN]' })), 'EG2_FP32_VECTOR_ENCODING_INVALID');
});

test('the 512 prefix is renormalized', () => {
  const prefix = mrl512PrefixV1(vector);
  assert.equal(prefix.length, 512);
  assert.ok(Math.abs(prefix.reduce((s, v) => s + v * v, 0) - 1) < 1e-12);
  assert.throws(() => mrl512PrefixV1(Array(768).fill(0)), /ZERO_NORM/);
});

test('payloads carry the workspace and FP32 identity, and only the 512 one names its parent', () => {
  const [full, mrl] = EG2_TURBO8_TARGETS_V1.map((t) => buildReusePayloadV1(row(), t, scope));
  assert.equal(full.pg_id, row().id);
  assert.equal(full.workspace_revision, rev('b'));
  assert.equal(full.projection_input_precision, 'FP32');
  assert.equal(full.projection_revision, mrl.projection_revision);
  assert.equal('mrl_parent_representation_id' in full, false);
  assert.equal(mrl.mrl_parent_representation_id, 'semantic_768_eg2_trt_rtx_v1');
  assert.throws(() => buildReusePayloadV1(row({ workspace_revision: rev('9') }), EG2_TURBO8_TARGETS_V1[0], scope), /WORKSPACE_BINDING_REQUIRED/);
});

test('a stored point is only rebindable when its own identity matches the row', () => {
  const target = EG2_TURBO8_TARGETS_V1[0];
  const point = buildReusePayloadV1(row(), target, scope);
  assert.equal(classifyRebindPointV1(point, row(), target), 'IDENTITY_MATCHES');
  assert.equal(classifyRebindPointV1(point, row(), EG2_TURBO8_TARGETS_V1[1]), 'POINT_REPRESENTATION_DIFFERS');
  for (const [field, reason] of [['model_revision', 'POINT_MODEL_DIFFERS'], ['input_sha256', 'POINT_INPUT_HASH_DIFFERS'],
    ['content_hash', 'POINT_CONTENT_HASH_DIFFERS'], ['source_revision', 'POINT_SOURCE_DIFFERS']]) {
    assert.equal(classifyRebindPointV1({ ...point, [field]: 'other' }, row(), target), reason);
  }
});

test('code_text is cut by character, as PostgreSQL LEFT does', () => {
  const payload = buildReusePayloadV1(row({ content: '😀'.repeat(8193) }), EG2_TURBO8_TARGETS_V1[0], scope);
  assert.equal([...payload.code_text].length, 8192);
});

test('batches do not depend on input order, and duplicate IDs are refused', () => {
  assert.deepEqual(planBatchesV1(['b', 'a', 'c'], 2), planBatchesV1(['c', 'b', 'a'], 2));
  assert.deepEqual(planBatchesV1(['b', 'a', 'c'], 2).map((b) => b.points), [2, 1]);
  assert.throws(() => planBatchesV1(['a', 'a'], 2), /DUPLICATE/);
});

test('serving stays blocked until both mappings and the existing points move', () => {
  const mappings = EG2_TURBO8_TARGETS_V1.map((t) => ({ collection_name: t.collection, vector_name: 'content', workspace_revision: rev('9') }));
  assert.equal(assessServingV1({ mappings, workspaceRevision: rev('b'), restampPoints: 5 }).length, 3);
  assert.equal(assessServingV1({ mappings: [], workspaceRevision: rev('b'), restampPoints: 0 }).length, 2);
  assert.deepEqual(assessServingV1({ mappings: mappings.map((m) => ({ ...m, workspace_revision: rev('b') })), workspaceRevision: rev('b'), restampPoints: 0 }), []);
});

test('the planner command contains no write path', () => {
  const source = readFileSync(new URL('../plan-eg2-turbo8-vector-reuse-v1.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /'(PUT|PATCH|DELETE)'|points\/(delete|payload|vectors)|\b(INSERT|UPDATE|DELETE FROM|TRUNCATE)\b/);
  assert.match(source, /READ ONLY/);
});
