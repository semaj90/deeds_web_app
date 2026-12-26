import { describe, expect, it, vi } from 'vitest';
import { deriveCodeSourceRevisionV1 } from '../identity/code-source-revision-v1.js';
import {
  buildWorkspaceRevisionRecordV1,
  buildWorkspaceSourceBindingsV1,
  type WorkspaceRevisionRecordV1,
  type WorkspaceSourceBindingV1,
} from '../identity/workspace-source-binding-v1.js';
import { createGraphifyLifecycleWriterDepsV1, runGraphifyLifecycleCompositionV1 } from './graphify-lifecycle-composition-v1.js';

function fixture(): { record: WorkspaceRevisionRecordV1; bindings: WorkspaceSourceBindingV1[] } {
  const producerRevision = 'graphify-lifecycle-composition-v1:test';
  const source = deriveCodeSourceRevisionV1('export const a = 1;\n');
  const entry = {
    sourceRef: 'src/a.ts',
    sourceRevision: source.sourceRevision,
    contentDigest: source.contentDigest,
    byteLength: source.byteLength,
    gitBlobOid: null,
  };
  const workspace = buildWorkspaceRevisionRecordV1({
    repositoryId: 'fixture/parent-atlas',
    gitObjectFormat: 'sha1',
    baseCommitOid: 'a'.repeat(40),
    baseTreeOid: 'b'.repeat(40),
    gitHeadRef: 'refs/heads/fixture',
    dirty: true,
    entries: [entry],
    generatedAt: '2026-12-26T00:00:00.000Z',
    producerRevision,
  });
  const bindings = buildWorkspaceSourceBindingsV1({
    record: workspace.record,
    entries: workspace.entries,
    trackedAtBaseCommit: new Map([['src/a.ts', false]]),
    dirtyRelativeToBaseCommit: new Map([['src/a.ts', true]]),
    producerRevision,
  });
  return { record: workspace.record, bindings };
}

describe('runGraphifyLifecycleCompositionV1', () => {
  it('constructs an explicit writer adapter without invoking any owner', () => {
    const client = { query: vi.fn() };
    const fanout = vi.fn();
    const deps = createGraphifyLifecycleWriterDepsV1({
      client,
      workspaceId: '11111111-1111-4111-8111-111111111111',
      parserContractVersion: 'parser:v1',
      extractionContractVersion: 'extract:v1',
      fanout,
    });

    expect(Object.keys(deps).sort()).toEqual(['close', 'fanout', 'open']);
    expect(typeof deps.open).toBe('function');
    expect(deps.fanout).toBe(fanout);
    expect(typeof deps.close).toBe('function');
    expect(client.query).not.toHaveBeenCalled();
  });

  it('opens, propagates the exact run id through fanout, then closes it', async () => {
    const { record, bindings } = fixture();
    const events: string[] = [];
    const deps = {
      open: vi.fn(async (input: { record: WorkspaceRevisionRecordV1; bindings: readonly WorkspaceSourceBindingV1[] }) => {
        expect(input.record.workspaceRevision).toBe(record.workspaceRevision);
        expect(input.bindings).toEqual(bindings);
        events.push('open');
        return { runId: 'run-1', status: 'RUNNING' };
      }),
      fanout: vi.fn(async ({ runId, record: fanoutRecord }: { runId: string; record: WorkspaceRevisionRecordV1 }) => {
        expect(fanoutRecord).toBe(record);
        events.push(`fanout:${runId}`);
        return { status: 'SUCCEEDED' };
      }),
      close: vi.fn(async ({ runId }: { runId: string }) => { events.push(`close:${runId}`); return { status: 'COMPLETED' }; }),
    };

    const result = await runGraphifyLifecycleCompositionV1({ record, bindings, deps });
    expect(events).toEqual(['open', 'fanout:run-1', 'close:run-1']);
    expect(deps.close).toHaveBeenCalledWith({ runId: 'run-1' });
    expect(result.close).toEqual({ status: 'COMPLETED' });
  });

  it('does not close when fanout fails', async () => {
    const { record, bindings } = fixture();
    const close = vi.fn();
    const deps = {
      open: async () => ({ runId: 'run-2', status: 'RUNNING' }),
      fanout: async () => { throw new Error('FANOUT_FAILED'); },
      close,
    };

    await expect(runGraphifyLifecycleCompositionV1({ record, bindings, deps })).rejects.toThrow('FANOUT_FAILED');
    expect(close).not.toHaveBeenCalled();
  });

  it('fails closed when the opener returns no run id', async () => {
    const { record, bindings } = fixture();
    const fanout = vi.fn();
    const close = vi.fn();
    const deps = {
      open: async () => ({ runId: '', status: 'RUNNING' }),
      fanout,
      close,
    };

    await expect(runGraphifyLifecycleCompositionV1({ record, bindings, deps }))
      .rejects.toThrow('GRAPHIFY_LIFECYCLE_OPEN_MISSING_RUN_ID');
    expect(fanout).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it('refuses an incomplete or cross-workspace binding set before opening a run', async () => {
    const { record, bindings } = fixture();
    const open = vi.fn(async () => ({ runId: 'must-not-open' }));
    const deps = { open, fanout: vi.fn(), close: vi.fn() };

    await expect(runGraphifyLifecycleCompositionV1({ record, bindings: [], deps }))
      .rejects.toThrow('GRAPHIFY_LIFECYCLE_SOURCE_BINDING_COUNT_MISMATCH');
    expect(open).not.toHaveBeenCalled();

    const mismatched = [{
      ...bindings[0],
      workspaceRevision: `sha256:${'c'.repeat(64)}`,
    }];
    await expect(runGraphifyLifecycleCompositionV1({ record, bindings: mismatched, deps }))
      .rejects.toThrow('GRAPHIFY_LIFECYCLE_WORKSPACE_REVISION_MISMATCH');
    expect(open).not.toHaveBeenCalled();
  });

  it('refuses a type-cast workspace record without the canonical schema before opening', async () => {
    const { bindings } = fixture();
    const open = vi.fn(async () => ({ runId: 'must-not-open' }));
    const deps = { open, fanout: vi.fn(), close: vi.fn() };
    const invalid = { workspaceRevision: 'sha256:workspace', repositoryId: 'repo' } as WorkspaceRevisionRecordV1;

    await expect(runGraphifyLifecycleCompositionV1({ record: invalid, bindings, deps }))
      .rejects.toThrow('GRAPHIFY_LIFECYCLE_WORKSPACE_RECORD_INVALID');
    expect(open).not.toHaveBeenCalled();
  });
});
