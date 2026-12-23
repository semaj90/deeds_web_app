import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';

const [input, output] = process.argv.slice(2);
if (!input || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const ts = createRequire(path.resolve('sveltekit-frontend/package.json'))('typescript');
const hash = b => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(input), query = JSON.parse(bytes);
if (query.schema !== 'atlas.query-top10-cheirank.v1') throw Error('QUERY_SCHEMA');
const results = query.results.map(result => {
  const alignment = result.alignment;
  const proposals = [];
  const file = path.resolve(result.sourceRef);
  if (!file.startsWith(path.resolve('.') + path.sep) || !alignment?.sourceRevision ||
      !/\.(?:ts|tsx|js|jsx|mjs|mts)$/.test(file)) return { sourceRef: result.sourceRef, proposals, reason: 'NO_SUPPORTED_SOURCE' };
  const source = readFileSync(file);
  if ('sha256:' + hash(source) !== alignment.sourceRevision) return { sourceRef: result.sourceRef, proposals, reason: 'SOURCE_DRIFT' };
  const ast = ts.createSourceFile(file, source.toString('utf8'), ts.ScriptTarget.Latest, true);
  const witnesses = new Map((alignment.symbols ?? []).filter(s => s.evidence?.alignment === 'ALIGNED')
    .map(s => [s.evidence.nameStartByte + ':' + s.name, s]));
  const offset = n => Buffer.byteLength(ast.text.slice(0, n), 'utf8');
  function visit(node) {
    if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
        (ts.isVariableDeclaration(node) && node.initializer &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)))) &&
        node.name && ts.isIdentifier(node.name)) {
      const name = node.name.text, witness = witnesses.get(offset(node.name.getStart(ast)) + ':' + name);
      if (witness) {
        const fn = ts.isVariableDeclaration(node) ? node.initializer : node;
        const start = offset(node.getStart(ast)), end = offset(node.end);
        proposals.push({ name, sourceRef: result.sourceRef, sourceRevision: alignment.sourceRevision,
          declarationSpan: [start, end], declarationSha256: hash(source.subarray(start, end)),
          parameters: fn.parameters.map(p => ({ name: p.name.getText(ast), type: p.type?.getText(ast) ?? null,
            optional: !!p.questionToken || !!p.initializer, rest: !!p.dotDotDotToken })),
          returnType: fn.type?.getText(ast) ?? null, evidence: 'PARSED_DECLARATION',
          recommendation: 'REVIEW_CALL_SIGNATURE', status: 'PROPOSAL_ONLY' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return { sourceRef: result.sourceRef, proposals, reason: proposals.length ? null : 'NO_ALIGNED_CALLABLE' };
});
writeFileSync(output, JSON.stringify({ schema: 'atlas.wave48.parameter-proposals.v1', inputSha256: hash(bytes),
  querySha256: query.queryChecksum, results, canonicalAuthority: false, productionAdmission: false,
  trainingEligible: false, writesPerformed: false }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, results: results.length, proposals: results.reduce((n, r) => n + r.proposals.length, 0) }));
