// Fixtures are built under os.tmpdir() and left there; the repository's .tmp is never read.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildTmpScriptInventory } from './audit-tmp-script-inventory-v1.mjs';

const MODULE = fileURLToPath(new URL('./audit-tmp-script-inventory-v1.mjs', import.meta.url));

async function fixture(files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tmp-inventory-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

test('missing directories give an empty inventory with the fixed shape', async () => {
  assert.deepEqual(await buildTmpScriptInventory({ repoRoot: await fixture() }), {
    schema: 'atlas.tmp-script-inventory.v1',
    total: 0,
    groups: [],
    similarNameTotal: 0,
    similarNameSamples: [],
    writeLikeTotal: 0,
    duplicateSets: [],
    truncated: false,
    heuristicsOnly: true,
    readOnly: true,
    writesPerformed: false,
    canonicalAuthority: false,
  });
});

test('scans only the three directories and the listed extensions', async () => {
  const repoRoot = await fixture({
    '.tmp/a.py': '1',
    '.tmp/atlas/b.mjs': '2',
    '.tmp/review/c.cjs': '3',
    '.tmp/d.mts': '4',
    '.tmp/e.ps1': '5',
    '.tmp/skip.sql': 'x',
    '.tmp/skip.ts': 'x',
    '.tmp/skip.js': 'x',
    '.tmp/skip.md': 'x',
    '.tmp/nested/deep.py': 'x',
    '.tmp/atlas/nested/deep.py': 'x',
  });
  assert.equal((await buildTmpScriptInventory({ repoRoot })).total, 5);
});

test('groups by first word, counts similar names and write-like text, reports no content', async () => {
  const repoRoot = await fixture({
    'scripts/atlas/check-graph-parity-v1.mjs': '',
    'scripts/atlas/only-in-test.test.mjs': '',
    '.tmp/verify-graph-parity.mjs': 'const SECRET = 1;',
    '.tmp/check-graph-parity.mjs': '',
    '.tmp/_build-x.py': 'p.write_text("y")',
    '.tmp/fix-y.cjs': 'insert into t values (1)',
    '.tmp/smoke.mts': '',
    '.tmp/backfill.ps1': 'x | Out-File y',
    '.tmp/only-in-test.py': '',
  });
  const result = await buildTmpScriptInventory({ repoRoot });
  const groups = Object.fromEntries(result.groups.map(({ group, ...rest }) => [group, rest]));
  assert.deepEqual(groups, {
    check: { files: 2, similarName: 2, writeLike: 0 },
    'build output': { files: 1, similarName: 0, writeLike: 1 },
    'edit files': { files: 1, similarName: 0, writeLike: 1 },
    trial: { files: 1, similarName: 0, writeLike: 0 },
    'run or ingest': { files: 1, similarName: 0, writeLike: 1 },
    other: { files: 1, similarName: 0, writeLike: 0 },
  });
  // verify-graph-parity shares 2 of 4 tokens: exactly the 0.5 floor.
  assert.equal(result.similarNameTotal, 2);
  assert.deepEqual(result.similarNameSamples, [
    { file: '.tmp/check-graph-parity.mjs', similarTo: 'scripts/atlas/check-graph-parity-v1.mjs' },
    { file: '.tmp/verify-graph-parity.mjs', similarTo: 'scripts/atlas/check-graph-parity-v1.mjs' },
  ]);
  assert.equal(result.writeLikeTotal, 3);
  assert.equal(result.truncated, false);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
});

test('finds byte-identical sets and bounds output by sampleLimit', async () => {
  const repoRoot = await fixture({
    'scripts/atlas/alpha-beta.mjs': '',
    '.tmp/alpha-beta.py': 'same',
    '.tmp/atlas/alpha-beta.mjs': 'same',
    '.tmp/review/alpha-beta.cjs': 'same',
    '.tmp/p.py': 'pair',
    '.tmp/q.py': 'pair',
  });
  const full = await buildTmpScriptInventory({ repoRoot });
  assert.equal(full.truncated, false);
  assert.equal(full.duplicateSets.length, 2);
  const triple = full.duplicateSets.find((set) => set.files.length === 3);
  assert.equal(triple.sha256, createHash('sha256').update('same').digest('hex'));
  assert.deepEqual(triple.files, ['.tmp/alpha-beta.py', '.tmp/atlas/alpha-beta.mjs', '.tmp/review/alpha-beta.cjs']);

  const bounded = await buildTmpScriptInventory({ repoRoot, sampleLimit: 1 });
  assert.equal(bounded.truncated, true);
  assert.equal(bounded.similarNameTotal, 3);
  assert.equal(bounded.similarNameSamples.length, 1);
  assert.equal(bounded.duplicateSets.length, 1);
  assert.equal(bounded.duplicateSets[0].files.length, 1);
  await assert.rejects(buildTmpScriptInventory({ repoRoot, sampleLimit: -1 }), TypeError);
});

test('text heuristic stops at the byte cap and flags truncation', async () => {
  const repoRoot = await fixture({ '.tmp/big.py': `${' '.repeat(2 * 1024 * 1024)}writeFileSync` });
  const result = await buildTmpScriptInventory({ repoRoot });
  assert.equal(result.writeLikeTotal, 0);
  assert.equal(result.truncated, true);
});

test('does not follow a linked directory', async () => {
  const outside = await fixture({ 'x.py': '1' });
  const repoRoot = await fixture({ '.tmp/a.py': '1' });
  await symlink(outside, join(repoRoot, '.tmp', 'atlas'), 'junction');
  assert.equal((await buildTmpScriptInventory({ repoRoot })).total, 1);
});

test('CLI prints JSON and refuses to overwrite --out', async () => {
  const repoRoot = await fixture({ '.tmp/a.py': '1' });
  const script = join(repoRoot, 'scripts', 'atlas', 'inventory.mjs');
  await mkdir(dirname(script), { recursive: true });
  await copyFile(MODULE, script);
  const out = join(repoRoot, 'out.json');
  const run = () => spawnSync(process.execPath, [script, '--out', out], { encoding: 'utf8' });

  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout).total, 1);
  assert.equal(await readFile(out, 'utf8'), first.stdout);

  const second = run();
  assert.equal(second.status, 1);
  assert.match(second.stderr, /EEXIST/);
});
