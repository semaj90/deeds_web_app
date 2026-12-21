/**
 * Phase 4, Step 17: Gemma4 Invocation
 *
 * Call Gemma4 model for evidence-grounded synthesis.
 * - Input: ACEPacket with top-K candidates
 * - Output: Structured response with citations
 * - Timeout: 90 seconds
 * - Temperature: 0.3 (factual, legal domain)
 */

import fetch from 'node-fetch';
import { createHash } from 'node:crypto';
import { normalizeLlamaServerBaseUrlV1 } from '../ai/llama-server-model-resolver.js';

export interface GemmaRequest {
  model: string;
  messages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string;
  }>;
  temperature: number;
  max_tokens: number;
  timeout_ms?: number;
  stream?: boolean;
  stream_options?: { include_usage: boolean };
}

export interface GemmaResponse {
  verifiedInputTokens?: number;
  promptTokenSha256?: string;
  model: string;
  content: string;
  finish_reason: string;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  generated_at: string;
}

export class Gemma4Invoker {
  private gemmaUrl: string;
  private model: string | null = null; // resolved from /v1/models on first use — never hardcode a model id
  private temperature: number = 0.3;
  private maxTokens: number = 1024;
  private timeoutMs: number = 90000; // 90 seconds

  constructor(gemmaUrl: string = process.env.LLAMA_SERVER_URL ?? 'http://127.0.0.1:8090') {
    this.gemmaUrl = normalizeLlamaServerBaseUrlV1(gemmaUrl);
  }

  /**
   * Resolve whichever model llama-server currently has loaded.
   * Cached after first successful call; re-resolves if the server was restarted
   * with a different model (detected by a failed generation using the cached id).
   */
  private async resolveModel(refresh = false, cancellation?: AbortSignal): Promise<string> {
    if (!refresh && this.model) return this.model;
    const deadline = AbortSignal.timeout(5000);
    const response = await fetch(`${this.gemmaUrl}/v1/models`, { signal: cancellation ? AbortSignal.any([cancellation, deadline]) : deadline });
    if (!response.ok) {
      throw new Error(`Failed to resolve loaded model: /v1/models returned ${response.status}`);
    }
    const data = (await response.json()) as { data?: Array<{ id: string }> };
    const id = data.data?.[0]?.id;
    if (!id) {
      throw new Error('No model reported by /v1/models — is llama-server running with a model loaded?');
    }
    this.model = id;
    return id;
  }

