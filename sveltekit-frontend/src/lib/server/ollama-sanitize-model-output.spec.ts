// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sanitizeModelOutput } from './ollama';

describe('sanitizeModelOutput', () => {
  it.each([
    '<think>secret plan</think>Answer.',
    '<thinking>secret plan</thinking>Answer.',
    '<|think|>secret plan<|/think|>Answer.',
    '<|channel>thought\nsecret plan<channel|>Answer.',
    '<|channel>analysis\nsecret plan</channel>Answer.',
  ])('removes the whole reasoning block: %s', (input) => {
    expect(sanitizeModelOutput(input)).toBe('Answer.');
  });

  it('strips a lone marker without dropping the text after it', () => {
    expect(sanitizeModelOutput('<|channel>thought\nAnswer.')).toBe('Answer.');
    expect(sanitizeModelOutput('Answer.</thinking>')).toBe('Answer.');
  });

  it('keeps an explicit <reasoning> block', () => {
    expect(sanitizeModelOutput('<reasoning>shown to user</reasoning>\nAnswer.')).toContain('shown to user');
  });
});
