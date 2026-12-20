// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertLegacyEmbeddingEnabled,
  installOllamaEmbeddingGuardV1,
  isOllamaEmbeddingRequest,
  LegacyEmbeddingRetiredError,
} from './legacy-embedding-retired-v1.js';

afterEach(() => vi.unstubAllEnvs());

describe('legacy embedding retirement', () => {
  it('matches Ollama embedding endpoints only', () => {
    vi.stubEnv('OLLAMA_BASE_URL', 'http://ollama.internal:9999');
    expect(isOllamaEmbeddingRequest('http://127.0.0.1:11434/api/embed')).toBe(true);
    expect(isOllamaEmbeddingRequest('http://localhost:11434/api/embeddings')).toBe(true);
    expect(isOllamaEmbeddingRequest('http://ollama.internal:9999/api/embed')).toBe(true);
    expect(isOllamaEmbeddingRequest('http://127.0.0.1:11434/api/chat')).toBe(false);
    expect(isOllamaEmbeddingRequest('http://127.0.0.1:5173/api/embed')).toBe(false);
    expect(isOllamaEmbeddingRequest('http://127.0.0.1:8094/embed')).toBe(false);
    expect(isOllamaEmbeddingRequest('/api/embed')).toBe(false);
  });

  it('refuses by default and allows only with the explicit switch', () => {
    vi.stubEnv('ATLAS_LEGACY_EMBEDDING_ENABLED', '');
    expect(() => assertLegacyEmbeddingEnabled('test')).toThrow(LegacyEmbeddingRetiredError);
    vi.stubEnv('ATLAS_LEGACY_EMBEDDING_ENABLED', '1');
    expect(() => assertLegacyEmbeddingEnabled('test')).not.toThrow();
  });

  it('blocks a guarded fetch before it leaves the process and passes other requests through', async () => {
    vi.stubEnv('ATLAS_LEGACY_EMBEDDING_ENABLED', '');
    const inner = vi.fn(async () => new Response('ok'));
    vi.stubGlobal('fetch', inner);
    try {
      installOllamaEmbeddingGuardV1();
      await expect(fetch('http://127.0.0.1:11434/api/embed')).rejects.toThrow('LEGACY_EMBEDDING_RETIRED');
      expect(inner).not.toHaveBeenCalled();
      await fetch('http://127.0.0.1:11434/api/chat');
      expect(inner).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
