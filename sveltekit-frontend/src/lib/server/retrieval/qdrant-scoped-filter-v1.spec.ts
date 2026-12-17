import { describe, expect, it } from 'vitest';
import { buildScopedQdrantFilterV1 } from './qdrant-filter-contract.js';

const revision = `sha256:${'a'.repeat(64)}`;
const workstation = { dataEnvironment: 'workstation', workspaceId: 'w1', workspaceRevision: revision } as const;

describe('buildScopedQdrantFilterV1', () => {
  it('pins a workstation search to its workspace and revision', () => {
    expect(buildScopedQdrantFilterV1(workstation).must).toEqual([
      { key: 'workspace_id', match: { value: 'w1' } },
      { key: 'workspace_revision', match: { value: revision } },
    ]);
  });
  it('pins a legal search to its case and keeps a narrowing condition', () => {
    const extra = { key: 'section_type', match: { value: 'holding' } };
    expect(buildScopedQdrantFilterV1({ dataEnvironment: 'legal-ai', caseId: 'c1' }, [extra]).must)
      .toEqual([{ key: 'case_id', match: { value: 'c1' } }, extra]);
  });
  it.each(['workspace_id', 'workspace_revision', 'case_id'])('refuses a caller-supplied %s', (key) => {
    expect(() => buildScopedQdrantFilterV1(workstation, [{ key, match: { value: 'other' } }]))
      .toThrow('QDRANT_SCOPE_CALLER_CONDITION_REFUSED');
  });
  it('refuses a nested condition that has no top-level key', () => {
    expect(() => buildScopedQdrantFilterV1(workstation, [{ should: [] }]))
      .toThrow('QDRANT_SCOPE_CALLER_CONDITION_REFUSED');
  });
  it('refuses an empty case, a malformed revision, and an unknown environment', () => {
    expect(() => buildScopedQdrantFilterV1({ dataEnvironment: 'legal-ai', caseId: ' ' })).toThrow('QDRANT_SCOPE_VALUE_MISSING');
    expect(() => buildScopedQdrantFilterV1({ ...workstation, workspaceRevision: '0' })).toThrow('QDRANT_SCOPE_WORKSPACE_REVISION_INVALID');
    expect(() => buildScopedQdrantFilterV1({ dataEnvironment: 'other' } as never)).toThrow('QDRANT_SCOPE_DATA_ENVIRONMENT_INVALID');
  });
});
