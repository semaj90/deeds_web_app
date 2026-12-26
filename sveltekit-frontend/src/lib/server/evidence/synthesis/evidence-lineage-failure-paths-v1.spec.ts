// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { LangExtractDocumentationFactsResponse } from '../../atlas/ai/langextract-transport.js';
import { contradictionEndpointV1, ReviewedContradictionLinkV1Schema } from './evidence-contradiction-link-v1.js';
import { proposeEvidenceWorkflowV1 } from './evidence-proposal-workflow-v1.js';
import { synthesizeEvidenceClaimsV1 } from './evidence-synthesis-v1.js';

const fixtureUrl = (name: string) => new URL(`./__fixtures__/${name}`, import.meta.url);
const sourceBytes = readFileSync(fixtureUrl('evidence-lineage-source-v1.txt'));
const receipt = JSON.parse(readFileSync(fixtureUrl('evidence-lineage-source-v1.receipt.json'), 'utf8'));
const text: string = receipt.expectedText;
const evidenceId = '22222222-2222-4222-8222-222222222222';
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// Extractor and summary replies below are mocks. They prove contract behaviour, not live 8095 or model output.
const facts = (spans = receipt.expectedSpans): LangExtractDocumentationFactsResponse => ({
  facts: spans.map((span: Record<string, unknown>, index: number) => ({
    schema: 'atlas.documentation-fact.v1', subject: `Witness ${index === 0 ? 'A' : 'B'}`, predicate: 'states',
    object: 'door state at 21:00', statement: String(span.exactText), evidenceText: span.exactText,
    sourceUrl: `evidence://${evidenceId}`, sourceRevision: receipt.sourceRevision,
    startChar: span.startChar, endChar: span.endChar, startByte: span.startByte, endByte: span.endByte,
    alignmentStatus: 'MATCH_EXACT', productVersion: 'mock-v1', confidence: 0.5, extractionMethod: 'langextract',
    customAttributesVersion: 'atlas.langextract-custom-attributes.v1', customAttributes: {}, canonicalAuthority: false,
  })),
  apiRules: [], provider: 'mock-provider', producerRevision: 'mock-producer-v1', inputHash: sha(sourceBytes),
  outputHash: 'f'.repeat(64), generationControls: {}, alignmentSummary: {}, canonicalAuthority: false,
}) as unknown as LangExtractDocumentationFactsResponse;
const unavailable = { status: 'UNAVAILABLE' as const, text: null, supportingClaimIds: [], provider: null, modelId: null, modelSelectionChecksum: null };
const generated = vi.fn(async ({ claims }: { claims: Array<{ claimId: string }> }) => ({
  status: 'GENERATED' as const, text: 'mock', supportingClaimIds: [claims[0]!.claimId], provider: 'llama-server' as const,
  modelId: 'mock-model', modelSelectionChecksum: 'a'.repeat(64),
}));
const noOak = vi.fn(async () => { throw new Error('offline'); });
const run = (overrides: Record<string, unknown> = {}, request: any = async () => facts(), summarize: any = generated, bytes: Uint8Array | undefined = sourceBytes) =>
  synthesizeEvidenceClaimsV1({ evidenceId, sourceRevision: receipt.sourceRevision, extractedText: text, caseId: null, enabled: true, ...overrides },
    bytes, request, summarize, noOak as any);

async function link() {
  const { claims } = await run();
  return ReviewedContradictionLinkV1Schema.parse({
    schema: 'atlas.reviewed-contradiction-link.v1', left: contradictionEndpointV1(claims[0]!), right: contradictionEndpointV1(claims[1]!),
    reviewedByUserId: 1, reviewedAt: '2026-12-26T00:00:00.000Z', rationale: 'Mock review for a contract test.', canonicalAuthority: false,
  });
}

describe('frozen lineage fixture', () => {
  it('matches its receipt byte for byte, including multi-byte spans', () => {
    expect(`sha256:${sha(sourceBytes)}`).toBe(receipt.sourceRevision);
    expect(sourceBytes.byteLength).toBe(receipt.byteLength);
    expect(sourceBytes.toString('utf8')).toBe(text);
    for (const span of receipt.expectedSpans) {
      expect(sourceBytes.subarray(span.startByte, span.endByte).toString('utf8')).toBe(span.exactText);
    }
    // The second span starts after a multi-byte character, so byte and character offsets must differ.
    expect(receipt.expectedSpans[1].startByte).toBeGreaterThan(receipt.expectedSpans[1].startChar);
    expect(receipt.workspaceRevision).toBeNull();
  });
});

