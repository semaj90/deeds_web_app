/**
 * Ollama and `embeddinggemma:latest` are retired (operator decision 2026-12-20).
 *
 * The legacy helpers and Ollama embedding endpoints fail here instead of producing
 * vectors. Stored `content_embedding_768` rows are still EG1, so an EG2 query vector
 * must not be substituted for them either. Dense search on those rows returns once
 * they are re-embedded (OLLAMA-RETIRE-03).
 *
 * `ATLAS_LEGACY_EMBEDDING_ENABLED=1` restores the old behaviour.
 */
export const LEGACY_EMBEDDING_RETIRED_CODE = 'LEGACY_EMBEDDING_RETIRED';

export class LegacyEmbeddingRetiredError extends Error {
  readonly code = LEGACY_EMBEDDING_RETIRED_CODE;

  constructor(caller: string) {
    super(`${LEGACY_EMBEDDING_RETIRED_CODE}: ${caller} is disabled; Ollama/EG1 embeddings are retired and stored vectors are not yet EG2.`);
    this.name = 'LegacyEmbeddingRetiredError';
  }
}

export function legacyEmbeddingEnabled(): boolean {
  return process.env.ATLAS_LEGACY_EMBEDDING_ENABLED === '1';
}

export function assertLegacyEmbeddingEnabled(caller: string): void {
  if (!legacyEmbeddingEnabled()) throw new LegacyEmbeddingRetiredError(caller);
}

const OLLAMA_ENV_KEYS = ['OLLAMA_BASE_URL', 'OLLAMA_EMBED_BASE_URL', 'OLLAMA_URL', 'OLLAMA_HOST'] as const;

/** True for an embedding request addressed to Ollama. Chat and generate calls are not matched. */
export function isOllamaEmbeddingRequest(url: string): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  if (!/\/api\/embed(dings)?\/?$/.test(target.pathname)) return false;
  if (target.port === '11434') return true;
  return OLLAMA_ENV_KEYS.some((key) => {
    const value = process.env[key]?.trim();
    if (!value) return false;
    try {
      return new URL(value.includes('://') ? value : `http://${value}`).host === target.host;
    } catch {
      return false;
    }
  });
}

const INSTALLED = Symbol.for('atlas.legacy-embedding-guard.v1');

/** Wraps global fetch once so direct Ollama embedding calls fail with a clear error. */
export function installOllamaEmbeddingGuardV1(): void {
  const scope = globalThis as typeof globalThis & { [INSTALLED]?: boolean };
  if (scope[INSTALLED]) return;
  scope[INSTALLED] = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!legacyEmbeddingEnabled() && isOllamaEmbeddingRequest(url)) {
      throw new LegacyEmbeddingRetiredError(`Ollama embedding request ${new URL(url).pathname}`);
    }
    return original(input, init);
  }) as typeof fetch;
}
