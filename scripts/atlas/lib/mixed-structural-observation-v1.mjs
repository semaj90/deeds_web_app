import { adaptTreeSitterEvidence } from './treesitter-structural-observation-v1.mjs';

export function bindMixedStructuralObservationV1(document, response) {
  const { sourceRef, sourceRevision, workspaceRevision, sourceBytes, byteStart, byteEnd } = document;
  if (!Buffer.isBuffer(sourceBytes) || !Number.isSafeInteger(byteStart) || !Number.isSafeInteger(byteEnd)
    || byteStart < 0 || byteEnd <= byteStart || byteEnd > sourceBytes.length
    || response?.source_ref !== sourceRef || response?.source_revision !== sourceRevision
    || response?.workspace_revision !== workspaceRevision) throw new Error('MIXED_AST_BINDING_INVALID');
  const ast = adaptTreeSitterEvidence({ sourceRef, sourceRevision, response });
  if (ast.syntaxStatus !== 'CLEAN' || response.scan_completeness !== 'COMPLETE' || response.error_tag)
    throw new Error('MIXED_AST_SYNTAX_UNQUALIFIED');
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  decoder.decode(sourceBytes.subarray(byteStart, byteEnd));
  for (const node of ast.chunks) {
    if (!Number.isSafeInteger(node.startByte) || !Number.isSafeInteger(node.endByte)
      || node.startByte < 0 || node.endByte <= node.startByte || node.endByte > sourceBytes.length)
      throw new Error('MIXED_AST_SPAN_INVALID');
    decoder.decode(sourceBytes.subarray(node.startByte, node.endByte));
  }
  // Routes are parser observations. Keep their depth separate from the legacy
  // ast_depth_norm line-number heuristic until its feature recipe is reviewed.
  const enclosing = ast.chunks.filter(n => n.startByte <= byteStart && n.endByte >= byteEnd
    && n.parentRoute.length > 0 && n.parentRoute.length <= 128);
  const depth = enclosing.length ? Math.max(...enclosing.map(n => n.parentRoute.length)) : null;
  return { observationChecksum: ast.observationChecksum, extractor: ast.extractor,
    overlappingNodes: ast.chunks.filter(n => n.startByte < byteEnd && n.endByte > byteStart)
      .map(n => ({ evidenceKey: n.evidenceKey, kind: n.kind, startByte: n.startByte, endByte: n.endByte })),
    structuralDepthDiagnostic: depth === null ? null : { parentRouteDepth: depth,
      recipe: 'parser-parent-route-length-v1', qualification: 'OBSERVED_ONLY' },
    symbolIdentityQualified: false, depthFeatureQualified: false, canonicalAuthority: false };
}
