import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSymbolByteSpanV1 } from './symbol-byte-span-guard-v1.mjs';

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

test('accepts byte offsets and refuses character offsets after a multi-byte character', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'span-guard-'));
  const declaration = 'function f() {}';
  const text = `// é —\n${declaration}\n`;
  fs.writeFileSync(path.join(root, 'a.ts'), text);
  const base = { root, sourceRef: 'a.ts', sourceRevision: `sha256:${sha(text)}`, declarationHash: sha(declaration) };
  const chars = text.indexOf(declaration);
  const bytes = Buffer.byteLength(text.slice(0, chars));
  const at = (start) => checkSymbolByteSpanV1({ ...base, startByte: start, endByte: start + declaration.length });
  assert.equal(at(bytes), 'VERIFIED');
  assert.equal(at(chars), 'SPAN_HASH_MISMATCH');
  assert.equal(checkSymbolByteSpanV1({ ...base, sourceRevision: 'sha256:00', startByte: 0, endByte: 1 }), 'SOURCE_BYTES_UNAVAILABLE');
});
