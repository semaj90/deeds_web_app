import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const sha = b => createHash('sha256').update(b).digest('hex');
const dir = '.tmp/atlas/wave35-openspec-triage-repair-v2';
const path = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const bytes = readFileSync(path), source = bytes.toString('utf8');
if (!Buffer.from(source).equals(bytes)) throw Error('INVALID_UTF8');
const docsBytes = readFileSync(dir + '/node-doc-evidence.json');
const docs = JSON.parse(docsBytes);
if (docs.nodeVersion !== process.version || docs.taskKey !== 'parent-atlas-openspec-task-triage-pipeline:41')
  throw Error('DOC_VERSION_OR_TASK_MISMATCH');
const api = new Map();
for (const group of docs.sources) for (const observation of group.observations) {
  const key = observation.symbol === 'test_runner.test' ? 'node:test' :
    /^assert\.(throws|deepStrictEqual)$/.test(observation.symbol) ? 'node:assert/strict.' + observation.symbol.slice(7) : null;
  if (key) api.set(key, { symbol: observation.symbol, url: group.url, sourceSha256: group.sourceSha256,
    descriptionSha256: observation.descriptionSha256 });
}
const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
const imports = new Map();
for (const statement of ast.statements) if (ts.isImportDeclaration(statement) && statement.importClause?.name &&
    ts.isStringLiteral(statement.moduleSpecifier)) {
  imports.set(statement.importClause.name.text, { module: statement.moduleSpecifier.text,
    start: Buffer.byteLength(source.slice(0, statement.getStart(ast))), end: Buffer.byteLength(source.slice(0, statement.end)) });
}
const calls = [];
function visit(node) {
  if (ts.isCallExpression(node)) {
    const expression = node.expression;
    const name = ts.isIdentifier(expression) ? expression.text :
      ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression.text : null;
    const binding = name && imports.get(name);
    const key = binding && (ts.isIdentifier(expression) ? binding.module : binding.module + '.' + expression.name.text);
    const doc = key && api.get(key);
    if (doc) {
      const start = Buffer.byteLength(source.slice(0, expression.getStart(ast)));
      const end = Buffer.byteLength(source.slice(0, expression.end));
      calls.push({ relation: 'CALLS_API', status: 'PROPOSAL_ONLY', sourceRef: path, sourceRevision: 'sha256:' + sha(bytes),
        byteStart: start, byteEnd: end, spanSha256: sha(bytes.subarray(start, end)),
        importBinding: binding, documentation: doc, canonicalSymbolId: null, workspaceAdmitted: false });
    }
  }
  ts.forEachChild(node, visit);
}
visit(ast);
const report = { schema: 'atlas.wave35.triage-api-calls.v1', taskKey: docs.taskKey, nodeVersion: docs.nodeVersion,
  docsReceiptSha256: sha(docsBytes), sourceRevision: 'sha256:' + sha(bytes), calls,
  canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
const output = JSON.stringify(report, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-triage-api-calls-v1.json', output);
console.log(JSON.stringify({ calls: calls.length, symbols: [...new Set(calls.map(c => c.documentation.symbol))], sha256: sha(output) }));
