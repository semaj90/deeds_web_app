import { describe, expect, it } from 'vitest';
import { buildRankedListIdentityV1 } from './ranked-list-identity-v1.js';

const packets = [
  { chunk_id: 'a', source_ref: 'a.ts', source_revision: 'r1', workspace_revision: 'w1' },
  { chunk_id: 'b', source_ref: 'b.ts', source_revision: 'r2', workspace_revision: 'w1' },
];
describe('ranked list identity', () => {
  it('binds run, order and revisions', () => {
    const id = buildRankedListIdentityV1('run1', packets);
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(buildRankedListIdentityV1('run1', packets)).toBe(id);
    expect(buildRankedListIdentityV1('run2', packets)).not.toBe(id);
    expect(buildRankedListIdentityV1('run1', [...packets].reverse())).not.toBe(id);
    expect(buildRankedListIdentityV1('run1', [{ ...packets[0], source_revision: 'r3' }, packets[1]])).not.toBe(id);
  });
  it('rejects empty and ambiguous lists', () => {
    expect(buildRankedListIdentityV1('', packets)).toBeNull();
    expect(buildRankedListIdentityV1('run', [])).toBeNull();
    expect(buildRankedListIdentityV1('run', [packets[0], packets[0]])).toBeNull();
    expect(buildRankedListIdentityV1('run', [{ chunk_id: 'a' }])).toBeNull();
  });
});
