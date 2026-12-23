import { describe, expect, it, vi } from 'vitest';
import { readTop10CheirankToolV1 } from './top10-cheirank-tool-v1.js';

describe('read-only top-ten diagnostic tool', () => {
  it('binds the response to the requested query and denies promotion', async () => {
    const run = vi.fn().mockResolvedValue({stdout:JSON.stringify({schema:'atlas.query-top10-cheirank.v1',
      query:'source lineage', results:[{sourceRef:'src/a.ts'}]})});
    const result = await readTop10CheirankToolV1('source lineage', run as never);
    expect(result.productionAdmission).toBe(false);
    expect(result.writesPerformed).toBe(false);
    expect(run.mock.calls[0][1]).toContain('--align');
  });
  it('rejects flags and mismatched responses', async () => {
    const run = vi.fn().mockResolvedValue({stdout:JSON.stringify({schema:'atlas.query-top10-cheirank.v1',
      query:'different',results:[]})});
    await expect(readTop10CheirankToolV1('--all', run as never)).rejects.toThrow();
    await expect(readTop10CheirankToolV1('source lineage', run as never)).rejects.toThrow('TOP10_QUERY_BINDING');
  });
});
