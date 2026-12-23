import { readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
const root = realpathSync('.');
const hash = b => createHash('sha256').update(b).digest('hex');
const source = readFileSync('.tmp/review/wave48-task-function-integrity-v4.json');
const report = JSON.parse(readFileSync('.tmp/review/wave48-multilingual-signatures-v1.json'));
if (hash(source) !== report.inputSha256) throw Error('INPUT_DIGEST');
const expected = JSON.parse(source).results.filter(r => r.classification === 'SOURCE_BOUND_PROPOSAL');
if (expected.length !== report.results.length) throw Error('ROW_COUNT');
const cache = new Map();
for (let i = 0; i < expected.length; i++) {
  const e = expected[i], r = report.results[i];
  if (!cache.has(r.sourceRef)) {
    const file = realpathSync(path.join(root, r.sourceRef));
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw Error('SOURCE_SCOPE');
    cache.set(r.sourceRef, readFileSync(file));
  }
  const bytes = cache.get(r.sourceRef);
  if (r.taskKey !== e.taskKey || r.sourceRef !== e.sourceRef || r.sourceRevision !== 'sha256:' + hash(bytes)
      || r.byteStart !== e.declaration.byteStart || r.byteEnd !== e.declaration.byteEnd
      || hash(bytes.subarray(r.byteStart, r.byteEnd)) !== r.declarationSha256
      || r.declarationSha256 !== e.declaration.declarationSha256 || r.workspaceAdmitted
      || r.executionProvider !== null || r.status !== 'PROPOSAL_ONLY'
      || (r.structuredSignature && !Array.isArray(r.parameters))) throw Error('DECLARATION_READBACK');
}
console.log(JSON.stringify({ verified: expected.length, sourceFiles: cache.size,
  structuredSignatures: report.results.filter(r => r.structuredSignature).length }));
