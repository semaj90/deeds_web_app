import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alignCandidatesV1 } from './align-task-function-candidates-v1.mts';

test('aligns by byte span and flags stale rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'align-fn-'));
  const source = '// é\nexport function run(a: number) {\n  return a;\n}\nconst limit = 3;\n';
  fs.writeFileSync(path.join(dir, 'a.ts'), source);
  const revision = `sha256:${createHash('sha256').update(source).digest('hex')}`;
  const row = (symbolName: string, sourceRef = 'a.ts', registrySourceRevision: string | null = revision) =>
    ({ symbolName, sourceRef, registrySourceRevision });
  const out = alignCandidatesV1(
    [row('run'), row('run', 'a.ts', 'sha256:old'), row('limit'), row('gone'), row('run', 'missing.ts'), row('f', 'k.py')], dir);
  assert.deepEqual(out.map((r) => r.alignment), ['ALIGNED_SAME_REVISION', 'ALIGNED_FILE_CHANGED', 'NOT_A_FUNCTION',
    'NAME_NOT_FOUND', 'FILE_MISSING', 'NOT_TSJS']);
  const d = out[0].declaration!;
  assert.match(Buffer.from(source).subarray(d.startByte, d.endByte).toString(), /^export function run[\s\S]*\}$/);
  assert.equal(d.startLine, 2);
});
