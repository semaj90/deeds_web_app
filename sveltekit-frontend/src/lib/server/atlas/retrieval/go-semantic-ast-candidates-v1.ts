import { createHash } from 'node:crypto';
import type { Candidate } from '../../retrieval/search-runtime.js';
import type { verifyGoSemanticAstReceiptV1 } from './go-semantic-ast-receipt-v1.js';
import type { VerifiedContextWorkspaceScopeV1 } from '../execution/verified-context-service-v1.js';
import { VerifiedContextWorkspaceScopeV1Schema } from '../execution/verified-context-service-v1.js';

type Packet = ReturnType<typeof verifyGoSemanticAstReceiptV1>['packets'][number];

/** Independent canonical readback, supplied by the existing source authority. */
export interface SemanticAstCanonicalBindingV1 {
  chunkId: string;
  packetKey: string;
  packetRevision: string;
  workspaceId: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  contentHash: string;
  chunkHashRecipe: 'utf8_v1' | 'fullrepo_path_ordinal_v1';
  symbolVersionId: string;
  qualifiedSymbol: string;
  treeNodeId: string;
  startByte: number;
  endByte: number;
  astContentHash: string;
  chunkStartByte: number;
  chunkEndByte: number;
  chunkRecipe: 'raw_v1' | 'crlf_to_lf_v1';
  content: string;
  sourceBytes: Buffer;
}

export function materializeGoSemanticAstCandidatesV1(input: {
  packets: readonly Packet[];
  bindings: readonly SemanticAstCanonicalBindingV1[];
  grant: VerifiedContextWorkspaceScopeV1;
  workspaceRevision: string;
  sourceRevisionByRef: Readonly<Record<string, string>>;
}): Candidate[] {
  if (!VerifiedContextWorkspaceScopeV1Schema.safeParse(input.grant).success ||
      input.grant.workspaceRevision !== input.workspaceRevision) throw new Error('GO_AST_GRANT_STALE');
  const allowed = new Set(input.grant.allowedSourceRefs);
  const byNode = new Map<string, SemanticAstCanonicalBindingV1>();
  for (const b of input.bindings) {
    if (byNode.has(b.treeNodeId)) throw new Error('GO_AST_BINDING_AMBIGUOUS');
    byNode.set(b.treeNodeId, b);
  }
  const hash = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const seen = new Set<string>();
  return input.packets.map(p => {
    const b = byNode.get(p.treeNodeId);
    const rawChunk = b && Number.isSafeInteger(b.chunkStartByte) && Number.isSafeInteger(b.chunkEndByte) &&
      b.chunkStartByte >= 0 && b.chunkEndByte <= b.sourceBytes.length && b.chunkEndByte > b.chunkStartByte
      ? b.sourceBytes.subarray(b.chunkStartByte, b.chunkEndByte) : null;
    let chunkMatches = false;
    try {
      if (rawChunk && b) {
        const decoded = utf8.decode(rawChunk);
        utf8.decode(b.sourceBytes);
        if (b.startByte >= 0 && b.endByte <= b.sourceBytes.length) utf8.decode(b.sourceBytes.subarray(b.startByte, b.endByte));
        chunkMatches = b.chunkRecipe === 'raw_v1' ? rawChunk.equals(Buffer.from(b.content)) :
          b.chunkRecipe === 'crlf_to_lf_v1' && decoded.replaceAll('\r\n', '\n') === b.content;
      }
    } catch { /* Invalid UTF-8 or a split source span cannot establish identity. */ }
    const chunkHashMatches = b && (b.chunkHashRecipe === 'utf8_v1' ? hash(b.content) === b.contentHash :
      b.chunkHashRecipe === 'fullrepo_path_ordinal_v1' && b.chunkId.startsWith(`fullrepo:${b.sourceRef}:`) &&
      /^\d+$/.test(b.chunkId.slice(`fullrepo:${b.sourceRef}:`.length)) &&
      hash(`${b.sourceRef}:${b.chunkId.slice(`fullrepo:${b.sourceRef}:`.length)}:${b.content}`) === b.contentHash);
    if (!b || seen.has(p.treeNodeId) || !allowed.has(p.sourceRef) || p.workspaceId !== input.grant.workspaceId ||
        p.workspaceRevision !== input.workspaceRevision || b.workspaceRevision !== input.workspaceRevision ||
        b.packetKey !== p.packetKey || !b.packetRevision || b.packetRevision !== p.packetRevision ||
        b.workspaceId !== p.workspaceId || b.chunkId !== p.chunkId || b.sourceRef !== p.sourceRef ||
        b.sourceRevision !== p.sourceRevision || input.sourceRevisionByRef[p.sourceRef] !== p.sourceRevision ||
        b.contentHash !== p.contentHash || b.treeNodeId !== p.treeNodeId || !b.symbolVersionId ||
        !b.qualifiedSymbol || b.qualifiedSymbol !== p.qualifiedSymbol ||
        b.startByte !== p.byteStart || b.endByte !== p.byteEnd || b.astContentHash !== p.astContentHash ||
        !chunkMatches || b.startByte < b.chunkStartByte || b.endByte > b.chunkEndByte ||
        !Number.isSafeInteger(b.startByte) || !Number.isSafeInteger(b.endByte) || b.startByte < 0 ||
        b.endByte <= b.startByte || b.endByte > b.sourceBytes.length ||
        'sha256:' + hash(b.sourceBytes) !== b.sourceRevision || !chunkHashMatches ||
        hash(b.sourceBytes.subarray(b.startByte, b.endByte)) !== b.astContentHash) throw new Error('GO_AST_CANONICAL_BINDING_MISMATCH');
    seen.add(p.treeNodeId);
    return { id: b.chunkId, packetKey: b.packetKey, sourceRef: b.sourceRef, sourceRevision: b.sourceRevision,
      workspaceId: p.workspaceId, workspaceRevision: b.workspaceRevision, contentHash: b.contentHash,
      content: b.content, summary: '', score: 1, scoreSource: 'ast_tree' as const,
      symbolVersionId: b.symbolVersionId, treeNodeId: b.treeNodeId, identityStatus: 'canonical' as const,
      identitySource: 'symbol_version_id' as const, retrievalExecutor: 'go_semantic_ast' };
  });
}
