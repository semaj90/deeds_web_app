import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');

describe('TRACE MCP embedding convergence', () => {
  it('bounds dev-context retrieval and preserves HTTP refusals', () => {
    expect(source).toContain("sveltePost('/api/code-intel/search', body, AbortSignal.timeout(5_000), true)");
    expect(source).toContain('if (requireSuccess && !res.ok) throw new Error(`SVELTE_HTTP_${res.status}`)');
    const handler = source.slice(source.indexOf("  'search.dev_context',"), source.indexOf('// ── kag.record_agent_run'));
    expect(handler).not.toContain('Promise.race');
    expect(handler).toContain("error.message.startsWith('SVELTE_HTTP_')");
    expect(handler).toContain('fall through to Postgres FTS');
  });
  it('routes embedding execution through the shared API with an explicit recipe', () => {
    expect(source.match(/\/api\/embed(?=['"`])/g)).toHaveLength(1);
    expect(source).toContain("sveltePost('/api/embed', { text: safeQuery, taskMode: mode })");
  });

  it('does not call Ollama embedding endpoints directly', () => {
    expect(source).not.toContain('/api/embeddings');
  });

  it('keeps unscoped hybrid search lexical-only until EG2 admission is available', () => {
    const start = source.indexOf("  'search.hybrid',");
    const end = source.indexOf('// ── trace.kag_search', start);
    const handler = source.slice(start, end);
    expect(handler).toContain('EG2_WORKSPACE_AND_PROJECTION_ADMISSION_REQUIRED');
    expect(handler).not.toContain('getOrComputeEmbedding(');
    expect(handler).not.toContain('searchQdrantCodeStrictV1(');
    expect(handler).toContain('semantic_failure: qdrantRes.error');
  });

  it('keeps raw vectors out of Valkey and never falls back to raw endpoint execution', () => {
    const start = source.indexOf('async function getOrComputeEmbedding(');
    const end = source.indexOf('// ── ACE hits cache', start);
    const helper = source.slice(start, end);
    expect(helper).not.toMatch(/\.setex\(|\.set\(|embed:mcp:v2:/);
    expect(helper).toContain('inputRecipe.mode !== mode || inputRecipe.promptRevision !== promptRevision');
    expect(source).toContain('inputRecipe.mode !== mode || inputRecipe.promptRevision !== promptRevision');
    expect(source).toContain('Canonical embedding API unavailable; direct executor fallback is disabled.');
    expect(source).not.toContain('embed:mcp:${createHash');
  });
});
