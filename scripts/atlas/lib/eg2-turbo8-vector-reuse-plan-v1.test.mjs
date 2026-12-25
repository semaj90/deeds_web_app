import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { CHUNK_TEXT_CLASSES_V1, chunkTextGroupV1, openBoundFileV1 } from './chunk-text-in-file-v1.mjs';
import {
  assessServingV1, buildReusePayloadV1, classifyRebindPointV1, classifyReuseMetadataV1, EG2_TURBO8_TARGETS_V1, mrl512PrefixV1,
  planBatchesV1, qualifyReuseTextV1, sha256Hex, verifyReuseRowV1, verifyReuseTextV1,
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

const fileOf = (value) => { const bytes = Buffer.from(value); return openBoundFileV1(bytes, `sha256:${sha256Hex(bytes)}`); };
const textCheck = (content, file, source_ref = 'a.ts') => verifyReuseTextV1(row({ content, source_ref }), typeof file === 'string' ? fileOf(file) : file);

for (const [name, content, file, expected, ref] of [
  ['exact text', 'b\n  c', 'a\nb\n  c\nd\n', null],
  ['exact CRLF text', 'a\r\nb', 'a\r\nb\r\n', null],
  ['a chunk without the BOM of its file', 'a\nb', '\uFEFFa\nb\n', null],
  ['a chunk that keeps the BOM of its file', '\uFEFFa', '\uFEFFa\n', null],
  ['overlapping and repeated text', 'x\ny', 'x\ny\nx\ny\n', null],
  ['multi-byte text', 'é😀', 'aé😀b', null],
  ['LF chunk of a CRLF file', 'a\nb', 'a\r\nb\r\n', 'TEXT_LINE_ENDINGS_DIFFER'],
  ['added outer whitespace', 'a\n\n', 'a', 'TEXT_EDGE_WHITESPACE_DIFFERS'],
  ['a BOM the file does not have', '\uFEFFa', 'a', 'TEXT_EDGE_WHITESPACE_DIFFERS'],
  ['reindented text', 'a\nb', 'a\n    b', 'TEXT_INNER_WHITESPACE_DIFFERS'],
  ['a built JSON section', '[a.json] .k:\n{}', '{"k":{}}', 'TEXT_IS_FORMATTED_JSON_SECTION', 'a.json'],
  ['the same header outside JSON', '[a.ts] .k:\n{}', '{"k":{}}', 'TEXT_NOT_IN_FILE'],
  ['joined lines that are apart in the file', 'a\nc', 'a\nb\nc', 'TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER'],
  ['text of another version', 'old()', 'new()', 'TEXT_NOT_IN_FILE'],
  ['blank text', ' \n', 'a', 'TEXT_MISSING'],
]) test(`text check: ${name} -> ${expected ?? 'planned'}`, () => assert.equal(textCheck(content, file, ref), expected));

test('file bytes must match the bound digest before any text is compared', () => {
  assert.equal(textCheck('a', openBoundFileV1(Buffer.from('a'), rev('0'))), 'FILE_BYTES_DIFFER_FROM_BOUND_DIGEST');
  assert.equal(textCheck('a', openBoundFileV1(null, rev('0'))), 'FILE_UNREADABLE');
  assert.equal(textCheck('a', fileOf(Uint8Array.of(0x61, 0xff))), 'FILE_NOT_UTF8');
});

const qualify = (content, file) => qualifyReuseTextV1(row({ content, source_revision: `sha256:${sha256Hex(Buffer.from(file))}` }), fileOf(file));

test('a line-ending-only match is accepted with its raw span, and never as exact', () => {
  const found = qualify('b\nc', 'a\r\nb\r\nc\r\n');
  assert.equal(found.match, 'CRLF_TO_LF');
  assert.deepEqual([found.span.startByte, found.span.endByte, found.span.chunkRecipeRevision], [3, 7, 'crlf_to_lf_v1']);
  assert.equal(found.span.rawSpanSha256, `sha256:${sha256Hex('b\r\nc')}`);
  assert.equal(found.span.chunkContentSha256, `sha256:${sha256Hex('b\nc')}`);
  assert.deepEqual(qualify('a\r\nb', 'a\r\nb'), { match: 'EXACT' });
});

test('line-ending matches the span owner cannot place stay refused with its reason', () => {
  assert.deepEqual(qualify('a\nb', 'a\r\nb\r\na\r\nb'), { refused: 'LINE_ENDINGS_CHUNK_CONTENT_AMBIGUOUS_IN_SOURCE' });
  assert.deepEqual(qualify('a\r\nb\nc', 'a\r\nb\r\nc'), { refused: 'LINE_ENDINGS_CHUNK_CONTENT_NOT_FOUND_IN_SOURCE' });
  // The row is bound to another digest than the file, so the span readback refuses it.
  assert.match(qualifyReuseTextV1(row({ content: 'a\nb' }), fileOf('a\r\nb')).refused, /^LINE_ENDINGS_SPAN_/);
});

test('no other refusal is loosened', () => {
  for (const [content, file, refused] of [['a\n\n', 'a', 'TEXT_EDGE_WHITESPACE_DIFFERS'], ['a\nb', 'a\n    b', 'TEXT_INNER_WHITESPACE_DIFFERS'],
    ['a\nc', 'a\nb\nc', 'TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER'], ['old()', 'new()', 'TEXT_NOT_IN_FILE']]) assert.deepEqual(qualify(content, file), { refused });
});

test('every text class has one audit group, and unreadable or changed files are never called wrong', () => {
  const groups = Object.groupBy(CHUNK_TEXT_CLASSES_V1, chunkTextGroupV1);
  assert.deepEqual(groups.WRONG, ['TEXT_LINES_IN_FILE_BUT_NOT_TOGETHER', 'TEXT_NOT_IN_FILE']);
  assert.deepEqual(groups.NOT_CHECKABLE, ['TEXT_MISSING', 'FILE_NOT_UTF8', 'FILE_UNREADABLE', 'FILE_BYTES_DIFFER_FROM_BOUND_DIGEST']);
  assert.equal(groups.NEAR.length, 4);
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
