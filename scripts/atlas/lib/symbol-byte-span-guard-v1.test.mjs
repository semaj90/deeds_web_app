import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
  assert.equal(checkSymbolByteSpanV1({ ...base, sourceRevision: '0'.repeat(64), startByte: 0, endByte: 1 }), 'SOURCE_BYTES_UNAVAILABLE');
});

test('reads the recorded revision from git history after the file changes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'span-guard-git-'));
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args]);
  const text = 'function f() {}\n';
  fs.writeFileSync(path.join(root, 'a.ts'), text);
  git('init', '-q'); git('add', 'a.ts'); git('commit', '-q', '-m', 'one');
  fs.writeFileSync(path.join(root, 'a.ts'), 'changed\n');
  assert.equal(checkSymbolByteSpanV1({ root, sourceRef: 'a.ts', sourceRevision: `sha256:${sha(text)}`,
    startByte: 0, endByte: 15, declarationHash: sha(text.slice(0, 15)) }), 'VERIFIED');
});

test('handles surrogate pairs and CRLF line endings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'span-guard-emoji-'));
  const declaration = 'function g() {\r\n}';
  const text = `// 😀😀\r\n${declaration}\r\n`;
  fs.writeFileSync(path.join(root, 'a.ts'), text);
  const base = { root, sourceRef: 'a.ts', sourceRevision: sha(text), declarationHash: sha(declaration) };
  const utf16 = text.indexOf(declaration);
  const bytes = Buffer.byteLength(text.slice(0, utf16));
  const at = (start) => checkSymbolByteSpanV1({ ...base, startByte: start, endByte: start + Buffer.byteLength(declaration) });
  assert.equal(at(bytes), 'VERIFIED');
  assert.equal(at(utf16), 'SPAN_HASH_MISMATCH');
});

test('refuses traversal, malformed hashes and missing or empty ranges', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'span-guard-bad-'));
  const text = 'function f() {}\n';
  fs.writeFileSync(path.join(root, 'a.ts'), text);
  const good = { root, sourceRef: 'a.ts', sourceRevision: sha(text), declarationHash: sha(text.slice(0, 15)), startByte: 0, endByte: 15 };
  const check = (patch) => checkSymbolByteSpanV1({ ...good, ...patch });
  assert.equal(check({}), 'VERIFIED');
  for (const sourceRef of ['../a.ts', '/a.ts', 'C:/a.ts', 'x\\a.ts', '']) assert.equal(check({ sourceRef }), 'SOURCE_PATH_INVALID', sourceRef);
  assert.equal(check({ sourceRevision: null }), 'SOURCE_REVISION_INVALID');
  assert.equal(check({ declarationHash: null }), 'DECLARATION_HASH_INVALID');
  assert.equal(check({ startByte: null }), 'SPAN_OUT_OF_RANGE');
  assert.equal(check({ endByte: 0 }), 'SPAN_OUT_OF_RANGE');
  assert.equal(check({ endByte: 1e6 }), 'SPAN_OUT_OF_RANGE');
});
