// @vitest-environment node
// Opt-in, read-only: ATLAS_PG_PARITY_TEST=1. Compares PostgreSQL BYTEA decoding with the JS reader.
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { loadRepoEnv, resolveDatabaseUrl } from '../../../../../../scripts/atlas/connection-config.mjs';
import { decodeOrdinalMasksV1, encodeOrdinalMasksV1 } from './symbol-ace-align-v1.js';

const STATES = ['NOT_CHECKED', 'CURRENT', 'OTHER_REVISION', 'NOT_REGISTERED', 'AMBIGUOUS', 'NOT_APPLICABLE'];
const SQL = `SELECT
  ARRAY(SELECT get_bit($1::bytea, i) FROM generate_series(0, $3::int - 1) i ORDER BY i) AS aligned,
  ARRAY(SELECT (get_byte($2::bytea, i / 2) >> (4 * (i % 2))) & 15 FROM generate_series(0, $3::int - 1) i ORDER BY i) AS states,
  bit_count($1::bytea)::int AS population,
  encode(sha256($1::bytea), 'hex') AS digest`;

describe.skipIf(process.env.ATLAS_PG_PARITY_TEST !== '1')('ordinal masks: PostgreSQL parity', () => {
  it('matches get_bit, get_byte, bit_count and sha256', async () => {
    const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), statement_timeout: 5000 });
    await client.connect();
    try {
      await client.query('BEGIN READ ONLY');
      for (const count of [1, 7, 8, 9, 63, 65, 96, 4096]) {
        const masks = encodeOrdinalMasksV1(`sha256:${'a'.repeat(64)}`, Array.from({ length: count }, (_, i) => ({
          name: `s${i}`, nameStartByte: i, nameEndByte: i + 1,
          alignment: i % 3 ? 'ALIGNED' : 'CST_ONLY', recommendation: 'NO_ACTION', registryState: STATES[i % STATES.length]!,
        })));
        const aligned = Buffer.from(masks.alignedHex, 'hex');
        const { rows } = await client.query(SQL, [aligned, Buffer.from(masks.registryStateNibblesHex, 'hex'), count]);
        const js = decodeOrdinalMasksV1(masks);
        expect(rows[0].aligned).toEqual(js.aligned.map(Number));
        expect(rows[0].states).toEqual(js.registryState.map((name) => STATES.indexOf(name)));
        expect(rows[0].population).toBe(js.aligned.filter(Boolean).length);
        expect(rows[0].digest).toBe((await import('node:crypto')).createHash('sha256').update(aligned).digest('hex'));
      }
      await client.query('ROLLBACK');
    } finally {
      await client.end();
    }
  }, 30_000);
});
