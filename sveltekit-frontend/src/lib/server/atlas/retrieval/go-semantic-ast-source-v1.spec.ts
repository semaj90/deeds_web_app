import { describe, expect, it, vi } from 'vitest';
import { createGoSemanticAstSourceV1, type AdmittedSemanticAstBindingV1 } from './go-semantic-ast-source-v1.js';

const workspaceId = '123e4567-e89b-42d3-a456-426614174000';
const binding: AdmittedSemanticAstBindingV1 = {
  workspaceId, workspaceRevision: 'ws', packetKey: 'packet', packetRevision: 'rev', sourceRef: 'a.ts',
  sourceRevision: 'sha256:source', chunkId: 'chunk', contentHash: 'hash', chunkHashRecipe: 'utf8_v1', symbolVersionId: 'symbol', qualifiedSymbol: 'Foo',
  treeNodeId: 'node', startByte: 0, endByte: 1, astContentHash: 'ast', chunkStartByte: 0,
  chunkEndByte: 1, chunkRecipe: 'raw_v1', content: 'x', sourceBytes: Buffer.from('x'), threadId: 'thread', resourceId: 'resource'
};
const input = { query: 'symbol', runId: 'run', grant: { status: 'AUTHORIZED' as const, actorId: 'actor',
  workspaceId, workspaceRevision: 'ws', repositoryIds: ['repo'], allowedSourceRefs: ['a.ts'], authorityRef: 'grant' },
  sourceRevisionByRef: { 'a.ts': 'sha256:source' } };

describe('Go semantic AST source', () => {
  it('passes admitted identity and cancellation to the existing receipt client', async () => {
    const fetchPackets = vi.fn(async () => ({ packets: [{ treeNodeId: 'node' }] }));
    const source = createGoSemanticAstSourceV1({ resolveBindings: async () => [binding],
      fetchPackets: fetchPackets as never });
    const result = await source(input);
    expect(result?.bindings).toEqual([binding]);
    expect(fetchPackets).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run', packetRevision: 'rev',
      workspaceId, workspaceRevision: 'ws', sourceRevision: 'sha256:source' }), 'a.ts', expect.objectContaining({ limit: 64 }));
  });
  it('rejects foreign bindings before fetching and incomplete readback after fetching', async () => {
    const fetchPackets = vi.fn(async () => ({ packets: [] }));
    const foreign = createGoSemanticAstSourceV1({ resolveBindings: async () => [{ ...binding, sourceRef: 'other' }],
      fetchPackets: fetchPackets as never });
    await expect(foreign(input)).rejects.toThrow('GO_AST_BINDING_SCOPE_MISMATCH');
    expect(fetchPackets).not.toHaveBeenCalled();
    const incomplete = createGoSemanticAstSourceV1({ resolveBindings: async () => [binding], fetchPackets: fetchPackets as never });
    await expect(incomplete(input)).rejects.toThrow('GO_AST_BINDING_READBACK_INCOMPLETE');
  });
  it('propagates cancellation and service refusal', async () => {
    const source = createGoSemanticAstSourceV1({ resolveBindings: async () => [binding],
      fetchPackets: (async () => { throw Error('AST_ADMISSION_MISSING'); }) as never });
    await expect(source(input)).rejects.toThrow('AST_ADMISSION_MISSING');
    await expect(source({ ...input, signal: AbortSignal.abort() })).rejects.toThrow();
  });
});
