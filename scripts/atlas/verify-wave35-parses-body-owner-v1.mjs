import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { analyzeRouteHandlers } from './lib/route-handler-ast-analyzer-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const diffLines = (diff, prefix) => diff.split(/\r?\n/).filter(l => prefix.test(l) && /\bparsesBody\b/.test(l)).length;
const board = JSON.parse(readFileSync('.tmp/review/wave35-current-program-v2.json'));
const task = board.tasks.find(t => t.taskKey === 'deep-audit-code-gates-aug22:9');
assert.equal(task?.state, 'OPEN');
assert.equal('sha256:' + sha(readFileSync(task.source)), board.source.sourceFileHashes[task.source]);
const paths = ['sveltekit-frontend/scripts/index-codebase-fast.mjs','scripts/atlas/lib/route-handler-ast-analyzer-v1.mjs'];
const files = paths.map(path => {
  const bytes = readFileSync(path), lines = bytes.toString().split(/\r?\n/);
  return {path,sha256:sha(bytes),references:lines.flatMap((line,i) => /\bparsesBody\b/.test(line) ? [i+1] : [])};
});
assert.ok(files.every(f => f.references.length));
const index = readFileSync(paths[0],'utf8');
assert.match(index,/parsesBody\s*=\s*analysis\.parsesBody/);
assert.match(index,/hasAuth,\s*hasZod,\s*parsesBody,\s*routeHandlers,\s*routeAnalysis/);
const cases = [ ['GET', 'export const GET = async ({ url }) => { const id = url.searchParams.get("id"); return json({ id }); };', false],
  ['POST','export const POST = async ({ request }) => { const x = await request.json(); return json(x); };',true],
  ['GET','export const GET = async () => new Response("ok");',false] ];
for (const [method, source, expected] of cases) {
  const result = analyzeRouteHandlers(source,{rel:'src/routes/api/probe/+server.ts'});
  assert.equal(result.parsesBody,expected);
  assert.equal(result.handlers[0]?.method,method);
  assert.equal(result.handlers[0]?.parsesBody,expected);
}
const history = execFileSync('git',['log','--all','-S','parsesBody','--format=%H', '--',...paths],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
const historicalMatches = history.slice(0,20).map(commit => {
  const diff = execFileSync('git',['show','--format=','--no-ext-diff',commit,'--',...paths],{encoding:'utf8',maxBuffer:16000000});
  return {commit, added:diffLines(diff, /^\+(?!\+)/), removed:diffLines(diff, /^-(?!--)/)};
});
const report = {schema:'atlas.wave35.parses-body-owner.v1',taskKey:task.taskKey,files,historicalMatches,
  finding:'CURRENT_INDEXER_EMITS_PARSES_BODY',fixtureCases:cases.length,
  caveat:'Delegated aliases remain unverified; the boolean alone cannot prove body parsing.',
  taskClosed:false,productionAdmission:false};
writeFileSync('.tmp/review/wave35-parses-body-owner-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({taskKey:task.taskKey,files:files.map(f=>({path:f.path,references:f.references.length})),history:history.length,fixtureCases:cases.length}));
