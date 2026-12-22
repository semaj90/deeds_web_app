import ts from 'typescript';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const files = [
  ['scripts/atlas/index-openspec-task-sources-v1.mjs', ['buildSourceRows', 'validateCensusChecksum']],
  ['scripts/atlas/index-openspec-task-sources-v1.test.mjs', ['makeCensus']]
];
const observations = [];
for (const [path, wanted] of files) {
  const bytes = readFileSync(path), text = bytes.toString('utf8');
  const ast = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) throw Error('PARSE_FAILED:' + path);
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name && wanted.includes(node.name.text)) {
      const start = Buffer.byteLength(text.slice(0, node.getStart(ast)));
      const end = Buffer.byteLength(text.slice(0, node.end));
      const span = bytes.subarray(start, end);
      if (span.toString('utf8') !== node.getText(ast)) throw Error('BYTE_SPAN_MISMATCH');
      observations.push({ path, sourceRevision: 'sha256:' + sha(bytes), symbol: node.name.text,
        kind: 'FunctionDeclaration', byteStart: start, byteEnd: end, spanSha256: sha(span),
        producer: 'typescript@' + ts.version, status: 'SOURCE_BOUND_PROPOSAL', canonicalSymbolId: null });
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  if (wanted.some(name => !observations.some(o => o.path === path && o.symbol === name))) throw Error('SYMBOL_MISSING');
}
const result = { schema: 'atlas.wave35.triage-structural-evidence.v1', taskKey: 'parent-atlas-openspec-task-triage-pipeline:41',
  observations, canonicalRegistryBinding: false, graphAdmission: false, persistentWrites: 0 };
writeFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/structural-evidence.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ symbols: observations.length, byteSpansVerified: true }));
