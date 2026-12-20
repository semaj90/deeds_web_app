import { adaptTreeSitterEvidence } from './treesitter-structural-observation-v1.mjs';
import { createHash } from 'node:crypto';

export function bindMixedStructuralObservationV1(document, response) {
  const { sourceRef, sourceRevision, workspaceRevision, sourceBytes, byteStart, byteEnd } = document;
  if (!Buffer.isBuffer(sourceBytes) || !Number.isSafeInteger(byteStart) || !Number.isSafeInteger(byteEnd)
    || byteStart < 0 || byteEnd <= byteStart || byteEnd > sourceBytes.length
    || response?.source_ref !== sourceRef || response?.source_revision !== sourceRevision
    || response?.workspace_revision !== workspaceRevision) throw new Error('MIXED_AST_BINDING_INVALID');
  if (sourceRevision !== 'sha256:' + createHash('sha256').update(sourceBytes).digest('hex'))
    throw new Error('MIXED_AST_SOURCE_DIGEST_MISMATCH');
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
  // The frozen ranker uses line_start / 400, distinct from parser nesting depth.
  const enclosing = ast.chunks.filter(n => n.startByte <= byteStart && n.endByte >= byteEnd
    && n.parentRoute.length > 0 && n.parentRoute.length <= 128);
  const depth = enclosing.length ? Math.max(...enclosing.map(n => n.parentRoute.length)) : null;
  const lineStart = sourceBytes.subarray(0, byteStart).reduce((n, b) => n + (b === 10 ? 1 : 0), 1);
  const nodes = ast.chunks.filter(n => n.startByte < byteEnd && n.endByte > byteStart).slice(0, 128);
  // Sidecar edges reference upstream IDs. The local evidence keys have a
  // different hash recipe and cannot be joined directly to those edges.
  const upstream = new Map(), ambiguous = new Set();
  for (const n of nodes) {
    for (const id of [n.upstreamNodeId, n.upstreamChunkId, n.upstreamSymbolId].filter(Boolean)) {
      if (ambiguous.has(id)) continue;
      if (upstream.has(id) && upstream.get(id) !== n.evidenceKey) {
        upstream.delete(id); ambiguous.add(id); continue;
      }
      upstream.set(id, n.evidenceKey);
    }
  }
  const fileIds = [...new Set(nodes.map(n => n.upstreamFileId).filter(Boolean))];
  const root = fileIds.length === 1 ? `file:${sourceRevision}:${fileIds[0]}` : null;
  if (root) upstream.set(fileIds[0], root);
  // Span containment is a separate observation, never a resolved CALLS edge.
  // Equal or ambiguous enclosing spans cannot establish a parent.
  const containmentEdges = [];
  for (const child of nodes) {
    const parents = nodes.filter(parent => parent.startByte <= child.startByte && parent.endByte >= child.endByte
      && (parent.startByte < child.startByte || parent.endByte > child.endByte))
      .sort((a, b) => (a.endByte - a.startByte) - (b.endByte - b.startByte));
    if (!parents.length) continue;
    const width = parents[0].endByte - parents[0].startByte;
    if (parents.filter(p => p.endByte - p.startByte === width).length !== 1) continue;
    containmentEdges.push([parents[0].evidenceKey, child.evidenceKey]);
  }
  return { observationChecksum: ast.observationChecksum, extractor: ast.extractor,
    graphObservation: { nodes: [...(root ? [{ tree_node_id: root, node_type: 'file', name: null, contextOnly: true,
      depth: 0, byte_start: 0, byte_end: sourceBytes.length }] : []), ...nodes.map(n => ({ tree_node_id: n.evidenceKey, node_type: n.kind,
      name: n.name, depth: n.parentRoute.length, byte_start: n.startByte, byte_end: n.endByte }))],
      edges: ast.edges.filter(e => e.resolved && upstream.has(e.fromEvidenceKey) && upstream.has(e.toEvidenceKey))
        .map(e => [upstream.get(e.fromEvidenceKey), upstream.get(e.toEvidenceKey)]),
      containmentEdges, containmentRecipe: 'strict-byte-span-containment-v1',
      sourceRef, sourceRevision, workspaceRevision, candidateSpan: { startByte: byteStart, endByte: byteEnd },
      qualification: 'OBSERVED_ONLY' },
    overlappingNodes: ast.chunks.filter(n => n.startByte < byteEnd && n.endByte > byteStart)
      .map(n => ({ evidenceKey: n.evidenceKey, kind: n.kind, startByte: n.startByte, endByte: n.endByte })),
    structuralDepthDiagnostic: depth === null ? null : { parentRouteDepth: depth,
      recipe: 'parser-parent-route-length-v1', qualification: 'OBSERVED_ONLY' },
    legacyLineDepthDiagnostic: { value: Math.min(1, lineStart / 400), lineStart,
      recipe: 'frozen-eg2-contextual-ranker-line-start-over-400-v1', qualification: 'DIAGNOSTIC_PROXY' },
    symbolIdentityQualified: false, depthFeatureQualified: false, canonicalAuthority: false };
}
