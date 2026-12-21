import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const requireFrontend = createRequire(path.resolve('sveltekit-frontend/package.json'));
const { parse } = requireFrontend('svelte/compiler');
const hash = b => createHash('sha256').update(b).digest('hex');
const prior = JSON.parse(readFileSync('.tmp/atlas/sveltejs-official-tree-sitter-cohort-parity-20261027-v1.json', 'utf8'));
const lock = JSON.parse(readFileSync('packages/atlas-svelte-grammar/grammar.lock.json', 'utf8'));
const kinds = { IfBlock: 'if_block', EachBlock: 'each_block', AwaitBlock: 'await_block', KeyBlock: 'key_block', SnippetBlock: 'snippet_block', RenderTag: 'render_tag' };
const inputs = [], excluded = [];
for (const row of prior.cohort.results) {
  const bytes = readFileSync(row.path);
  if (hash(bytes) !== row.sourceSha256.replace(/^sha256:/, '')) { excluded.push(row.path); continue; }
  const source = bytes.toString('utf8'), extents = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (kinds[node.type]) extents.push([kinds[node.type], Buffer.byteLength(source.slice(0, node.start)), Buffer.byteLength(source.slice(0, node.end))]);
    for (const key of Object.keys(node)) if (key !== 'parent' && key !== 'metadata') visit(node[key]);
  }
  visit(parse(source, { modern: true }).fragment);
  extents.sort((a,b) => a[1]-b[1] || a[2]-b[2] || a[0].localeCompare(b[0]));
  inputs.push({ path: row.path, sha256: hash(bytes), sourceBase64: bytes.toString('base64'), extents });
}
if (!inputs.length) throw new Error('NO_CURRENT_FROZEN_SOURCE');
const run = spawnSync('docker', ['exec', '-i', '-e', 'PYTHONDONTWRITEBYTECODE=1', 'miniforge-nlp-sidecar', 'python', '/workspace/packages/atlas-svelte-grammar/scripts/verify-grammar-cohort.py'], {
  input: inputs.map(({path,sha256,sourceBase64}) => JSON.stringify({path,sha256,sourceBase64})).join('\n')+'\n', encoding:'utf8', maxBuffer: 16*1024*1024, timeout: 60000
});
if (run.status !== 0) throw new Error(`GRAMMAR_PROBE_FAILED:${run.error ?? run.stderr}`);
const results = run.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
if (results.length !== inputs.length) throw new Error('GRAMMAR_PROBE_COUNT_MISMATCH');
const files = results.map((result, i) => {
  const input = inputs[i];
  if (result.path !== input.path || result.sha256 !== input.sha256 || result.artifactSha256 !== lock.platforms['linux-x64'].sha256) throw new Error('GRAMMAR_PROBE_IDENTITY_MISMATCH');
  const key = e => JSON.stringify(e), expected = new Set(input.extents.map(key)), actual = new Set(result.extents.map(key));
  const normalized = new Set(result.normalizedExtents.map(key));
  return { path: input.path, sourceSha256: input.sha256, expected: expected.size, actual: actual.size,
    exact: [...expected].filter(e => actual.has(e)).length, compilerOnly: [...expected].filter(e => !actual.has(e)).map(JSON.parse),
    normalizedExact: [...expected].filter(e => normalized.has(e)).length,
    normalizedCompilerOnly: [...expected].filter(e => !normalized.has(e)).map(JSON.parse),
    normalizedGrammarOnly: [...normalized].filter(e => !expected.has(e)).map(JSON.parse),
    grammarOnly: [...actual].filter(e => !expected.has(e)).map(JSON.parse), hasError: result.hasError, abiVersion: result.abiVersion };
});
const report = { schema: 'atlas.svelte-pinned-grammar-cohort.v1', grammarCommit: lock.sourceCommit, artifactSha256: lock.platforms['linux-x64'].sha256,
  status: 'SCRATCH_PROPOSAL', canonicalAuthority: false, excludedChangedSources: excluded, files };
mkdirSync('.tmp/review', { recursive:true });
const output = JSON.stringify(report, null, 2)+'\n';
const target = `.tmp/review/svelte-pinned-grammar-${hash(output)}.json`;
writeFileSync(target, output, { flag:'w' });
console.log(JSON.stringify({ target, files:files.length, excluded:excluded.length, exact:files.reduce((n,f)=>n+f.exact,0), normalizedExact:files.reduce((n,f)=>n+f.normalizedExact,0), expected:files.reduce((n,f)=>n+f.expected,0), errors:files.filter(f=>f.hasError).length }));
