import { createHash } from 'node:crypto';
import { normalizeLlamaServerBaseUrlV1 } from '../../ai/llama-server-model-resolver.js';
import { countLlama8090TokensV1 } from './task-evidence-brief-v1.js';
import { readSerializedChatTokensV1 } from './serialized-chat-token-readback-v1.js';

/** Resolve the same serving tokenizer for both segment and complete chat counts. */
export async function bindSemanticAceTokenizerV1(input: {
  endpoint: string; expectedModelId: string; expectedRuntimeIdentity: string; timeoutMs?: number;
  fetchImpl?: typeof fetch;
}) {
  const endpoint = normalizeLlamaServerBaseUrlV1(input.endpoint);
  const fetchFn = input.fetchImpl ?? fetch;
  const timeoutMs = input.timeoutMs ?? 5000;
  if (!input.expectedModelId.trim() || !/^runtime-props:[a-f0-9]{64}$/.test(input.expectedRuntimeIdentity))
    throw new Error('SEMANTIC_ACE_TOKENIZER_IDENTITY_REQUIRED');
  const verifyRuntime = async () => {
    const models = await fetchFn(endpoint + '/v1/models', { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!models.ok) throw new Error('SEMANTIC_ACE_TOKENIZER_UNAVAILABLE');
    const list = await models.json() as { data?: Array<{ id?: string }> };
    if (!list.data?.some(model => model.id === input.expectedModelId)) throw new Error('SEMANTIC_ACE_TOKENIZER_MODEL_MISMATCH');
    const response = await fetchFn(endpoint + '/props', { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!response.ok) throw new Error('SEMANTIC_ACE_TOKENIZER_UNAVAILABLE');
    const props = await response.json() as { model_path?: string; build_info?: string; model_alias?: string };
    if (!props.model_path || !props.build_info) throw new Error('SEMANTIC_ACE_TOKENIZER_UNAVAILABLE');
    const identity = 'runtime-props:' + createHash('sha256').update(JSON.stringify(
      [props.model_path, props.build_info, props.model_alias ?? null])).digest('hex');
    if (identity !== input.expectedRuntimeIdentity) throw new Error('SEMANTIC_ACE_TOKENIZER_IDENTITY_MISMATCH');
  };
  // Check again at use time so a replaced serving process cannot inherit the pin.
  await verifyRuntime();
  return {
    tokenizerRevision: input.expectedRuntimeIdentity,
    modelRevision: input.expectedModelId,
    countTokens: async (text: string) => {
      await verifyRuntime();
      return countLlama8090TokensV1({ text, modelId: input.expectedModelId, endpoint, timeoutMs, fetchImpl: fetchFn });
    },
    countChatTokens: async (messages: readonly { role: string; content: string }[]) => {
      await verifyRuntime();
      // The shared readback checks the loaded model list and uses the serving chat template.
      return readSerializedChatTokensV1({ endpoint, modelId: input.expectedModelId,
        messages, timeoutMs, fetchImpl: fetchFn });
    },
  };
}
