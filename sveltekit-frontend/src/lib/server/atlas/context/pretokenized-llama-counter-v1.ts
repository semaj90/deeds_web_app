import { createHash } from 'node:crypto';

const MAX_TEXTS = 128;
const MAX_TEXT_BYTES = 64 * 1024;

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

export interface PreTokenizedCounterResultV1 {
  tokenizer: {
    revision: string;
    countTokens: (text: string) => number;
  };
  modelId: string;
  uniqueCount: number;
  totalTokens: number;
  tableChecksum: string;
}

/**
 * Pre-tokenize an explicit bounded set of strings against llama-server (:8090)
 * and return a synchronous `{ revision, countTokens }` adapter matching
 * `VerifiedContextServicePortsV1.tokenizer`.
 *
 * Fail-closed: verifies live `/v1/models` identity and throws
 * `PRETOKENIZED_TEXT_MISSING` for any string not pre-tokenized (never falls
 * back to `chars/4` heuristics).
 */
export async function buildPreTokenizedLlamaCounterV1(input: {
  endpoint: string;
  modelId: string;
  texts: readonly string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<PreTokenizedCounterResultV1> {
  const modelId = input.modelId.trim();
  if (!modelId) throw new Error('PRETOKENIZE_MODEL_ID_REQUIRED');
  if (input.texts.length === 0 || input.texts.length > MAX_TEXTS) {
    throw new Error('PRETOKENIZE_TEXT_BATCH_OUT_OF_BOUNDS');
  }

  const uniqueByHash = new Map<string, string>();
  for (const text of input.texts) {
    if (typeof text !== 'string') throw new Error('PRETOKENIZE_TEXT_INVALID');
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
      throw new Error('PRETOKENIZE_TEXT_TOO_LARGE');
    }
    const key = sha256(text);
    if (!uniqueByHash.has(key)) uniqueByHash.set(key, text);
  }

  const base = input.endpoint.replace(/\/+$/, '');
  const fetchFn = input.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(input.timeoutMs ?? 15_000);

  const modelsRes = await fetchFn(`${base}/v1/models`, { signal, redirect: 'error' });
  if (!modelsRes.ok) throw new Error('PRETOKENIZE_MODEL_IDENTITY_UNAVAILABLE');
  const modelsBody = (await modelsRes.json()) as { data?: Array<{ id?: unknown }> };
  if (!Array.isArray(modelsBody.data) || !modelsBody.data.some((m) => m.id === modelId)) {
    throw new Error('PRETOKENIZE_MODEL_IDENTITY_MISMATCH');
  }

  const counts = new Map<string, number>();
  let totalTokens = 0;
  for (const [key, text] of uniqueByHash.entries()) {
    if (text.length === 0) {
      counts.set(key, 0);
      continue;
    }
    const res = await fetchFn(`${base}/tokenize`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: text, add_special: false, parse_special: true }),
      signal,
      redirect: 'error',
    });
    if (!res.ok) throw new Error('PRETOKENIZE_ENDPOINT_FAILED');
    const body = (await res.json()) as { tokens?: unknown };
    if (
      !Array.isArray(body.tokens)
      || !body.tokens.every((t) => typeof t === 'number' && Number.isSafeInteger(t) && t >= 0)
    ) {
      throw new Error('PRETOKENIZE_RESPONSE_INVALID');
    }
    counts.set(key, body.tokens.length);
    totalTokens += body.tokens.length;
  }

  const sortedEntries = [...counts.entries()].sort(([a], [b]) => a.localeCompare(b, 'en'));
  const tableChecksum = sha256(JSON.stringify({ schema: 'atlas.pretokenized-counts.v1', modelId, entries: sortedEntries }));
  const revision = `llama-tokenize:${modelId}:${tableChecksum.slice(0, 16)}`;

  return {
    tokenizer: {
      revision,
      countTokens(text: string): number {
        const value = counts.get(sha256(text));
        if (value === undefined) throw new Error('PRETOKENIZED_TEXT_MISSING');
        return value;
      },
    },
    modelId,
    uniqueCount: counts.size,
    totalTokens,
    tableChecksum,
  };
}
