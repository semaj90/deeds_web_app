import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { bindSemanticAceTokenizerV1 } from './semantic-ace-tokenizer-binding-v1.js';

const props = { model_path: 'model.gguf', build_info: 'build:1', model_alias: 'model' };
const identity = 'runtime-props:' + createHash('sha256').update(JSON.stringify(
  [props.model_path, props.build_info, props.model_alias])).digest('hex');

describe('semantic ACE serving tokenizer binding', () => {
  it('counts the actual chat template and refuses a replaced runtime', async () => {
    let current = props;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const route = String(url);
      if (route.endsWith('/props')) return Response.json(current);
      if (route.endsWith('/v1/models')) return Response.json({ data: [{ id: 'model' }] });
      if (route.endsWith('/apply-template')) {
        expect(JSON.parse(String(init?.body)).messages[0].content).toBe('policy');
        return Response.json({ prompt: 'rendered chat' });
      }
      if (route.endsWith('/tokenize')) return Response.json({ tokens: [1, 2, 3] });
      throw new Error('unexpected route');
    });
    const binding = await bindSemanticAceTokenizerV1({ endpoint: 'http://127.0.0.1:8090',
      expectedModelId: 'model', expectedRuntimeIdentity: identity, fetchImpl: fetchImpl as typeof fetch });
    expect(await binding.countChatTokens([{ role: 'system', content: 'policy' }])).toMatchObject({ tokens: 3, modelId: 'model' });
    expect(await binding.countTokens('text')).toBe(3);
    current = { ...props, build_info: 'build:2' };
    await expect(binding.countChatTokens([{ role: 'system', content: 'policy' }])).rejects.toThrow('IDENTITY_MISMATCH');
  });
});
