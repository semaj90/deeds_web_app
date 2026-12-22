import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
import ts from 'typescript';
import { resolveSpecifier, parseImportStatement } from './lib/import-specifier-resolution-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const raw = read('.tmp/review/wave35-triage-import-graph-v1.json');
const graph = JSON.parse(raw);
const pprRaw = read('.tmp/review/wave35-triage-import-ppr-v1.json');
const ppr = JSON.parse(pprRaw);
if (ppr.inputSha256 !== sha(raw) || graph.graphAdmission !== false || ppr.graphAdmission !== false ||
    graph.taskKey !== ppr.taskKey) throw Error('GRAPH_RECEIPT_BINDING_INVALID');
const tracked = execFileSync('git', ['ls-files', '--cached', '-z'], { maxBuffer: 32 * 1024 * 1024 })
  .toString('utf8').split('\0').filter(Boolean);
const manifest = new Map(tracked.map(p => [p, true]));
const nodeRevisions = new Map(graph.nodes.map(n => [n.path, n.revision]));
const root = realpathSync('.');
let verified = 0;
for (const node of graph.nodes) {
  const absolute = realpathSync(resolve(root, node.path)), rel = relative(root, absolute);
  if (rel.startsWith('..') || isAbsolute(rel) || 'sha256:' + sha(read(absolute)) !== node.revision)
    throw Error('SOURCE_BINDING_STALE');
}
for (const edge of graph.edges) {
  const bytes = read(edge.from), text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes) || sha(bytes.subarray(edge.byteStart, edge.byteEnd)) !== edge.spanSha256 ||
      'sha256:' + sha(bytes) !== edge.sourceRevision || nodeRevisions.get(edge.to) !== edge.targetRevision)
    throw Error('EDGE_SOURCE_INVALID');
  const ast = ts.createSourceFile(edge.from, text, ts.ScriptTarget.Latest, true);
  const statement = ast.statements.find(n => ts.isImportDeclaration(n) &&
    Buffer.byteLength(text.slice(0, n.getStart(ast))) === edge.byteStart && Buffer.byteLength(text.slice(0, n.end)) === edge.byteEnd);
  const parsed = statement && parseImportStatement(statement.getText(ast));
  const target = parsed && resolveSpecifier({ fromRel: edge.from, specifier: parsed.specifier, manifest });
  if (target?.status !== 'MODULE_RESOLVED' || target.target !== edge.to) throw Error('IMPORT_TARGET_MISMATCH');
  verified++;
}
const witnesses = new Set(graph.edges.map(e => JSON.stringify(e)));
for (const path of ppr.pathWitnesses) {
  if (path.length < 1 || path.length > 2 || path[0].from !== graph.seed ||
      path.some((edge, i) => !witnesses.has(JSON.stringify(edge)) || i > 0 && path[i-1].to !== edge.from))
    throw Error('PATH_WITNESS_INVALID');
}
const report = { schema: 'atlas.wave35.triage-import-graph-readback.v1', graphSha256: sha(raw), pprSha256: sha(pprRaw),
  verifiedEdges: verified, verifiedPaths: ppr.pathWitnesses.length, sourceFiles: nodeRevisions.size,
  graphAdmission: false, canonicalAuthority: false, productionAdmission: false };
const bytes = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-triage-import-graph-readback-v1.json', bytes);
console.log(JSON.stringify({ verifiedEdges: verified, verifiedPaths: report.verifiedPaths, sha256: sha(bytes) }));
