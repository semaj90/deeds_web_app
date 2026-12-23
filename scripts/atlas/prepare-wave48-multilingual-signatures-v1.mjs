import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = realpathSync('.');
const require = createRequire(path.join(root, 'sveltekit-frontend/package.json'));
const ts = require('typescript');
const hash = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const rows = JSON.parse(raw).results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL');
const refs = [...new Set(rows.map(r => r.sourceRef))];
const pyRefs = refs.filter(r => r.endsWith('.py'));
const python = JSON.parse(execFileSync(process.platform === 'win32' ? 'py' : 'python3',
  [...(process.platform === 'win32' ? ['-3.13'] : []), '-B', 'scripts/atlas/describe-wave48-python-declarations-v1.py'],
  { input: JSON.stringify({ root, refs: pyRefs }), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }));
const cache = new Map();
for (const ref of refs) {
  const file = realpathSync(path.join(root, ref));
  const relative = path.relative(root, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(file);
  if (python[ref]) { cache.set(ref, python[ref]); continue; }
  const declarations = {};
  if (/\.(ts|mts|js|mjs)$/.test(ref)) {
    const bom = bytes.subarray(0, 3).equals(Buffer.from([239,187,191])) ? 3 : 0;
    const source = bytes.subarray(bom).toString('utf8');
    if (!Buffer.from(source).equals(bytes.subarray(bom))) throw Error('UTF8');
    const ast = ts.createSourceFile(ref, source, ts.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) throw Error('TS_PARSE');
    const offset = n => bom + Buffer.byteLength(source.slice(0, n));
    const visit = node => {
      const fn = ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ? node :
        ts.isVariableDeclaration(node) && node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) ? node.initializer : null;
      if (fn) {
        const start = offset(node.getStart(ast)), end = offset(node.end);
        declarations[start + ':' + end] = {
          parameters: fn.parameters.map(p => ({ name: p.name.getText(ast), type: p.type?.getText(ast) ?? null,
            optional: !!p.questionToken, rest: !!p.dotDotDotToken })),
          returnType: fn.type?.getText(ast) ?? null, parser: 'typescript-compiler',
          declarationSha256: hash(bytes.subarray(start, end))
        };
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  cache.set(ref, { sourceRevision: 'sha256:' + hash(bytes), declarations });
}
const results = rows.map(r => {
  const source = cache.get(r.sourceRef), d = r.declaration;
  if (source.sourceRevision !== r.sourceRevision) throw Error('SOURCE_DRIFT');
  const detail = source.declarations[d.byteStart + ':' + d.byteEnd];
  if (detail && detail.declarationSha256 !== d.declarationSha256) throw Error('DECLARATION_DRIFT');
  return { taskKey: r.taskKey, sourceRef: r.sourceRef, sourceRevision: r.sourceRevision,
    name: d.name, qualifiedName: d.qualifiedName, kind: d.kind, byteStart: d.byteStart, byteEnd: d.byteEnd,
    declarationSha256: d.declarationSha256, signature: d.signature,
    parameters: detail?.parameters ?? null, returnType: detail?.returnType ?? null,
    parser: detail?.parser ?? 'EXISTING_STRUCTURAL_AUDIT',
    structuredSignature: !!detail, executionProvider: null, workspaceAdmitted: false, status: 'PROPOSAL_ONLY' };
});
const report = { schema: 'atlas.wave48.multilingual-signatures.v1', inputSha256: hash(raw),
  rows: results.length, structured: results.filter(r => r.structuredSignature).length,
  results, canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
writeFileSync('.tmp/review/wave48-multilingual-signatures-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ rows: report.rows, structured: report.structured, remaining: report.rows-report.structured }));
