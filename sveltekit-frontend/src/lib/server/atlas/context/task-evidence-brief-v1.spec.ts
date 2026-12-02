import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildTaskScopedEvidenceBriefV1,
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
});
