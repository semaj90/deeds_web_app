import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { materializeGoSemanticAstCandidatesV1 } from './go-semantic-ast-candidates-v1.js';

const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
function fixture() {
  const sourceBytes = Buffer.from('export interface Foo {\r\n x: string;\r\n}');
  const content = sourceBytes.toString().replaceAll('\r\n', '\n');
  const workspaceId = '123e4567-e89b-42d3-a456-426614174000';
  const sourceRevision = 'sha256:' + hash(sourceBytes), workspaceRevision = 'ws-rev';
  const binding = { chunkId: 'chunk', packetKey: 'packet', packetRevision: 'packet-rev', workspaceId, sourceRef: 'a.ts', sourceRevision, workspaceRevision,
    contentHash: hash(content), chunkHashRecipe: 'utf8_v1' as 'utf8_v1' | 'fullrepo_path_ordinal_v1', symbolVersionId: 'symbol', qualifiedSymbol: 'Foo', treeNodeId: 'node', startByte: 7,
    endByte: sourceBytes.length, astContentHash: hash(sourceBytes.subarray(7)), content, sourceBytes,
    chunkStartByte: 0, chunkEndByte: sourceBytes.length, chunkRecipe: 'crlf_to_lf_v1' as const };
  const packet = { workspaceId, workspaceRevision, packetKey: 'packet', packetRevision: 'packet-rev', sourceRef: 'a.ts',
    sourceRevision, contentHash: hash(content), chunkId: 'chunk', treeNodeId: 'node', nodeKind: 'interface_declaration',
    qualifiedSymbol: 'Foo', byteStart: 7, byteEnd: sourceBytes.length, parserName: 'tree-sitter', parserRevision: 'p',
    grammarRevision: 'g', astContentHash: binding.astContentHash };
  return { packets: [packet], bindings: [binding], workspaceRevision, sourceRevisionByRef: { 'a.ts': sourceRevision },
    grant: { status: 'AUTHORIZED' as const, actorId: 'actor', workspaceId, workspaceRevision, repositoryIds: ['repo'],
      allowedSourceRefs: ['a.ts'], authorityRef: 'grant' } };
}
describe('source-bound Go AST candidates', () => {
  it('materializes only independently bound normalized source bytes', () => {
    expect(materializeGoSemanticAstCandidatesV1(fixture())[0]).toMatchObject({ packetKey: 'packet',
      symbolVersionId: 'symbol', scoreSource: 'ast_tree', identityStatus: 'canonical' });
  });
  it('verifies the historical fullrepo hash against the exact source and ordinal', () => {
    const f = fixture(), b = f.bindings[0];
    b.chunkId = 'fullrepo:a.ts:12';
    b.chunkHashRecipe = 'fullrepo_path_ordinal_v1';
    b.contentHash = hash(`a.ts:12:${b.content}`);
    f.packets[0].chunkId = b.chunkId;
    f.packets[0].contentHash = b.contentHash;
    expect(materializeGoSemanticAstCandidatesV1(f)).toHaveLength(1);
    b.chunkId = 'fullrepo:a.ts:13'; f.packets[0].chunkId = b.chunkId;
    expect(() => materializeGoSemanticAstCandidatesV1(f)).toThrow();
  });
  it('rejects stale grants, foreign sources, substituted bytes and duplicate bindings', () => {
    for (const mutate of [
      (f: ReturnType<typeof fixture>) => { f.grant.workspaceRevision = 'old'; },
      (f: ReturnType<typeof fixture>) => { f.grant.allowedSourceRefs = ['other.ts']; },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].content = 'changed'; },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].sourceBytes = Buffer.from('changed'); },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].packetRevision = 'stale'; },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].workspaceId = 'foreign'; },
      (f: ReturnType<typeof fixture>) => { f.bindings[0].qualifiedSymbol = 'Other'; },
      (f: ReturnType<typeof fixture>) => { f.bindings.push(f.bindings[0]); },
    ]) {
      const f = fixture(); mutate(f);
      expect(() => materializeGoSemanticAstCandidatesV1(f)).toThrow();
    }
  });
});
