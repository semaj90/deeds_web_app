import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { retrieveExternalDocs } from './external-doc-admission.js';

const query = { provider: 'nvidia', product: 'cuda', productVersion: '13.2', architecture: 'sm86' };

describe('version-qualified external documentation lookup', () => {
  it('bounds and orders matching pages with exact architecture and version parameters', async () => {
    const run = vi.fn().mockResolvedValue({ rows: [{ id: 'p1', url: 'https://example.com', title: 'CUDA', evidence_revision: 'r1' }] });
    const result = await retrieveExternalDocs({ query: run } as unknown as Pool, { ...query, limit: 2 });
    expect(result).toEqual({ status: 'FOUND', pages: [{ id: 'p1', url: 'https://example.com', title: 'CUDA', evidenceRevision: 'r1' }] });
    expect(run.mock.calls[0][0]).toMatch(/architecture = \$4 ORDER BY id LIMIT \$5/);
    expect(run.mock.calls[0][1]).toEqual(['nvidia', 'cuda', '13.2', 'sm86', 2]);
  });

  it('reports alternatives only for the requested architecture without substituting pages', async () => {
    const run = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ product_version: '12.8' }] });
    expect(await retrieveExternalDocs({ query: run } as unknown as Pool, query)).toEqual({
      status: 'VERSION_NOT_INDEXED', requestedVersion: '13.2', availableVersions: ['12.8'],
    });
    expect(run.mock.calls[1][0]).toMatch(/architecture = \$4/);
    expect(run.mock.calls[1][1]).toEqual(['nvidia', 'cuda', '13.2', 'sm86']);
  });

  it('rejects invalid requests before querying', async () => {
    const run = vi.fn();
    for (const invalid of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { productVersion: ' ' }, { architecture: '' }]) {
      await expect(retrieveExternalDocs({ query: run } as unknown as Pool, { ...query, ...invalid }))
        .rejects.toThrow('INVALID_EXTERNAL_DOC_QUERY');
    }
    expect(run).not.toHaveBeenCalled();
  });
});
