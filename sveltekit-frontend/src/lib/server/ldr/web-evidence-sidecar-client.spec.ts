import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
vi.mock('$lib/server/security/url-validator.js', () => ({
  validateExternalUrl: () => ({ valid: true }),
}));

import {
  classifyWebEvidenceProposalV1,
  fetchWebEvidenceFromSidecar,
} from './web-evidence-sidecar-client.js';

const digest = 'a'.repeat(64);
const responseBody = {
  schema: 'atlas.external-web-evidence.v1',
  fetcher: 'beautifulsoup',
  source_url: 'https://example.org/docs',
  source_id: 'source-1',
  source_revision: `sha256:${digest}`,
  title: 'Public API reference',
  document_checksum: digest,
  chunks: [{ text: 'Canonicalized page text.' }],
  truncated: false,
  canonical_authority: false,
  writes_performed: false,
};

describe('fetchWebEvidenceFromSidecar', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps the 8095 Pydantic response and preserves acquisition provenance', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(responseBody), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchWebEvidenceFromSidecar('https://example.org/docs', {
      provider: 'firecrawl',
      maximumChunks: 12,
      maximumChars: 12_000,
      overlapChars: 0,
    });

    expect(result).toMatchObject({
      sourceRevision: `sha256:${digest}`,
      documentChecksum: digest,
      text: 'Canonicalized page text.',
      provider: 'beautifulsoup',
      truncated: false,
      canonicalAuthority: false,
      writesPerformed: false,
    });
    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toMatchObject({
      provider: 'FIRECRAWL_V2',
      maximum_chunks: 12,
      maximum_chars: 12_000,
      overlap_chars: 0,
    });
  });

  it.each([
    ['wrong schema', { ...responseBody, schema: 'unknown.v1' }],
    ['missing write claims', { ...responseBody, writes_performed: undefined }],
    ['revision and checksum disagree', { ...responseBody, document_checksum: 'b'.repeat(64) }],
  ])('rejects %s instead of admitting partial or unqualified evidence', async (_label, body) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    await expect(fetchWebEvidenceFromSidecar('https://example.org/docs')).resolves.toBeNull();
  });

  it('treats a missing truncation flag as truncated so callers fail closed', async () => {
    const { truncated: _truncated, ...body } = responseBody;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    await expect(fetchWebEvidenceFromSidecar('https://example.org/docs')).resolves.toMatchObject({ truncated: true });
  });

  it('accepts only source-revision-bound, non-authoritative taxonomy proposals', async () => {
    const proposal = {
      schema: 'atlas.nlp-classification-proposal.v1',
      sourceRef: 'https://example.org/docs',
      sourceRevision: `sha256:${digest}`,
      domain: 'documentation',
      ontologyLabels: ['API documentation'],
      ontologyAdmission: { status: 'BELOW_CONFIDENCE', classId: null },
      canonicalAuthority: false,
      writesPerformed: false,
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(proposal), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await classifyWebEvidenceProposalV1({
      url: proposal.sourceRef,
      title: 'API docs',
      text: 'Source text for classifier.',
      sourceRevision: proposal.sourceRevision,
    });
    expect(result).toMatchObject({
      domain: 'documentation',
      ontologyLabels: ['API documentation'],
      canonicalAuthority: false,
      writesPerformed: false,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
      sourceRef: proposal.sourceRef,
      sourceRevision: proposal.sourceRevision,
      title: 'API docs',
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...proposal, sourceRevision: `sha256:${'b'.repeat(64)}` }), { status: 200 })));
    await expect(classifyWebEvidenceProposalV1({
      url: proposal.sourceRef,
      title: 'API docs',
      text: 'Source text for classifier.',
      sourceRevision: proposal.sourceRevision,
    })).resolves.toBeNull();
  });
});
