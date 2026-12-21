// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
vi.mock('$lib/server/ollama.js', () => ({ embedOrChatFetch: vi.fn() }));

describe('shouldPreferEg2Onnx8094V1', () => {
  it('is off by default so EG1 callers never silently receive EG2 vectors', async () => {
    const { shouldPreferEg2Onnx8094V1 } = await import('./embedding-client.js');
    expect(shouldPreferEg2Onnx8094V1({})).toBe(false);
    expect(shouldPreferEg2Onnx8094V1({ OLLAMA_BASE_URL: 'http://127.0.0.1:11434' })).toBe(false);
  });

  it('turns on only for an explicit flag or URL', async () => {
    const { shouldPreferEg2Onnx8094V1 } = await import('./embedding-client.js');
    expect(shouldPreferEg2Onnx8094V1({ PREFER_EG2_ONNX_8094: 'true' })).toBe(true);
    expect(shouldPreferEg2Onnx8094V1({ GEMMA2_ONNX_URL: 'http://127.0.0.1:8094' })).toBe(true);
  });

  it('an explicit false wins over a URL', async () => {
    const { shouldPreferEg2Onnx8094V1 } = await import('./embedding-client.js');
    expect(
      shouldPreferEg2Onnx8094V1({ PREFER_EG2_ONNX_8094: 'false', GEMMA2_ONNX_URL: 'http://127.0.0.1:8094' }),
    ).toBe(false);
  });
});
