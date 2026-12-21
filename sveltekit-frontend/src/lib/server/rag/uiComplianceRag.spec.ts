// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));

describe('GemmaVectorStore (EG2)', () => {
  it('formats documents and queries with their EG2 task prefixes and ranks by cosine', async () => {
    const { GemmaVectorStore } = await import('./uiComplianceRag.js');
    const seen: string[] = [];
    const embed = async (text: string) => {
      seen.push(text);
      return text.includes('alpha') ? [1, 0] : [0, 1];
    };
    const store = new GemmaVectorStore(embed);
    await store.addTexts(['alpha doc', 'beta doc']);
    const hits = await store.similaritySearch('alpha question', 1);
    expect(hits[0].text).toBe('alpha doc');
    expect(seen.filter((t) => t.startsWith('title:')).length).toBe(2);
    expect(seen.at(-1)).toMatch(/^task: search result \| query: alpha question/);
  });

  it('propagates worker failure instead of falling back', async () => {
    const { GemmaVectorStore } = await import('./uiComplianceRag.js');
    const store = new GemmaVectorStore(async () => {
      throw new Error('EG2_DOWN');
    });
    await expect(store.addTexts(['x'])).rejects.toThrow('EG2_DOWN');
  });
});
