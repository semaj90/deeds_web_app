import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bindMixedStructuralObservationV1 } from './mixed-structural-observation-v1.mjs';

const document = { sourceRef: 'a.ts', sourceRevision: 'sha256:' + createHash('sha256').update('é\nfunction f() {}').digest('hex'), workspaceRevision: 'w',
  sourceBytes: Buffer.from('é\nfunction f() {}'), byteStart: 3, byteEnd: 18 };
const response = { schema: 'atlas.ast.evidence.v1', source_ref: document.sourceRef,
  source_revision: document.sourceRevision, workspace_revision: 'w', syntax_status: 'CLEAN',
  scan_completeness: 'COMPLETE',
  chunks: [{ start_byte: 3, end_byte: 18, kind: 'function', name: 'f' }] };
test('binds UTF-8 spans as observations only', () => {
  const result = bindMixedStructuralObservationV1(document, response);
  assert.equal(result.overlappingNodes.length, 1);
  assert.equal(result.symbolIdentityQualified, false);
});
test('rejects stale, malformed and split UTF-8 spans', () => {
  assert.throws(() => bindMixedStructuralObservationV1({ ...document, sourceBytes: Buffer.from('é\nfunction g() {}') }, response), /SOURCE_DIGEST_MISMATCH/);
  for (const patch of [{ workspace_revision: 'stale' }, { source_revision: 'stale' },
    { syntax_status: 'ERROR' }, { scan_completeness: 'PARTIAL_AST_FAILED' }, { chunks: [{ start_byte: 1, end_byte: 3 }] },
    { chunks: [{ start_byte: 3, end_byte: 999 }] }])
    assert.throws(() => bindMixedStructuralObservationV1(document, { ...response, ...patch }));
});

test('derives strict containment separately from resolved dependency edges', () => {
  const result = bindMixedStructuralObservationV1(document, { ...response, chunks: [
    { ...response.chunks[0], name: 'f' }, { kind: 'identifier', name: 'f', start_byte: 12, end_byte: 13 }
  ] });
  assert.equal(result.graphObservation.edges.length, 0);
  assert.equal(result.graphObservation.containmentEdges.length, 1);
  assert.equal(result.graphObservation.containmentRecipe, 'strict-byte-span-containment-v1');
});

test('reports parser route depth only for enclosing nodes without promoting the feature', () => {
  const result = bindMixedStructuralObservationV1(document, { ...response,
    chunks: [{ ...response.chunks[0], parent_route: ['module', 'class'] }] });
  assert.equal(result.structuralDepthDiagnostic.parentRouteDepth, 2);
  assert.equal(result.depthFeatureQualified, false);
  const partial = bindMixedStructuralObservationV1(document, { ...response,
    chunks: [{ ...response.chunks[0], end_byte: 12, parent_route: ['module'] }] });
  assert.equal(partial.structuralDepthDiagnostic, null);
});
test('joins resolved sidecar edges using upstream IDs', () => {
  const bytes = Buffer.from('abcdef');
  const revision = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  const doc = { sourceRef: 'a.ts', sourceRevision: revision, workspaceRevision: 'w', sourceBytes: bytes, byteStart: 0, byteEnd: 6 };
  const response = { schema: 'atlas.ast.evidence.v1', source_ref: 'a.ts', source_revision: revision,
    workspace_revision: 'w', syntax_status: 'CLEAN', scan_completeness: 'COMPLETE',
    chunks: [{ upstream_node_id: 'up1', kind: 'function', start_byte: 0, end_byte: 3 },
      { upstream_node_id: 'up2', kind: 'call', start_byte: 3, end_byte: 6 }],
    edges: [{ from_evidence_key: 'up1', to_evidence_key: 'up2', type: 'CALLS', resolved: true },
      { from_evidence_key: 'up2', to_evidence_key: 'missing', resolved: true }] };
  const graph = bindMixedStructuralObservationV1(doc, response).graphObservation;
  assert.equal(graph.edges.length, 1);
  assert.deepEqual(graph.edges[0], graph.nodes.map(n => n.tree_node_id));
});
