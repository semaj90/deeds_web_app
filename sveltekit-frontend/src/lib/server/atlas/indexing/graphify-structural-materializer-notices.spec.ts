import { describe, expect, it, vi } from 'vitest';

const astChunk = vi.fn();
vi.mock('$lib/server/nlp/miniforge-nlp-sidecar.js', () => ({ createMiniforgeNlpSidecarClient: () => ({ astChunk }) }));

import { create8095AstProvider } from './graphify-structural-materializer.js';

const input = { sourceRef: 'src/a.svelte', sourceRevision: 'r1', sourceVersionAnchor: 'content:a', sourceRevisionAuthority: 'PROVEN' as const, language: 'svelte', source: '<p/>' };
const run = (diagnostics: string[]) => {
  astChunk.mockResolvedValue({ source_revision: 'r1', file_path: 'src/a.svelte', syntax_status: 'CLEAN', diagnostics });
  return create8095AstProvider().materialize(input);
};

describe('8095 AST provider notices', () => {
  it('keeps a missing pinned grammar visible without failing the parse', async () => {
    const note = 'degraded_grammar: pinned Svelte grammar not loaded';
    await expect(run([note])).resolves.toMatchObject({ status: 'PROVEN', diagnostics: [note] });
  });

  it('still fails a parse error reported next to the notice', async () => {
    await expect(run(['degraded_grammar: x', 'Tree-sitter ERROR at line 1'])).resolves.toMatchObject({ status: 'RECOVERED_WITH_ERRORS' });
  });
});
