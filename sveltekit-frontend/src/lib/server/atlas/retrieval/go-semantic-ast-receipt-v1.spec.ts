import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyGoSemanticAstReceiptV1 } from './go-semantic-ast-receipt-v1.js';

const sha = (s: string) => 'sha256:' + createHash('sha256').update(s).digest('hex');
const runtime = { runId: 'run', toolCallId: 'tool', workspaceId: 'ws', workspaceRevision: 'ws-rev',
  packetKey: 'packet', packetRevision: 'packet-rev', sourceRevision: 'source-rev', sourceRef: 'a.ts' };
const p = { workspaceId: 'ws', workspaceRevision: 'ws-rev', packetKey: 'packet', packetRevision: 'packet-rev',
  sourceRef: 'a.ts', sourceRevision: 'source-rev', contentHash: 'a'.repeat(64), chunkId: 'chunk',
  treeNodeId: 'node', nodeKind: 'interface_declaration', qualifiedSymbol: 'Foo<T>', byteStart: 1, byteEnd: 9,
  parserName: 'tree-sitter', parserRevision: 'p', grammarRevision: 'g', astContentHash: 'b'.repeat(64) };
function fixture() {
  const wire = { workspace_id: 'ws', workspace_revision: 'ws-rev', packet_key: 'packet', packet_revision: 'packet-rev',
    source_ref: 'a.ts', source_revision: 'source-rev', content_hash: 'a'.repeat(64), chunk_id: 'chunk', tree_node_id: 'node',
    node_kind: 'interface_declaration', qualified_symbol: 'Foo<T>', byte_start: 1, byte_end: 9,
    parser_name: 'tree-sitter', parser_revision: 'p', grammar_revision: 'g', ast_content_hash: 'b'.repeat(64) };
  const outputChecksum = sha(JSON.stringify([wire]).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e'));
  const receipt = { schema: 'atlas.tool-receipt.v2', receiptId: 'receipt:run:tool', toolCallId: 'tool',
    toolName: 'atlas.semantic-ast-packets', runId: 'run', workspaceId: 'ws', workspaceRevision: 'ws-rev',
    packetKey: 'packet', packetRevision: 'packet-rev', sourceRevision: 'source-rev', succeeded: true,
    evidenceCount: 1, validationStatus: 'SOURCE_BYTES_VERIFIED', outputChecksum, canonicalAuthority: false, writesPerformed: false };
  const receiptChecksum = sha([receipt.schema, receipt.receiptId, receipt.toolCallId, receipt.toolName, receipt.runId,
    receipt.workspaceId, receipt.workspaceRevision, receipt.packetKey, receipt.packetRevision, receipt.sourceRevision,
    'true', '1', receipt.validationStatus, outputChecksum, ''].join('\0'));
  return { packets: [{ ...p }], receipt: { ...receipt, receiptChecksum } };
}
describe('Go semantic AST receipt', () => {
  it('verifies Go JSON encoding and request scope', () => {
    expect(verifyGoSemanticAstReceiptV1(fixture(), runtime).packets).toHaveLength(1);
  });
  it('rejects stale scope, changed packets, duplicated nodes and refusals', () => {
    expect(() => verifyGoSemanticAstReceiptV1(fixture(), { ...runtime, workspaceRevision: 'old' })).toThrow();
    const changed = fixture(); changed.packets[0].qualifiedSymbol = 'Other';
    expect(() => verifyGoSemanticAstReceiptV1(changed, runtime)).toThrow();
    const duplicate = fixture(); duplicate.packets.push({ ...p }); duplicate.receipt.evidenceCount = 2;
    expect(() => verifyGoSemanticAstReceiptV1(duplicate, runtime)).toThrow();
    const refused = fixture(); (refused.receipt as any).succeeded = false;
    expect(() => verifyGoSemanticAstReceiptV1(refused, runtime)).toThrow();
  });
});
