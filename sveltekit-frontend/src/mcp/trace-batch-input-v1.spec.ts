import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseTraceBatchInputV1 } from './trace-batch-input-v1.js';

describe('TRACE batch input validation', () => {
  const schema = z.object({ schema: z.string().default('public'), include: z.boolean().default(true) }).strict();

  it('applies the registered defaults before calling a handler', () => {
    expect(parseTraceBatchInputV1(schema, undefined)).toEqual({ schema: 'public', include: true });
    expect(parseTraceBatchInputV1(schema, { include: false })).toEqual({ schema: 'public', include: false });
  });

  it('refuses invalid, extra and unregistered input', () => {
    expect(parseTraceBatchInputV1(schema, { include: 'false' })).toBeUndefined();
    expect(parseTraceBatchInputV1(schema, { extra: 1 })).toBeUndefined();
    expect(parseTraceBatchInputV1(undefined, {})).toBeUndefined();
    expect(parseTraceBatchInputV1(z.array(z.string()), [])).toBeUndefined();
  });
});