describe('explicit synthesis outcomes', () => {
  it('returns a distinct outcome for every failure path', async () => {
    const cases = [
      [await run({}, undefined, undefined, new Uint8Array()), 'BLOCKED', 'SOURCE_BYTES_MISSING'],
      [await run({ sourceRevision: `sha256:${'0'.repeat(64)}` }), 'BLOCKED', 'SOURCE_REVISION_MISMATCH'],
      [await run({ extractedText: '  ' }), 'BLOCKED', 'EXTRACTED_TEXT_EMPTY'],
      [await run({}, async () => { throw new Error('8095 unavailable'); }), 'UNVERIFIED', 'LANGEXTRACT_UNAVAILABLE'],
      [await run({}, async () => facts([])), 'UNVERIFIED', 'LANGEXTRACT_RETURNED_NO_FACTS'],
      [await run({}, async () => facts([{ ...receipt.expectedSpans[0], exactText: 'not in the source' }])), 'UNVERIFIED', 'LANGEXTRACT_FACT_SPAN_REJECTED'],
      [await run({}, undefined, async () => unavailable), 'UNVERIFIED', 'SUMMARY_MODEL_UNAVAILABLE'],
    ] as const;
    for (const [result, outcome, reason] of cases) {
      expect(result.verificationOutcome).toBe(outcome);
      expect(result.reasonCodes).toContain(reason);
      expect(result.canonicalAuthority).toBe(false);
    }
  });

  it('does not infer a conflict from opposing statements alone', async () => {
    expect((await run()).verificationOutcome).toBe('PROPOSED');
  });

  it('returns CONFLICTED through the extractor path when a reviewed link matches both claims', async () => {
    const result = await run({ reviewedContradictionLinks: [await link()] });
    expect(result.verificationOutcome).toBe('CONFLICTED');
    expect(result.claims.map((claim) => claim.verificationStatus)).toEqual(['CONFLICTED', 'CONFLICTED']);
    expect(result.claims[0]!.contradictingClaimIds).toEqual([result.claims[1]!.claimId]);
  });

  it('reports a stale link as unresolved and leaves the claims unconflicted', async () => {
    const stale = await link();
    stale.right.exactTextSha256 = '0'.repeat(64);
    const result = await run({ reviewedContradictionLinks: [stale] });
    expect(result.verificationOutcome).toBe('UNVERIFIED');
    expect(result.reasonCodes).toEqual(['CONTRADICTION_LINK_UNRESOLVED']);
    expect(result.claims.every((claim) => claim.contradictingClaimIds.length === 0)).toBe(true);
  });

  it('rejects a link from a claim to itself', async () => {
    const value = await link();
    expect(ReviewedContradictionLinkV1Schema.safeParse({ ...value, right: value.left }).success).toBe(false);
  });
});

describe('independent readback', () => {
  const workflow = (readSource: () => Promise<Uint8Array>) => proposeEvidenceWorkflowV1({
    evidenceId, workspaceRevision: `sha256:${'b'.repeat(64)}`, sourceRevision: receipt.sourceRevision, caseId: null, extractedText: text, sourceBytes,
  }, { extract: async () => facts(), summarize: generated as any, searchOak: noOak as any, readSource, readSpanSource: async () => sourceBytes });

  it('replays to the same checksum and blocks changed source bytes', async () => {
    const first = await workflow(async () => sourceBytes);
    const second = await workflow(async () => sourceBytes);
    expect(first.status).toBe('PROPOSAL_ONLY');
    expect((second as any).readback.checksum).toBe((first as any).readback.checksum);
    expect(await workflow(async () => Buffer.from('changed'))).toMatchObject({ status: 'BLOCKED', reason: 'SOURCE_OR_CLAIM_READBACK_MISMATCH' });
    expect(await workflow(async () => { throw new Error('gone'); })).toMatchObject({ status: 'BLOCKED', reason: 'INDEPENDENT_SOURCE_READ_FAILED' });
  });
});
