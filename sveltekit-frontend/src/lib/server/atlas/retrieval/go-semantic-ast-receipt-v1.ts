import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AtlasRuntimeContext } from '../atlas-runtime-context.js';

const id = z.string().min(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const packet = z.object({
  workspaceId: id, workspaceRevision: id, packetKey: id, packetRevision: id,
  sourceRef: id, sourceRevision: id, contentHash: digest, chunkId: id, treeNodeId: id,
  nodeKind: id, qualifiedSymbol: id, parentTreeNodeId: z.string().optional(),
  byteStart: z.number().int().nonnegative(), byteEnd: z.number().int().positive(),
  parserName: id, parserRevision: id, grammarRevision: id, astContentHash: digest,
});
const receipt = z.object({
  schema: z.literal('atlas.tool-receipt.v2'), receiptId: id, receiptChecksum: id,
  toolCallId: id, toolName: z.literal('atlas.semantic-ast-packets'), runId: id,
  workspaceId: id, workspaceRevision: id, packetKey: id, packetRevision: id, sourceRevision: id,
  succeeded: z.literal(true), evidenceCount: z.number().int().nonnegative(),
  validationStatus: z.literal('SOURCE_BYTES_VERIFIED'), outputChecksum: id,
  canonicalAuthority: z.literal(false), writesPerformed: z.literal(false), errorCode: z.string().optional(),
});
const response = z.object({ packets: z.array(packet).max(64), receipt });
const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');

// Go encoding/json marshals generated protobuf structs with snake_case tags and
// omits zero values. Its default HTML escaping is part of the existing receipt.
function goPacketJson(p: z.infer<typeof packet>) {
  const o: Record<string, unknown> = {};
  const fields = ['workspaceId','workspaceRevision','packetKey','packetRevision','sourceRef','sourceRevision',
    'contentHash','chunkId','treeNodeId','nodeKind','qualifiedSymbol','parentTreeNodeId','byteStart','byteEnd',
    'parserName','parserRevision','grammarRevision','astContentHash'] as const;
  for (const key of fields) {
    const value = p[key];
    if (value === undefined || value === '' || value === 0) continue;
    o[key.replace(/[A-Z]/g, c => '_' + c.toLowerCase())] = value;
  }
  return o;
}
function goJson(value: unknown) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function verifyGoSemanticAstReceiptV1(input: unknown, runtime: Pick<AtlasRuntimeContext,
  'runId' | 'workspaceId' | 'workspaceRevision' | 'packetKey' | 'packetRevision' | 'sourceRevision'> & { toolCallId: string; sourceRef: string }) {
  const parsed = response.parse(input), r = parsed.receipt;
  if (r.runId !== runtime.runId || r.toolCallId !== runtime.toolCallId || r.workspaceId !== runtime.workspaceId ||
      r.workspaceRevision !== runtime.workspaceRevision || r.packetKey !== runtime.packetKey ||
      r.packetRevision !== runtime.packetRevision || r.sourceRevision !== runtime.sourceRevision ||
      r.evidenceCount !== parsed.packets.length || !parsed.packets.length) throw new Error('GO_AST_RECEIPT_IDENTITY_MISMATCH');
  const seen = new Set<string>();
  for (const p of parsed.packets) {
    if (p.workspaceId !== runtime.workspaceId || p.workspaceRevision !== runtime.workspaceRevision ||
        p.packetKey !== runtime.packetKey || p.packetRevision !== runtime.packetRevision ||
        p.sourceRef !== runtime.sourceRef || p.sourceRevision !== runtime.sourceRevision ||
        p.byteEnd <= p.byteStart || seen.has(p.treeNodeId)) throw new Error('GO_AST_PACKET_IDENTITY_MISMATCH');
    seen.add(p.treeNodeId);
  }
  const output = sha(goJson(parsed.packets.map(goPacketJson)));
  const checksum = sha([r.schema, r.receiptId, r.toolCallId, r.toolName, r.runId, r.workspaceId,
    r.workspaceRevision, r.packetKey, r.packetRevision, r.sourceRevision, String(r.succeeded),
    String(r.evidenceCount), r.validationStatus, r.outputChecksum, r.errorCode ?? ''].join('\0'));
  if (output !== r.outputChecksum || checksum !== r.receiptChecksum) throw new Error('GO_AST_RECEIPT_CHECKSUM_MISMATCH');
  return parsed;
}
