// Read-only. Parses every tracked .svelte file with the Svelte compiler and with the :8095 sidecar's
// tree-sitter grammar, and lists files the compiler accepts but the grammar does not.
// Exit 1 when such files exist. Usage (repo root): node scripts/atlas/check-svelte-grammar-coverage-v1.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('sveltekit-frontend/package.json'));
const { parse, VERSION } = require('svelte/compiler');
const files = execFileSync('git', ['ls-files', 'sveltekit-frontend/src/*.svelte'], { encoding: 'utf8' })
  .split('\n').filter(Boolean);
const rows = [];
let compilerRejected = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  try { parse(source, { modern: true }); } catch { compilerRejected += 1; continue; }
  rows.push(JSON.stringify({ file, source }));
}

const python = `
import sys, json
sys.path.insert(0, '/app/python')
import miniforge_nlp_sidecar as m
failed, tolerated = [], 0
for line in sys.stdin.buffer:
    d = json.loads(line)
    tree, swapped = m._parse_svelte_tolerant(d['source'].encode())
    tolerated += bool(swapped)
    if tree.root_node.has_error:
        failed.append(d['file'])
print(json.dumps({'tolerated': tolerated, 'failed': failed}))
`;
const run = spawnSync('docker', ['exec', '-i', 'miniforge-nlp-sidecar', 'python', '-c', python],
  { input: rows.join('\n'), encoding: 'utf8', maxBuffer: 1 << 28, timeout: 600_000 });
if (run.status !== 0) {
  console.error(run.stderr || run.error?.message);
  process.exit(2);
}
const result = JSON.parse(run.stdout.trim().split('\n').pop());
console.log(JSON.stringify({ svelteVersion: VERSION, files: files.length, compilerRejected,
  grammarToleratedBareChar: result.tolerated, grammarMissed: result.failed.length }));
for (const file of result.failed) console.log(file);
process.exit(result.failed.length ? 1 : 0);
