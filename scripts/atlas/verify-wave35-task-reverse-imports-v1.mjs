import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { resolveSpecifier } from './lib/import-specifier-resolution-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-task-reverse-imports-v1.json'), r = JSON.parse(raw);
const graphRaw = readFileSync('.tmp/review/wave35-triage-import-graph-v1.json');
if (sha(graphRaw) !== r.inputGraphSha256) throw Error('GRAPH_DRIFT');
const manifest = new Map(execFileSync('git', ['ls-files', '-z'], { maxBuffer: 32_000_000 }).toString().split('\0').filter(Boolean).map(p => [p, true]));
const cache = new Map();
for (const e of r.edges) {
  if (!r.targets.includes(e.to) || !manifest.has(e.from) || !manifest.has(e.to)) throw Error('EDGE_SCOPE');
  if (!cache.has(e.from)) {
    const bytes = readFileSync(e.from), text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const ast = ts.createSourceFile(e.from, text, ts.ScriptTarget.Latest, true);
    cache.set(e.from, { bytes, text, ast });
  }
  const { bytes, text, ast } = cache.get(e.from);
  const found = ast.statements.filter(ts.isImportDeclaration).some(n => {
    if (!ts.isStringLiteral(n.moduleSpecifier)) return false;
    const target = resolveSpecifier({ fromRel: e.from, specifier: n.moduleSpecifier.text, manifest });
    return target.status === 'MODULE_RESOLVED' && target.target === e.to &&
      Buffer.byteLength(text.slice(0, n.getStart(ast))) === e.start && Buffer.byteLength(text.slice(0, n.end)) === e.end;
  });
  if (!found || 'sha256:' + sha(bytes) !== e.sourceRevision || 'sha256:' + sha(readFileSync(e.to)) !== e.targetRevision ||
      sha(bytes.subarray(e.start, e.end)) !== e.spanSha256) throw Error('EDGE_INVALID');
}
const taskTest = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const taskImports = r.edges.filter(e => e.from === taskTest);
const report = { schema: 'atlas.wave35.task-reverse-import-readback.v1', inputSha256: sha(raw),
  verifiedEdges: r.edges.length, verifiedSources: cache.size, taskImports,
  graphAdmission: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-task-reverse-import-readback-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ verifiedEdges: report.verifiedEdges, taskImports: taskImports.length }));
