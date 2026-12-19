import test from 'node:test';
import assert from 'node:assert/strict';
import { bindMixedStructuralObservationV1 } from './mixed-structural-observation-v1.mjs';

const document = { sourceRef: 'a.ts', sourceRevision: 'sha256:' + 'a'.repeat(64), workspaceRevision: 'w',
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
  for (const patch of [{ workspace_revision: 'stale' }, { source_revision: 'stale' },
    { syntax_status: 'ERROR' }, { scan_completeness: 'PARTIAL_AST_FAILED' }, { chunks: [{ start_byte: 1, end_byte: 3 }] },
    { chunks: [{ start_byte: 3, end_byte: 999 }] }])
    assert.throws(() => bindMixedStructuralObservationV1(document, { ...response, ...patch }));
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
