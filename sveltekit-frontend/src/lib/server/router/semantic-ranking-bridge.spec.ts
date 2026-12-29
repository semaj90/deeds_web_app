import { describe, expect, it } from 'vitest';
import { cosineSimilarity, scoreIntentMatch, scoreSemanticSimilarity } from './semantic-ranking-bridge.js';

describe('semantic-ranking-bridge', () => {
  it('handles regex metacharacters in code queries without throwing or falling back to 0.5', () => {
    const match = scoreSemanticSimilarity('fetch(url) c++ foo.bar', 'fetch(url)', 'Handles c++ and foo.bar calls', []);
    const miss = scoreSemanticSimilarity('fetch(url) c++ foo.bar', 'unrelated', 'Does something else', []);
    expect(match).toBeGreaterThan(miss);
    expect(miss).toBeCloseTo(0.2, 6); // 0.6 * 0 + 0.4 * 0.5
  });

  it('scores repeated matching terms monotonically higher (no negative IDF)', () => {
    const zero = scoreSemanticSimilarity('graph', 'tool', 'no hit', []);
    const one = scoreSemanticSimilarity('graph', 'graph', 'single hit', []);
    const three = scoreSemanticSimilarity('graph', 'graph', 'graph query graph index', []);
    expect(one).toBeGreaterThan(zero);
    expect(three).toBeGreaterThan(one);
    expect(three).toBeLessThanOrEqual(1);
  });

  it('returns neutral embedding baseline for empty query', () => {
    expect(scoreSemanticSimilarity('   ', 'tool', 'desc', [])).toBeCloseTo(0.2, 6);
  });

  it('matches intents deterministically and computes cosine similarity safely', () => {
    expect(scoreIntentMatch('find symbol where defined', 'rg', ['CODE_SEARCH'])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1, 2], [1])).toBe(0);
    expect(cosineSimilarity([3, 4], [3, 4])).toBeCloseTo(1, 9);
  });
});
