import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { observeMixedCompilerReferencesV1 } from './mixed-compiler-reference-observation-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
function fixture() {
  const sourceBytes = Buffer.from('// café\nexport interface Reader {}\nexport function use(x: Reader) { return x; }');
  const sourceRef = 'src/a.ts', sourceRevision = 'sha256:' + sha(sourceBytes), workspaceRevision = 'w';
  const start = sourceBytes.indexOf('interface Reader'), name = sourceBytes.indexOf('Reader');
  const ref = sourceBytes.lastIndexOf('Reader'), end = sourceBytes.indexOf('}', ref) + 1;
  const doc = { sourceBytes, sourceRef, sourceRevision, workspaceRevision };
  const graph = { sourceRef, sourceRevision, workspaceRevision, nodes: [
    { tree_node_id: 'seed', name: 'Reader', byte_start: start, byte_end: sourceBytes.indexOf('}', start) + 1 },
    { tree_node_id: 'use', name: 'use', byte_start: sourceBytes.indexOf('function use'), byte_end: end } ] };
  const symbol = { sourceRef, sourceRevision, workspaceRevision, qualifiedName: 'Reader', symbolVersionId: 'v',
    span: { startByte: start, endByte: sourceBytes.indexOf('}', start) + 1, nameStartByte: name, nameEndByte: name + 6 } };
  return { doc, graph, symbol, ref };
}
test('resolves actual compiler references with UTF-8 byte witnesses', () => {
  const { doc, graph, symbol, ref } = fixture();
  const result = observeMixedCompilerReferencesV1(doc, graph, symbol);
  assert.equal(result.length, 1);
  assert.equal(result[0].from, 'seed');
  assert.equal(result[0].to, 'use');
  assert.equal(result[0].startByte, ref);
  assert.equal(result[0].spanSha256, sha(Buffer.from('Reader')));
});
test('rejects stale source and workspace and ambiguous declarations', () => {
  const { doc, graph, symbol } = fixture();
  assert.throws(() => observeMixedCompilerReferencesV1({ ...doc, sourceBytes: Buffer.from('other') }, graph, symbol), /SCOPE_INVALID/);
  assert.throws(() => observeMixedCompilerReferencesV1(doc, graph, { ...symbol, workspaceRevision: 'stale' }), /SCOPE_INVALID/);
  assert.deepEqual(observeMixedCompilerReferencesV1(doc, { ...graph, nodes: [...graph.nodes, graph.nodes[0]] }, symbol), []);
});
