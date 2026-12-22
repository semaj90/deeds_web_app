import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import ts from 'typescript';

const sha = b => createHash('sha256').update(b).digest('hex');
const path = 'scripts/atlas/index-openspec-task-sources-v1.test.mjs';
const bytes = readFileSync(path);
const docsBytes = readFileSync('.tmp/atlas/wave35-openspec-triage-repair-v2/node-doc-evidence.json');
const docs = JSON.parse(docsBytes);
const proposalBytes = readFileSync('.tmp/review/wave35-triage-api-calls-v1.json');
const proposal = JSON.parse(proposalBytes);
if (proposal.sourceRevision !== 'sha256:' + sha(bytes) || proposal.docsReceiptSha256 !== sha(docsBytes) ||
    proposal.nodeVersion !== process.version) throw Error('PROPOSAL_IDENTITY_DRIFT');
// Resolve actual local import bindings with the compiler, including shadowed names.
const program = ts.createProgram([path], { allowJs: true, noResolve: true, noLib: true, target: ts.ScriptTarget.Latest });
const checker = program.getTypeChecker(), file = program.getSourceFile(path);
if (!file) throw Error('SOURCE_NOT_PARSED');
const source = file.text, seen = new Set();
function visit(node) {
  if (ts.isCallExpression(node)) {
    const expr = node.expression;
    const start = Buffer.byteLength(source.slice(0, expr.getStart(file)));
    const end = Buffer.byteLength(source.slice(0, expr.end));
    for (const [i, row] of proposal.calls.entries()) if (row.byteStart === start && row.byteEnd === end) {
      const ident = ts.isIdentifier(expr) ? expr : ts.isPropertyAccessExpression(expr) ? expr.expression : null;
      const declaration = ident && checker.getSymbolAtLocation(ident)?.declarations?.find(ts.isImportClause);
      const imp = declaration?.parent;
      const module = imp && ts.isImportDeclaration(imp) && ts.isStringLiteral(imp.moduleSpecifier) ? imp.moduleSpecifier.text : null;
      const suffix = ts.isPropertyAccessExpression(expr) ? '.' + expr.name.text : '';
      const expected = module === 'node:test' && !suffix ? 'test_runner.test' :
        module === 'node:assert/strict' ? 'assert' + suffix : null;
      const group = docs.sources.find(s => s.observations.some(o => o.symbol === expected));
      const doc = group?.observations.find(o => o.symbol === expected);
      if (!doc || row.documentation.symbol !== expected || row.documentation.url !== group.url ||
          row.documentation.sourceSha256 !== group.sourceSha256 || row.documentation.descriptionSha256 !== doc.descriptionSha256 ||
          row.spanSha256 !== sha(bytes.subarray(start, end)) || row.importBinding.module !== module || seen.has(i))
        throw Error('CALL_BINDING_INVALID');
      seen.add(i);
    }
  }
  ts.forEachChild(node, visit);
}
visit(file);
if (!seen.size || seen.size !== proposal.calls.length) throw Error('CALL_COVERAGE_INVALID');
const report = { schema: 'atlas.wave35.triage-api-calls-readback.v1', proposalSha256: sha(proposalBytes),
  verifiedCalls: seen.size, symbols: [...new Set(proposal.calls.map(r => r.documentation.symbol))],
  relation: 'CALLS_API_PROPOSAL_ONLY', workspaceAdmitted: false, canonicalAuthority: false, productionAdmission: false };
writeFileSync('.tmp/review/wave35-triage-api-calls-readback-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
