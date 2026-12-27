import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { parseSourceV1, proposeParameterTuplesV1, type SignatureRowV1 } from './propose-funkg02-function-parameter-tuples-v1.mts';

const sha = (b: string | Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');

// Non-ASCII text before the declaration makes UTF-16 and UTF-8 offsets differ.
const code = [
  '// café 🚀',
  'export async function load(id: string, limit = 5) {',
  '  return [id].map((item) => item);',
  '}',
  '',
].join('\n');
const bytes = Buffer.from(code, 'utf8');
const from = bytes.indexOf('export');
const to = bytes.lastIndexOf('}') + 1;

const row = (over: Partial<SignatureRowV1> = {}): SignatureRowV1 => ({
  symbol_version_id: 'v1',
  stable_symbol_id: 's1',
  source_ref: 'x.ts',
  source_revision: sha(bytes),
  workspace_revision: 'sha256:w',
  packet_key: null,
  qualified_name: 'load',
  byte_start: from,
  byte_end: to,
  declaration_sha256: sha(bytes.subarray(from, to)),
  parameters: [{ ordinal: 0, name: 'id' }, { ordinal: 1, name: 'limit' }],
  parser_revision: 'ts-test',
  ...over,
});

test('emits one tuple per parameter with exact UTF-8 byte spans', () => {
  const result = proposeParameterTuplesV1(row(), parseSourceV1('x.ts', bytes), 'sha256:p');
  assert.equal(result.refused, null);
  assert.deepEqual(
    result.tuples.map((t) => bytes.subarray(t.evidenceSpan!.start, t.evidenceSpan!.end).toString('utf8')),
    ['id: string', 'limit = 5'],
  );
  assert.deepEqual(result.tuples.map((t) => t.participants.length), [3, 2]);
  assert.ok(result.tuples.every((t) => t.evidenceState === 'GATED' && t.confidence === 0));
});

test('refuses parameters taken from an inner callback', () => {
  const result = proposeParameterTuplesV1(row({ parameters: [{ ordinal: 0, name: 'item' }] }), parseSourceV1('x.ts', bytes), 'sha256:p');
  assert.equal(result.refused, 'PARAMETERS_DISAGREE');
});

test('refuses a changed source file and a changed declaration span', () => {
  const source = parseSourceV1('x.ts', bytes);
  assert.equal(proposeParameterTuplesV1(row({ source_revision: 'sha256:old' }), source, 'p').refused, 'SOURCE_REVISION_STALE');
  assert.equal(proposeParameterTuplesV1(row({ byte_end: to - 1 }), source, 'p').refused, 'DECLARATION_SPAN_MISMATCH');
});
