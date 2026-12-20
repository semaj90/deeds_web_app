import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTaskScopedEvidenceBriefV1,
  selectAndValidatePromptWithTokenizerV1,
  selectCompressionAwareContextItemsV1,
  type AuthenticatedTaskScopeV1,
  type EvidenceBriefCandidateInputV1,
} from './task-evidence-brief-v1.js';

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const SCOPE: AuthenticatedTaskScopeV1 = {
  taskId: 'task:eg2-001',
  actorId: 'actor:5',
  authenticated: true,
  expectedWorkspaceRevision: 'sha256:' + 'a'.repeat(64),
  expectedRepresentationRevision: 'eg2-rtx-v1',
};

function mkCandidate(
  text: string,
  overrides: Partial<EvidenceBriefCandidateInputV1> = {},
): EvidenceBriefCandidateInputV1 {
  const bytes = new TextEncoder().encode(text);
  return {
    packetKey: 'pkt:1',
    taskId: SCOPE.taskId,
    symbolId: 'sym:1',
    sourceRef: 'src/a.ts',
    workspaceRevision: SCOPE.expectedWorkspaceRevision,
    representationRevision: SCOPE.expectedRepresentationRevision,
    sourceRevision: 'sha256:' + 'b'.repeat(64),
    spanStartByte: 0,
    spanEndByte: bytes.byteLength,
    expectedSpanSha256: sha256(bytes),
    score: 0.9,
    resolvedBytes: bytes,
    ...overrides,
  };
}

