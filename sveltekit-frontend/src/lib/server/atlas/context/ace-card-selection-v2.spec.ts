import { describe, expect, it } from 'vitest';
import { AceCardV2Schema, selectAceCardsV2 } from './ace-card-selection-v2.js';

const base = { schema: 'atlas.ace-card.v2' as const, cardId: 'card:a', cardChecksum: 'sha256:card', cardKind: 'SOURCE' as const, candidateOrdinal: 0, workspaceRevision: 'sha256:workspace', sourceRevision: 'sha256:source', candidateSnapshotRevision: 'candidate:v1', ordinalMapChecksum: 'sha256:ordinal', sourceRef: 'src/a.ts', evidenceRefs: ['e1'], title: 'Redis cache', lod0Identity: 'src/a.ts', lod1Structural: null, lod2Extractive: 'cache', lod3Semantic: null, lexicalTerms: ['redis', 'cache'], concepts: [], domains: ['infrastructure'], tokenEstimate: 5, canonicalAuthority: false as const };

it('selects required evidence first and refuses missing or cyclic dependencies', () => {
  const cards = [base, { ...base, cardId: 'card:b', candidateOrdinal: 1, evidenceRefs: ['e2'] }];
  const input = { cards, query: 'redis', workspaceRevision: base.workspaceRevision, candidateSnapshotRevision: base.candidateSnapshotRevision,
    ordinalMapChecksum: base.ordinalMapChecksum, maxCards: 2, tokenBudget: 10 };
  expect(selectAceCardsV2({ ...input, requiredCardIds: { 'card:a': ['card:b'] } }).selected.map(c => c.cardId)).toEqual(['card:b', 'card:a']);
  expect(selectAceCardsV2({ ...input, requiredCardIds: { 'card:a': ['card:b'], 'card:b': ['card:a'] } }).selected).toHaveLength(0);
  expect(selectAceCardsV2({ ...input, requiredCardIds: { 'card:a': ['missing'] } }).rejected).toContainEqual({ cardId: 'card:a', reason: 'DEPENDENCY_NOT_SELECTED' });
});

describe('ACE Card Selection V2', () => {
  it('selects revision-eligible cards within the token budget', () => {
    const result = selectAceCardsV2({ cards: [AceCardV2Schema.parse(base)], query: 'redis cache', workspaceRevision: 'sha256:workspace', candidateSnapshotRevision: 'candidate:v1', ordinalMapChecksum: 'sha256:ordinal', maxCards: 2, tokenBudget: 5 });
    expect(result.selected).toHaveLength(1);
    expect(result.estimatedTokens).toBe(5);
  });

  it('rejects stale cards before scoring', () => {
    const result = selectAceCardsV2({ cards: [AceCardV2Schema.parse({ ...base, workspaceRevision: 'sha256:old' })], query: 'redis', workspaceRevision: 'sha256:workspace', candidateSnapshotRevision: 'candidate:v1', ordinalMapChecksum: 'sha256:ordinal', maxCards: 2, tokenBudget: 10 });
    expect(result.selected).toHaveLength(0);
    expect(result.rejected[0]?.reason).toBe('WORKSPACE_REVISION_MISMATCH');
  });

  it('preserves distinct cards even when their evidence fetch identity is equivalent', () => {
    const first = AceCardV2Schema.parse({ ...base, cardId: 'card:first', evidenceRefs: ['e2', 'e1'] });
    const duplicate = AceCardV2Schema.parse({ ...base, cardId: 'card:duplicate', evidenceRefs: ['e1', 'e2'] });
    const result = selectAceCardsV2({ cards: [duplicate, first], query: 'redis cache', workspaceRevision: 'sha256:workspace', candidateSnapshotRevision: 'candidate:v1', ordinalMapChecksum: 'sha256:ordinal', maxCards: 4, tokenBudget: 20 });

    expect(result.selected.map((card) => card.cardId)).toEqual(['card:duplicate', 'card:first']);
    expect(result.rejected).toEqual([]);
  });

  it('keeps evidence from different source revisions or evidence sets distinct', () => {
    const samePathNewRevision = AceCardV2Schema.parse({ ...base, cardId: 'card:revision', sourceRevision: 'sha256:source-r2' });
    const differentEvidence = AceCardV2Schema.parse({ ...base, cardId: 'card:evidence', evidenceRefs: ['e3'] });
    const result = selectAceCardsV2({ cards: [base, samePathNewRevision, differentEvidence], query: 'redis cache', workspaceRevision: 'sha256:workspace', candidateSnapshotRevision: 'candidate:v1', ordinalMapChecksum: 'sha256:ordinal', maxCards: 4, tokenBudget: 20 });

    expect(result.selected.map((card) => card.cardId)).toHaveLength(3);
    expect(result.rejected).toEqual([]);
  });
});
