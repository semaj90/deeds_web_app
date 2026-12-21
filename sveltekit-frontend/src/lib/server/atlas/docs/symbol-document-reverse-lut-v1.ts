import { createHash } from 'node:crypto';
import {
  assertCandidateOrdinalMapIntegrityV1,
  type CandidateOrdinalMapV1,
} from '../features/canonical-candidate-v1.js';
import type { ExternalDocCitationReadbackV1 } from './external-doc-citation-readback-v1.js';

type SymbolReadback = {
  symbolVersionId: string;
  stableSymbolId: string;
  sourceRef: string;
  sourceRevision: string;
  workspaceRevision: string;
  sourceBytes: Uint8Array;
  byteStart: number;
  byteEnd: number;
  declarationSha256: string;
};

// An explicit proposed mapping, supplied by the symbol/document evidence producer.
// A name match alone never establishes that an API is implemented.
type DocLink = {
  symbolVersionId: string;
  chunkId: string;
  chunkEvidenceRevision: string;
  startByteInChunk: number;
  endByteInChunk: number;
  evidenceText: string;
  relation: 'DOCUMENTS_API' | 'IMPLEMENTS_FEATURE' | 'TESTS_FEATURE';
};

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const span = (bytes: Uint8Array, start: number, end: number) => {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > bytes.length) {
    throw new Error('INVALID_UTF8_SPAN');
  }
  const part = bytes.subarray(start, end);
  new TextDecoder('utf-8', { fatal: true }).decode(part);
  return part;
};

/** Scratch-only reverse lookup. Inputs must come from the existing readback owners. */
export function buildSymbolDocumentReverseLutV1(input: {
  map: CandidateOrdinalMapV1;
  symbols: readonly SymbolReadback[];
  docs: ExternalDocCitationReadbackV1;
  links: readonly DocLink[];
}) {
  assertCandidateOrdinalMapIntegrityV1(input.map);
  if (input.symbols.length > 256 || input.links.length > 1024 || input.docs.citations.length > 10) {
    throw new Error('SYMBOL_DOCUMENT_LUT_BUDGET_EXCEEDED');
  }
  if (input.docs.status !== 'VERIFIED' || input.docs.blockers.length || !input.docs.readOnly || input.docs.writesPerformed) {
    throw new Error('DOCUMENT_READBACK_UNVERIFIED');
  }
  const rows: Array<{
    candidateOrdinal: number; symbolVersionId: string; stableSymbolId: string;
    sourceRef: string; sourceRevision: string; workspaceRevision: string;
    chunkId: string; documentSourceRevision: string; chunkEvidenceRevision: string;
    documentStartByte: number; documentEndByte: number; relation: DocLink['relation'];
    declarationSha256: string; documentEvidenceSha256: string;
  }> = [];
  const rejected: Array<{ link: DocLink; reason: string }> = [];
  const seenLinks = new Set<string>();
  for (const link of input.links) {
    try {
      if (!['DOCUMENTS_API', 'IMPLEMENTS_FEATURE', 'TESTS_FEATURE'].includes(link.relation)) throw new Error('RELATION_INVALID');
      const candidates = input.map.candidates.filter(c => c.symbolVersionId === link.symbolVersionId);
      const symbols = input.symbols.filter(s => s.symbolVersionId === link.symbolVersionId);
      const docs = input.docs.citations.filter(d => d.chunkId === link.chunkId && d.chunkEvidenceRevision === link.chunkEvidenceRevision);
      if (candidates.length !== 1 || symbols.length !== 1 || docs.length !== 1) throw new Error('IDENTITY_MISSING_OR_AMBIGUOUS');
      const c = candidates[0]!, s = symbols[0]!, d = docs[0]!;
      if (c.degradedIdentity || !c.sourceRef || c.sourceRef !== s.sourceRef ||
        c.sourceRevision !== s.sourceRevision || c.workspaceRevision !== s.workspaceRevision ||
        s.sourceRevision !== `sha256:${hash(s.sourceBytes)}`) throw new Error('CODE_SOURCE_BINDING_MISMATCH');
      if (!s.stableSymbolId || hash(span(s.sourceBytes, s.byteStart, s.byteEnd)) !== s.declarationSha256) {
        throw new Error('DECLARATION_DIGEST_MISMATCH');
      }
      const docBytes = Buffer.from(d.verifiedText, 'utf8');
      if (d.sourceAuthority !== 'OFFICIAL' || hash(docBytes) !== d.chunkChecksum ||
        d.endByte - d.startByte !== docBytes.length) throw new Error('DOCUMENT_COORDINATES_MISMATCH');
      const evidence = span(docBytes, link.startByteInChunk, link.endByteInChunk);
      if (!Buffer.from(evidence).equals(Buffer.from(link.evidenceText, 'utf8'))) throw new Error('DOCUMENT_EVIDENCE_MISMATCH');
      const linkKey = JSON.stringify([link.symbolVersionId, link.chunkId, link.chunkEvidenceRevision,
        link.startByteInChunk, link.endByteInChunk, link.relation]);
      if (seenLinks.has(linkKey)) throw new Error('DUPLICATE_LINK');
      seenLinks.add(linkKey);
      rows.push({
        candidateOrdinal: c.candidateOrdinal, symbolVersionId: s.symbolVersionId, stableSymbolId: s.stableSymbolId,
        sourceRef: s.sourceRef, sourceRevision: s.sourceRevision, workspaceRevision: s.workspaceRevision,
        chunkId: d.chunkId, documentSourceRevision: d.sourceRevision, chunkEvidenceRevision: d.chunkEvidenceRevision,
        documentStartByte: d.startByte + link.startByteInChunk, documentEndByte: d.startByte + link.endByteInChunk,
        relation: link.relation, declarationSha256: s.declarationSha256, documentEvidenceSha256: hash(evidence),
      });
    } catch (error) {
      rejected.push({ link, reason: error instanceof Error ? error.message : 'READBACK_FAILED' });
    }
  }
  const bySymbol = new Map<string, typeof rows>();
  const byDocument = new Map<string, typeof rows>();
  for (const row of rows) {
    for (const [index, key] of [[bySymbol, row.symbolVersionId], [byDocument, row.chunkId]] as const) {
      const existing = index.get(key);
      if (existing) existing.push(row);
      else index.set(key, [row]);
    }
  }
  return {
    status: 'PROPOSAL_ONLY' as const, canonicalAuthority: false as const,
    ordinalMapChecksum: input.map.ordinalMapChecksum, workspaceRevision: input.map.workspaceRevision,
    rows, rejected,
    lookupSymbol: (id: string) => [...(bySymbol.get(id) ?? [])],
    lookupDocument: (id: string) => [...(byDocument.get(id) ?? [])],
  };
}
