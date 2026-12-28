import { describe, expect, it, vi } from 'vitest';
import { indexEvidenceDocumentCanonicalV1 } from './evidence-document-indexer-v1.js';

describe('indexEvidenceDocumentCanonicalV1', () => {
  it('routes every legal chunk through the admitted EmbeddingGemma persistence port', async () => {
    const embed = vi.fn(async () => ({
      vector: Array.from({ length: 768 }, (_, index) => index === 0 ? 1 : 0),
      model: 'embeddinggemma:fixture',
      outputChecksum: 'fixture-output-checksum',
      provenance: { modelArtifactSha256: `sha256:${'a'.repeat(64)}` } as any,
    }));
    const persist = vi.fn(async () => undefined);

    const result = await indexEvidenceDocumentCanonicalV1({
      evidenceId: 'evidence-fixture',
      sourceRevision: `sha256:${'b'.repeat(64)}`,
      text: 'A short synthetic legal evidence document with a clearly bounded text body.',
      dependencies: { embed, persist },
    });

    expect(result.chunkCount).toBeGreaterThan(0);
    expect(result.persistedCount).toBe(result.chunkCount);
    expect(embed).toHaveBeenCalledTimes(result.chunkCount);
    expect(persist).toHaveBeenCalledTimes(result.chunkCount);
    expect(persist).toHaveBeenCalledWith(expect.objectContaining({
      evidenceId: 'evidence-fixture',
      sourceRevision: `sha256:${'b'.repeat(64)}`,
      model: 'embeddinggemma:fixture',
      embedding: expect.arrayContaining([1]),
    }));
  });

  it('records offsets into the untrimmed stored text and the PDF pages they cover', async () => {
    const persist = vi.fn(async (_input: any) => undefined);
    const text = '\n\n  The witness signed the lease on May 3.\nThe clerk stamped the second page.\n';
    const second = text.indexOf('The clerk');

    await indexEvidenceDocumentCanonicalV1({
      evidenceId: 'evidence-fixture',
      sourceRevision: `sha256:${'b'.repeat(64)}`,
      text,
      pageSpans: [{ pageNumber: 1, start: 4, end: second - 1 }, { pageNumber: 2, start: second, end: text.length - 1 }],
      dependencies: {
        embed: async () => ({ vector: [1], model: 'fixture', outputChecksum: 'c', provenance: {} as any }),
        persist,
      },
    });

    const [{ content, metadata }] = persist.mock.calls[0];
    expect(text.slice(metadata.startOffset, metadata.endOffset)).toBe(content);
    expect(metadata).toMatchObject({ pageStart: 1, pageEnd: 2 });
  });

  it('records no character offsets for Docling chunks that do not match the text', async () => {
    const persist = vi.fn(async (_input: any) => undefined);
    await indexEvidenceDocumentCanonicalV1({
      evidenceId: 'evidence-fixture',
      sourceRevision: `sha256:${'b'.repeat(64)}`,
      text: 'Cover sheet that the layout blocks do not include.',
      doclingBlocks: [{ type: 'paragraph', text: 'The witness signed the lease on May 3 before two notaries.', page: 4 }],
      dependencies: {
        embed: async () => ({ vector: [1], model: 'fixture', outputChecksum: 'c', provenance: {} as any }),
        persist,
      },
    });

    expect(persist.mock.calls[0][0].metadata).toMatchObject({ startOffset: null, endOffset: null, pageStart: 4, pageEnd: 4 });
  });

  it('rejects missing source lineage before embedding or persistence', async () => {
    const embed = vi.fn();
    const persist = vi.fn();
    await expect(indexEvidenceDocumentCanonicalV1({
      evidenceId: 'evidence-fixture',
      sourceRevision: 'unqualified',
      text: 'Synthetic text',
      dependencies: { embed, persist },
    })).rejects.toThrow('EVIDENCE_SOURCE_REVISION_INVALID');
    expect(embed).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });
});
