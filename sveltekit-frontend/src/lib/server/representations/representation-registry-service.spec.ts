import { describe, expect, it, vi } from 'vitest';
import { resolveEg2MrlProjectionBinding } from './representation-registry-service.js';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('$lib/server/db/client', () => ({ db: { execute } }));

describe('EG2 MRL projection mapping', () => {
  const scope = {
    workspaceRevision: `sha256:${'a'.repeat(64)}`,
    representationId: 'embeddinggemma2-trt-rtx-code-retrieval-doc-v1',
    representationRevision: 3,
    embeddingModelId: 'eg2-fixture',
    embeddingModelRevision: 'eg2-fixture-recipe',
  };
  const projectionRevision = `sha256:${'b'.repeat(64)}`;
  const binding = {
    schema: 'atlas.eg2-mrl-projection-binding.v1',
    representationRevision: 3,
    projectionRevision,
    embeddingModelId: scope.embeddingModelId,
    embeddingModelRevision: scope.embeddingModelRevision,
  };
  const row = (vector_name: string, override?: Partial<typeof binding>) => ({
    vector_name, binding: { ...binding, ...override },
  });

  it('resolves the same verified tuple on both dense vectors', async () => {
    execute.mockResolvedValueOnce({ rows: [row('eg2_256'), row('eg2_768')] });
    await expect(resolveEg2MrlProjectionBinding(scope)).resolves.toEqual({ projectionRevision });
  });

  it.each([
    [],
    [row('eg2_768')],
    [row('eg2_256'), row('eg2_768', { representationRevision: 2 })],
    [row('eg2_256'), row('eg2_768', { embeddingModelRevision: 'other-recipe' })],
    [row('eg2_256'), row('eg2_768', { projectionRevision: `sha256:${'c'.repeat(64)}` })],
  ].map((rows) => ({ rows })))('rejects unresolved or conflicting bindings %#', async ({ rows }) => {
    execute.mockResolvedValueOnce({ rows });
    await expect(resolveEg2MrlProjectionBinding(scope)).resolves.toBeNull();
  });
});