describe('Task-Scoped Evidence Brief & Span Verifier (v1)', () => {
  it('verifies Unicode UTF-8 byte spans, extracts verbatim sentence, truncates preview, and preserves zero vs missing scores', () => {
    const unicodeText = '§12.4 Vérifier UTF-8 byte spans for 日本語 symbols. Secondary sentence ignored.';
    const zeroCandidate = mkCandidate('Zero score valid span.', {
      packetKey: 'pkt:zero',
      sourceRef: 'src/zero.ts',
      score: 0,
    });
    const unicodeCandidate = mkCandidate(unicodeText, {
      packetKey: 'pkt:unicode',
      sourceRef: 'src/unicode.ts',
      score: 0.95,
    });

    const brief = buildTaskScopedEvidenceBriefV1({
      taskScope: SCOPE,
      candidates: [unicodeCandidate, zeroCandidate],
      query: 'UTF-8 symbols',
      maxPreviewChars: 24,
    });

    expect(brief.status).toBe('PROPOSAL_ONLY');
    expect(brief.canonicalAuthority).toBe(false);
    expect(brief.writesPerformed).toBe(false);
    expect(brief.rejections).toEqual([]);
    expect(brief.items).toHaveLength(2);
    expect(brief.items[0]?.truncated).toBe(true);
    expect(brief.items[0]?.sentence).toBe('§12.4 Vérifier UTF-8 byte spans for 日本語 symbols.');
    expect(brief.items[1]?.score).toBe(0);
    expect(brief.items[1]?.scoreStatus).toBe('PRESENT_ZERO');
  });

  it('rejects unauthenticated scope, wrong SHA, mixed task identity, stale revision, missing representation, missing score, and overlapping spans', () => {
    const unauth = buildTaskScopedEvidenceBriefV1({
      taskScope: { ...SCOPE, authenticated: false },
      candidates: [mkCandidate('hello')],
      query: 'hello',
    });
    expect(unauth.status).toBe('REJECTED');
    expect(unauth.rejections[0]?.reasons).toContain('UNAUTHENTICATED_TASK_SCOPE');

    const base = mkCandidate('0123456789abcdef', { packetKey: 'pkt:ok' });
    const badSha = mkCandidate('hello', { packetKey: 'pkt:bad-sha', expectedSpanSha256: '0'.repeat(64) });
    const mixedTask = mkCandidate('hello', { packetKey: 'pkt:mixed', taskId: 'task:other' });
    const staleRev = mkCandidate('hello', {
      packetKey: 'pkt:stale',
      workspaceRevision: 'sha256:' + 'f'.repeat(64),
    });
    const missingRep = mkCandidate('hello', { packetKey: 'pkt:no-rep', representationRevision: null });
    const missingScore = mkCandidate('hello', { packetKey: 'pkt:no-score', score: null });
    const overlapping = mkCandidate('0123456789abcdef', {
      packetKey: 'pkt:overlap',
      spanStartByte: 4,
      spanEndByte: 12,
      expectedSpanSha256: sha256(new TextEncoder().encode('456789ab')),
    });

    const out = buildTaskScopedEvidenceBriefV1({
      taskScope: SCOPE,
      candidates: [base, badSha, mixedTask, staleRev, missingRep, missingScore, overlapping],
      query: '0123456789abcdef',
    });

    expect(out.items.map((i) => i.packetKey)).toEqual(['pkt:ok']);
    const byKey = Object.fromEntries(out.rejections.map((r) => [r.packetKey, r.reasons]));
    expect(byKey['pkt:bad-sha']).toContain('SPAN_SHA_MISMATCH');
    expect(byKey['pkt:mixed']).toContain('MIXED_TASK_IDENTITY');
    expect(byKey['pkt:stale']).toContain('STALE_WORKSPACE_REVISION');
    expect(byKey['pkt:no-rep']).toContain('MISSING_REPRESENTATION');
    expect(byKey['pkt:no-score']).toContain('MISSING_SCORE');
    expect(byKey['pkt:overlap']).toContain('OVERLAPPING_SOURCE_SPANS');
  });

  it('selects compression-aware context using pluggable tokenizer cost, preserves mandatory evidence, and restores SearchRuntime order', () => {
    const exactWordTokenizer = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
    const result = selectCompressionAwareContextItemsV1({
      tokenBudget: 10,
      countTokens: exactWordTokenizer,
      items: [
        {
          id: 'mandatory-heavy',
          text: 'one two three four five six seven', // 7 tokens
          relevanceScore: 0.4,
          graphScore: 0.2,
          evidenceQuality: 1.0,
          mandatory: true,
        },
        {
          id: 'optional-bloated',
          text: 'a b c d e f', // 6 tokens (won't fit in remaining 3)
          relevanceScore: 0.95,
          graphScore: 0.8,
          evidenceQuality: 0.9,
        },
        {
          id: 'optional-compact',
          text: 'dense exact span', // 3 tokens (fits in remaining 3)
          relevanceScore: 0.7,
          graphScore: 0.5,
          evidenceQuality: 0.8,
        },
      ],
    });

    expect(result.selected.map((s) => s.item.id)).toEqual(['mandatory-heavy', 'optional-compact']);
    expect(result.droppedIds).toEqual(['optional-bloated']);
    expect(result.totalTokensUsed).toBe(10);
    expect(result.canonicalAuthority).toBe(false);
    expect(result.writesPerformed).toBe(false);
  });

  it('precomputes :8090/tokenize counts with modelId cache key, validates whole prompt, and fails closed on errors', async () => {
    const cache = new Map<string, number>();
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { content: string };
      const count = body.content.split(/\s+/).filter(Boolean).length;
      return new Response(JSON.stringify({ tokens: Array.from({ length: count }, (_, i) => i + 1) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const ok = await selectAndValidatePromptWithTokenizerV1({
      items: [
        { id: 'm1', text: 'mandatory span tokens here', relevanceScore: 0.9, graphScore: 0.5, evidenceQuality: 1.0, mandatory: true },
        { id: 'o1', text: 'optional compact', relevanceScore: 0.7, graphScore: 0.4, evidenceQuality: 0.8 },
      ],
      promptPrefix: 'Fix task:',
      modelId: 'gemma4-legal-iq4xs-direct.gguf',
      contextWindow: 64,
      generationReserve: 32,
      cache,
      fetchImpl: fetchMock,
    });
    expect(ok.effectivePromptBudget).toBe(32);
    expect(ok.wholePromptTokens).toBeLessThanOrEqual(32);
    expect(ok.canonicalAuthority).toBe(false);
    expect([...cache.keys()].every((k) => k.startsWith('gemma4-legal-iq4xs-direct.gguf:'))).toBe(true);

    // Malformed tokenizer response fails closed
    const badFetch = vi.fn(async () => new Response(JSON.stringify({ tokens: 'not-an-array' }), { status: 200 })) as unknown as typeof fetch;
    await expect(
      selectAndValidatePromptWithTokenizerV1({
        items: [{ id: 'm1', text: 'hello', relevanceScore: 0.9, graphScore: 0.5, evidenceQuality: 1.0 }],
        promptPrefix: 'Fix:',
        modelId: 'gemma4-legal-iq4xs-direct.gguf',
        contextWindow: 64,
        generationReserve: 16,
        fetchImpl: badFetch,
      }),
    ).rejects.toThrow('TOKENIZER_MALFORMED_RESPONSE');

    // Whole-prompt overflow fails closed
    await expect(
      selectAndValidatePromptWithTokenizerV1({
        items: [{ id: 'm1', text: 'one two three four five six seven eight nine ten', relevanceScore: 0.9, graphScore: 0.5, evidenceQuality: 1.0, mandatory: true }],
        promptPrefix: 'Fix task:',
        modelId: 'gemma4-legal-iq4xs-direct.gguf',
        contextWindow: 20,
        generationReserve: 12,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow('CONTEXT_MANDATORY_EVIDENCE_EXCEEDS_BUDGET');
  });

  it('retries transient tokenizer transport failures within the timeout', async () => {
    const fetchImpl = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ tokens: [1, 2] }));
    const result = await selectAndValidatePromptWithTokenizerV1({ items: [], promptPrefix: 'prefix',
      modelId: 'fixture', contextWindow: 64, generationReserve: 0, fetchImpl });
    expect(result.wholePromptTokens).toBe(2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('bounds concurrent tokenizer requests while counting all candidates', async () => {
    let active = 0;
    let peak = 0;
    const fetchImpl = (async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      return new Response(JSON.stringify({ tokens: [1] }));
    }) as typeof fetch;
    const items = Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: `evidence ${i}`,
      relevanceScore: 1, graphScore: 0, evidenceQuality: 1 }));
    const result = await selectAndValidatePromptWithTokenizerV1({ items, promptPrefix: 'prefix',
      modelId: 'fixture', contextWindow: 64, generationReserve: 0, fetchImpl });
    expect(result.selection.selected).toHaveLength(12);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it('recounts the exact rendered prompt and removes optional evidence on boundary overflow', async () => {
    const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
      const text = JSON.parse(String(init?.body)).content as string;
      return new Response(JSON.stringify({ tokens: [...text].map(() => 1) }));
    }) as typeof fetch;
    const result = await selectAndValidatePromptWithTokenizerV1({
      items: [ { id: 'required', text: 'abc', relevanceScore: 1, graphScore: 0, evidenceQuality: 1, mandatory: true },
        { id: 'optional', text: 'def', relevanceScore: 1, graphScore: 0, evidenceQuality: 1 } ],
      promptPrefix: 'p', modelId: 'fixture', contextWindow: 10, generationReserve: 2, fetchImpl,
      serializePrompt: (prefix, items) => `${prefix}---${items.map(i => i.text).join('|')}`,
    });
    expect(result.selection.selected.map(s => s.item.id)).toEqual(['required']);
    expect(result.selection.droppedIds).toEqual(['optional']);
    expect(result.wholePromptTokens).toBe(7);
  });
});
