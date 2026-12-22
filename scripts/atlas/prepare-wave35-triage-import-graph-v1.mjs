import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import ts from 'typescript';
import { parseImportStatement, resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const root = realpathSync('.');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const proposalBytes = readFileSync(dir + '/receipt.json');
const proposal = JSON.parse(proposalBytes);
const structural = JSON.parse(readFileSync(dir + '/structural-evidence.json'));
const seed = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
if (!structural.observations.some(o => o.path === seed)) throw Error('TASK_SEED_UNBOUND');
const tracked = execFileSync('git', ['ls-files', '--cached', '-z'], { maxBuffer: 32 * 1024 * 1024 })
  .toString('utf8').split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p => [p, true]));
function source(p) {
  const abs = realpathSync(resolve(root, p)), rel = relative(root, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_ROOT');
  const bytes = readFileSync(abs);
  if (bytes.length > 2_000_000) throw Error('SOURCE_TOO_LARGE');
  return bytes;
}
const nodes = new Map(), edges = [], unresolved = [];
const queue = [{ path: seed, depth: 0 }], seen = new Set([seed]);
while (queue.length) {
  const { path, depth } = queue.shift();
  const bytes = source(path), text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw Error('SOURCE_UTF8_INVALID');
  const revision = 'sha256:' + sha(bytes);
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  if (ast.parseDiagnostics.length) throw Error('SOURCE_PARSE_FAILED:' + path);
  nodes.set(path, { path, revision, depth });
  if (depth === 2) continue;
  const imports = ast.statements.filter(ts.isImportDeclaration);
  let fanout = 0;
  for (const statement of imports) {
    const parsed = parseImportStatement(statement.getText(ast));
    if (!parsed) continue;
    const target = resolveSpecifier({ fromRel: path, specifier: parsed.specifier, manifest });
    if (target.status !== 'MODULE_RESOLVED') { unresolved.push({ from: path, specifier: parsed.specifier, status: target.status }); continue; }
    if (fanout >= 8 || seen.size >= 512 && !seen.has(target.target)) { unresolved.push({ from: path, specifier: parsed.specifier, status: 'BUDGET_EXCEEDED' }); continue; }
    const start = Buffer.byteLength(text.slice(0, statement.getStart(ast)));
    const end = Buffer.byteLength(text.slice(0, statement.end));
    const targetBytes = source(target.target);
    edges.push({ from: path, to: target.target, predicate: 'STATIC_MODULE_IMPORT', sourceRevision: revision,
      targetRevision: 'sha256:' + sha(targetBytes), byteStart: start, byteEnd: end,
      spanSha256: sha(bytes.subarray(start, end)), typeOnly: parsed.typeOnly });
    fanout++;
    if (!seen.has(target.target)) { seen.add(target.target); queue.push({ path: target.target, depth: depth + 1 }); }
  }
}
if (!edges.some(e => e.from === seed && e.to === 'scripts/atlas/index-openspec-task-sources-v1.mjs')) throw Error('EXPECTED_IMPORT_MISSING');
const result = { schema: 'atlas.wave35.task-import-graph.v1', taskKey: proposal.taskKey,
  proposalSha256: sha(proposalBytes), seed, policy: { maxDepth: 2, maxFanout: 8, maxNodes: 512 },
  nodes: [...nodes.values()], edges, unresolved, workspaceAuthority: 'UNVERIFIED',
  graphAdmission: false, canonicalAuthority: false, productionAdmission: false };
const output = JSON.stringify(result, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-triage-import-graph-v1.json', output);
console.log(JSON.stringify({ nodes: nodes.size, edges: edges.length, unresolved: unresolved.length, sha256: sha(output) }));