  /**
   * Invoke Gemma4 with evidence context
   *
   * REQUIRED: stream: true (root CLAUDE.md "Gemma4 LLM Call Rules" hard rule).
   * With stream:false, the thinking/reasoning block fills reasoning_content
   * first (~350-400 tokens) before any content — a fixed max_tokens budget
   * can be exhausted by thinking alone, leaving content empty with
   * finish_reason:"length". Streaming accumulates content deltas as they
   * arrive and correctly stops on [DONE] regardless of thinking length.
   */
  async invoke(systemPrompt: string, userQuery: string, bound?: { modelRevision: string; maxInputTokens: number; reservedOutputTokens: number; contextLimitTokens: number; expectedPromptTokenSha256?: string }, onContentDelta?: (content: string) => void, cancellation?: AbortSignal): Promise<GemmaResponse> {
    const model = await this.resolveModel(!!bound, cancellation);

    const request: GemmaRequest & { stream: true } = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userQuery },
      ],
      temperature: this.temperature,
      max_tokens: this.maxTokens,
      timeout_ms: this.timeoutMs,
      stream: true,
    };

    let verifiedInputTokens: number | undefined;
    let promptTokenSha256: string | undefined;
    if (bound) {
      if (bound.modelRevision !== model) throw new Error('GEMMA_MODEL_ID_MISMATCH');
      if (!Number.isSafeInteger(bound.maxInputTokens) || bound.maxInputTokens < 1 || bound.maxInputTokens > 4096) {
        throw new Error('GEMMA_INPUT_BUDGET_INVALID');
      }
      if (!Number.isSafeInteger(bound.reservedOutputTokens) || bound.reservedOutputTokens < 1
        || !Number.isSafeInteger(bound.contextLimitTokens)
        || bound.maxInputTokens + bound.reservedOutputTokens > bound.contextLimitTokens) {
        throw new Error('GEMMA_OUTPUT_BUDGET_INVALID');
      }
      request.max_tokens = Math.min(this.maxTokens, bound.reservedOutputTokens);
      request.stream_options = { include_usage: true };
      const post = async (route: string, body: unknown) => {
        const response = await fetch(this.gemmaUrl + route, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
          signal: cancellation ? AbortSignal.any([cancellation, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000), redirect: 'error',
        });
        if (!response.ok) throw new Error('GEMMA_BUDGET_READBACK_UNAVAILABLE');
        return await response.json() as Record<string, unknown>;
      };
      const { prompt } = await post('/apply-template', { messages: request.messages, add_generation_prompt: true });
      if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('GEMMA_TEMPLATE_INVALID');
      const { tokens } = await post('/tokenize', { content: prompt, add_special: false, parse_special: true });
      if (!Array.isArray(tokens) || !tokens.length || !tokens.every(t => Number.isSafeInteger(t) && t >= 0)) {
        throw new Error('GEMMA_TOKEN_COUNT_INVALID');
      }
      verifiedInputTokens = tokens.length;
      promptTokenSha256 = createHash('sha256').update(JSON.stringify(tokens), 'utf8').digest('hex');
      if (bound.expectedPromptTokenSha256 !== undefined && promptTokenSha256 !== bound.expectedPromptTokenSha256)
        throw new Error('GEMMA_PROMPT_TOKEN_IDENTITY_MISMATCH');
      if (verifiedInputTokens > bound.maxInputTokens) throw new Error('GEMMA_INPUT_BUDGET_EXCEEDED');
    }

    try {
      // The deadline covers response streaming as well as initial headers.
      const deadline = AbortSignal.timeout(this.timeoutMs);
      const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
      const response = await fetch(`${this.gemmaUrl}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal, redirect: 'error',
        });

      if (!response.ok || !response.body) {
        throw new Error(`Gemma4 returned ${response.status || 'timeout'}`);
      }

      let assembled = '';
      let finishReason = 'unknown';
      let usage: GemmaResponse['usage'];
      let streamModelVerified = false;
      let streamFinished = false;
      const pendingDeltas: string[] = [];
      let receivedBytes = 0;
      const finishBoundStream = () => {
        if (bound && (finishReason !== 'stop' || !streamModelVerified || !usage))
          throw new Error('GEMMA_STREAM_INCOMPLETE');
        if (bound && !assembled.trim()) throw new Error('GEMMA_STREAM_EMPTY_CONTENT');
        if (bound) for (const delta of pendingDeltas) onContentDelta?.(delta);
      };
      const decoder = new TextDecoder();
      let buf = '';
      for await (const chunk of response.body as any) {
        if (bound) {
          receivedBytes += (chunk as Uint8Array).byteLength;
          if (!Number.isSafeInteger(receivedBytes) || receivedBytes > 4 * 1024 * 1024) {
            throw new Error('GEMMA_STREAM_BYTE_LIMIT');
          }
        }
        buf += decoder.decode(chunk as Buffer, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') {
            finishBoundStream();
            return { model, content: assembled.trim(), verifiedInputTokens, promptTokenSha256, finish_reason: finishReason,
              usage, generated_at: new Date().toISOString() };
          }
          try {
            const parsed = JSON.parse(payload);
            if (bound && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
              || (parsed.choices !== undefined && (!Array.isArray(parsed.choices) || parsed.choices.length > 1)))) {
              throw new Error('GEMMA_STREAM_EVENT_INVALID');
            }
            if (bound && typeof parsed.model === 'string' && parsed.model !== model) {
              throw new Error('GEMMA_STREAM_MODEL_ID_MISMATCH');
            }
            if (bound && parsed.model === model) streamModelVerified = true;
            if (bound && parsed.usage) {
              const u = parsed.usage;
              if (!Number.isSafeInteger(u.prompt_tokens) || !Number.isSafeInteger(u.completion_tokens)
                || !Number.isSafeInteger(u.total_tokens) || u.prompt_tokens !== verifiedInputTokens
                || u.completion_tokens < 0 || u.completion_tokens > request.max_tokens
                || u.total_tokens !== u.prompt_tokens + u.completion_tokens) {
                throw new Error('GEMMA_STREAM_USAGE_MISMATCH');
              }
            }
            const choice = parsed.choices?.[0];
            const content = choice?.delta?.content;
            if (bound && content != null && typeof content !== 'string') {
              throw new Error('GEMMA_STREAM_EVENT_INVALID');
            }
            if (bound && streamFinished && (typeof content === 'string' && content.length > 0 || choice?.finish_reason != null)) {
              throw new Error('GEMMA_STREAM_AFTER_FINISH');
            }
            if (typeof content === 'string' && content.length) {
              assembled += content;
              if (bound) pendingDeltas.push(content);
              else onContentDelta?.(content);
            }
            if (choice?.finish_reason != null) {
              finishReason = choice.finish_reason;
              streamFinished = true;
            }
            if (parsed.usage) usage = parsed.usage;
          } catch (error) {
            if (error instanceof Error && error.message.startsWith('GEMMA_STREAM_')) throw error;
            if (bound) throw new Error('GEMMA_STREAM_EVENT_INVALID');
            // Unbound legacy streams tolerate malformed SSE lines.
          }
        }
      }

      if (bound) throw new Error('GEMMA_STREAM_INCOMPLETE');
      finishBoundStream();
      return {
        model,
        content: assembled.trim(),
        verifiedInputTokens,
        promptTokenSha256,
        finish_reason: finishReason,
        usage,
        generated_at: new Date().toISOString(),
      };
    } catch (err) {
      console.error('[Gemma4] Invocation error:', err);

      return {
        model: this.model ?? 'unknown',
        content: `Error: ${(err as Error).message}`,
        finish_reason: 'error',
        generated_at: new Date().toISOString(),
      };
    }
  }

  /**
   * Invoke with structured ACE context
   */
  async invokeWithACEContext(
    aceContext: {
      candidates: Array<{ packet_key: string; source_ref: string; final_score: number }>;
      total_tokens: number;
      compressed_tokens: number;
    },
    userQuery: string
  ): Promise<GemmaResponse> {
    // Build system prompt with ACE context
    const systemPrompt = `You are a legal AI assistant. 
You have access to the following evidence documents:

${aceContext.candidates
  .slice(0, 10)
  .map((c, i) => `${i + 1}. [${c.source_ref}] (score: ${c.final_score.toFixed(2)})`)
  .join('\n')}

Answer the user's question using the provided evidence. Be specific and cite which documents support your answer.
Context size: ${aceContext.compressed_tokens} tokens (from ${aceContext.total_tokens} original).`;

    return this.invoke(systemPrompt, userQuery);
  }

  /**
   * Health check: verify Gemma4 is responding
   */
  async healthCheck(): Promise<boolean> {
    try {
      const response = await fetch(`${this.gemmaUrl}/v1/models`);
      return response.ok;
    } catch (err) {
      console.error('[Gemma4] Health check failed:', err);
      return false;
    }
  }

}

let invoker: Gemma4Invoker | null = null;
let invokerEndpoint: string | null = null;

export function resolveGemmaServingEndpointV1(gemmaUrl?: string): string {
  return normalizeLlamaServerBaseUrlV1(gemmaUrl ?? process.env.LLAMA_SERVER_URL ?? 'http://127.0.0.1:8090');
}

export function getGemma4Invoker(gemmaUrl?: string): Gemma4Invoker {
  const endpoint = resolveGemmaServingEndpointV1(gemmaUrl);
  if (!invoker || invokerEndpoint !== endpoint) {
    invoker = new Gemma4Invoker(endpoint);
    invokerEndpoint = endpoint;
  }
  return invoker;
}
