import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { utf16OffsetToUtf8Byte } from './tree-sitter-coordinate-v1.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(new URL('../../../sveltekit-frontend/package.json', import.meta.url));
const { parse, Lang } = require('@ast-grep/napi');
const cliRequire = createRequire(new URL('../../../package.json', import.meta.url));
const cli = path.join(path.dirname(cliRequire.resolve('@ast-grep/cli/package.json')),
  process.platform === 'win32' ? 'ast-grep.exe' : 'ast-grep');
const fixtures = [
  'export function target() { return 1; }',
  '// π🧭\r\nexport function étape() { return "é"; }',
  '// 😀\nfunction f() { return "漢字"; }\nfunction g() {}',
];

test('CLI, N-API and Python AST-grep agree on source-qualified UTF-8 function spans', () => {
  const version = spawnSync(cli, ['--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0, String(version.error));
  assert.equal(version.stdout.trim(), 'ast-grep 0.45.3');
  const python = process.platform === 'win32' ? 'py' : 'python3';
  const args = process.platform === 'win32' ? ['-3.13'] : [];
  const code = [
    'import json,sys',
    'from ast_grep_py import SgRoot',
    'from miniforge_nlp_sidecar import _node_byte_span',
    'sources=json.load(sys.stdin)',
    'out=[]',
    'for source in sources:',
    ' root=SgRoot(source,"typescript").root()',
    ' out.append([{"text":n.text(), **_node_byte_span(source,n)} for n in root.find_all(kind="function_declaration")])',
    'print(json.dumps(out))',
  ].join('\n');
  const result = spawnSync(python, [...args, '-c', code], {
    cwd: root, input: JSON.stringify(fixtures), encoding: 'utf8', timeout: 60000,
    env: { ...process.env, PYTHONPATH: fileURLToPath(new URL('../../../python/', import.meta.url)), PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  const pythonRows = JSON.parse(result.stdout);
  const nodeRows = fixtures.map(source => parse(Lang.TypeScript, source).root()
    .findAll({ rule: { kind: 'function_declaration' } }).map(node => {
      const range = node.range();
      const byteStart = utf16OffsetToUtf8Byte(source, range.start.index);
      const byteEnd = utf16OffsetToUtf8Byte(source, range.end.index);
      assert.notEqual(byteStart, null);
      assert.notEqual(byteEnd, null);
      assert.equal(Buffer.from(source).subarray(byteStart, byteEnd).toString('utf8'), node.text());
      return { text: node.text(), byteStart, byteEnd };
    }));
  assert.deepEqual(nodeRows.map(rows => rows.length), [1, 1, 2]);
  assert.deepEqual(nodeRows, pythonRows);
  for (const [i, source] of fixtures.entries()) {
    const cliResult = spawnSync(cli, ['run', '--kind', 'function_declaration', '--lang', 'ts', '--stdin', '--json=compact'],
      { input: source, encoding: 'utf8', timeout: 15000 });
    assert.equal(cliResult.status, 0, cliResult.stderr);
    const rows = JSON.parse(cliResult.stdout).map(node => {
      const { start: byteStart, end: byteEnd } = node.range.byteOffset;
      assert.equal(Buffer.from(source).subarray(byteStart, byteEnd).toString('utf8'), node.text);
      return { text: node.text, byteStart, byteEnd };
    });
    assert.deepEqual(rows, nodeRows[i]);
  }
});
