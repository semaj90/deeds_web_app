import { createHash } from 'node:crypto';

/** Read the serving chat template and tokenize its complete rendered prompt. */
export async function readSerializedChatTokensV1(input: {
  endpoint: string;
  modelId: string;
  messages: readonly { role: string; content: string }[];
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}) {
  if (!input.modelId.trim() || !input.messages.length) throw new Error('CHAT_TOKEN_IDENTITY_REQUIRED');
  const base = input.endpoint.replace(/\/+$/, '');
  const deadline = AbortSignal.timeout(input.timeoutMs ?? 5000);
  const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;
  const models = await (input.fetchImpl ?? fetch)(base + '/v1/models', { signal, redirect: 'error' });
  if (!models.ok) throw new Error('CHAT_MODEL_IDENTITY_UNAVAILABLE');
  const modelList = await models.json() as { data?: Array<{ id?: unknown }> };
  if (!Array.isArray(modelList.data) || !modelList.data.some(model => model.id === input.modelId))
    throw new Error('CHAT_MODEL_IDENTITY_MISMATCH');
  const post = async (route: string, body: unknown) => {
    const response = await (input.fetchImpl ?? fetch)(base + route, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal, redirect: 'error',
    });
    if (!response.ok) throw new Error('CHAT_TOKEN_READBACK_UNAVAILABLE');
    return await response.json() as Record<string, unknown>;
  };
  const { prompt } = await post('/apply-template', { messages: input.messages, add_generation_prompt: true });
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('CHAT_TEMPLATE_INVALID');
  const { tokens } = await post('/tokenize', { content: prompt, add_special: false, parse_special: true });
  if (!Array.isArray(tokens) || !tokens.length || !tokens.every(t => Number.isSafeInteger(t) && t >= 0))
    throw new Error('CHAT_TOKEN_RESPONSE_INVALID');
  return { tokens: tokens.length, promptSha256: createHash('sha256').update(prompt, 'utf8').digest('hex'),
    tokenSha256: createHash('sha256').update(JSON.stringify(tokens), 'utf8').digest('hex'), modelId: input.modelId };
}
