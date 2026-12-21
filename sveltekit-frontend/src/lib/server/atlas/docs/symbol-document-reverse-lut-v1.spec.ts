import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { materializeCandidateOrdinalMap } from '../features/canonical-candidate-v1.js';
import { buildSymbolDocumentReverseLutV1 } from './symbol-document-reverse-lut-v1.js';
import type { ExternalDocCitationReadbackV1 } from './external-doc-citation-readback-v1.js';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const rev = (s: string) => 'sha256:' + hash(s);
function fixture() {
  const source = 'export function read() {}';
  const workspaceRevision = rev('workspace');
  const sourceRevision = rev(source);
  const map = materializeCandidateOrdinalMap({
    workspaceRevision, candidateSnapshotRevision: rev('snapshot'), producerRevision: 'test-v1',
    candidates: [{ canonicalId: 'c1', packetKey: 'p1', sourceRef: 'src/read.ts',
      symbolVersionId: 'sv1', treeNodeId: null, workspaceRevision, sourceRevision,
      graphRevision: null, semanticRevision: null }],
  });
  const symbol = { symbolVersionId: 'sv1', stableSymbolId: 's1', sourceRef: 'src/read.ts',
    sourceRevision, workspaceRevision, sourceBytes: Buffer.from(source), byteStart: 0,
    byteEnd: Buffer.byteLength(source), declarationSha256: hash(source) };
  const text = 'read café';
  const doc = { schema: 'atlas.external-doc-verified-citation.v1' as const,
    chunkId: 'd1', pageId: 'page1', documentChunkOrdinal: 0, url: 'https://example.org/api',
    provider: null, product: null, productVersion: null, sourceRevision: rev(text),
    chunkEvidenceRevision: rev('doc-chunk'), startByte: 10, endByte: 10 + Buffer.byteLength(text),
    chunkChecksum: hash(text), verifiedText: text, sourceAuthority: 'OFFICIAL' as const, canonicalAuthority: false as const };
  const docs: ExternalDocCitationReadbackV1 = { schema: 'atlas.external-doc-citation-readback.v1',
    status: 'VERIFIED', citations: [doc], blockers: [], readOnly: true, writesPerformed: false };
  const link = { symbolVersionId: 'sv1', chunkId: 'd1', chunkEvidenceRevision: rev('doc-chunk'),
    startByteInChunk: 5, endByteInChunk: 10, evidenceText: 'café', relation: 'DOCUMENTS_API' as const };
  return { map, symbols: [symbol], docs, links: [link] };
}
describe('source-bound symbol document lookup', () => {
  it('preserves multiple links and independent source revisions', () => {
    const f = fixture();
    const lut = buildSymbolDocumentReverseLutV1({ ...f, links: [f.links[0]!,
      { ...f.links[0]!, startByteInChunk: 0, endByteInChunk: 4, evidenceText: 'read' }] });
    expect(lut.lookupSymbol('sv1')).toHaveLength(2);
    expect(lut.lookupDocument('d1')[0]).toMatchObject({ candidateOrdinal: 0, documentStartByte: 15,
      documentEndByte: 20, sourceRevision: f.symbols[0]!.sourceRevision,
      documentSourceRevision: f.docs.citations[0]!.sourceRevision });
    expect(lut.canonicalAuthority).toBe(false);
  });
  it('rejects duplicate evidence links', () => {
    const f = fixture();
    expect(buildSymbolDocumentReverseLutV1({ ...f, links: [f.links[0]!, f.links[0]!] }).rejected[0]?.reason)
      .toBe('DUPLICATE_LINK');
  });
  it('rejects a corrupted map', () => {
    const f = fixture();
    expect(() => buildSymbolDocumentReverseLutV1({ ...f, map: { ...f.map, ordinalMapChecksum: '0'.repeat(64) } })).toThrow();
  });
  it('rejects stale code and ambiguous symbol readback', () => {
    const f = fixture();
    expect(buildSymbolDocumentReverseLutV1({ ...f, symbols: [{ ...f.symbols[0]!, sourceBytes: Buffer.from('changed') }] }).rejected[0]?.reason)
      .toBe('CODE_SOURCE_BINDING_MISMATCH');
    expect(buildSymbolDocumentReverseLutV1({ ...f, symbols: [...f.symbols, ...f.symbols] }).rejected[0]?.reason)
      .toBe('IDENTITY_MISSING_OR_AMBIGUOUS');
  });
  it('rejects partial UTF-8 and mismatched evidence', () => {
    const f = fixture();
    expect(buildSymbolDocumentReverseLutV1({ ...f, links: [{ ...f.links[0]!, endByteInChunk: 9 }] }).rejected).toHaveLength(1);
    expect(buildSymbolDocumentReverseLutV1({ ...f, links: [{ ...f.links[0]!, evidenceText: 'other' }] }).rejected[0]?.reason)
      .toBe('DOCUMENT_EVIDENCE_MISMATCH');
  });
  it('refuses unverified documents and altered document bytes', () => {
    const f = fixture();
    expect(() => buildSymbolDocumentReverseLutV1({ ...f, docs: { ...f.docs, status: 'BLOCKED' } })).toThrow('DOCUMENT_READBACK_UNVERIFIED');
    expect(buildSymbolDocumentReverseLutV1({ ...f, docs: { ...f.docs,
      citations: [{ ...f.docs.citations[0]!, verifiedText: 'changed' }] } }).rejected[0]?.reason)
      .toBe('DOCUMENT_COORDINATES_MISMATCH');
  });
});
