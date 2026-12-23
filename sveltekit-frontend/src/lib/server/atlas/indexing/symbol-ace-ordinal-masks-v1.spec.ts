// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assertSameOrdinalMapV1, decodeOrdinalMasksV1, encodeOrdinalMasksV1 } from './symbol-ace-align-v1.js';

const STATES = ['NOT_CHECKED', 'CURRENT', 'OTHER_REVISION', 'NOT_REGISTERED', 'AMBIGUOUS', 'NOT_APPLICABLE'];
const symbols = (count: number) => Array.from({ length: count }, (_, i) => ({
  name: `s${i}`, nameStartByte: i * 4, nameEndByte: i * 4 + 2,
  alignment: i % 3 ? 'ALIGNED' : 'CST_ONLY', recommendation: i % 5 ? 'NO_ACTION' : 'NOMINATE_SYMBOL', registryState: STATES[i % STATES.length]!,
}));
const revision = `sha256:${'a'.repeat(64)}`;

describe('symbol alignment ordinal masks', () => {
  it.each([0, 1, 7, 8, 9, 15, 16, 63, 64, 65, 96, 100, 512, 4096])('round-trips %i symbols', (count) => {
    const input = symbols(count);
    const masks = encodeOrdinalMasksV1(revision, input);
    expect(masks.alignedHex).toHaveLength(Math.ceil(count / 8) * 2);
    expect(masks.registryStateNibblesHex).toHaveLength(Math.ceil(count / 2) * 2);
    const decoded = decodeOrdinalMasksV1(masks);
    expect(decoded.aligned).toEqual(input.map((s) => s.alignment === 'ALIGNED'));
    expect(decoded.needsAction).toEqual(input.map((s) => s.recommendation !== 'NO_ACTION'));
    expect(decoded.registryState).toEqual(input.map((s) => s.registryState));
    expect(encodeOrdinalMasksV1(revision, input).ordinalMapChecksum).toBe(masks.ordinalMapChecksum);
  });

  it('refuses malformed input', () => {
    const masks = encodeOrdinalMasksV1(revision, symbols(3));
    expect(() => decodeOrdinalMasksV1({ ...masks, alignedHex: 'zz' })).toThrow('INVALID_HEX');
    expect(() => decodeOrdinalMasksV1({ ...masks, alignedHex: '0100' })).toThrow('INVALID_HEX');
    expect(() => decodeOrdinalMasksV1({ ...masks, alignedHex: '86' })).toThrow('DIRTY_TAIL'); // bit 7 past count 3
    expect(() => decodeOrdinalMasksV1({ ...masks, registryStateNibblesHex: '10f2' })).toThrow('DIRTY_TAIL');
    expect(() => decodeOrdinalMasksV1({ ...masks, registryStateNibblesHex: '7002' })).toThrow('UNKNOWN_STATE:7');
    expect(() => encodeOrdinalMasksV1(revision, [{ ...symbols(1)[0]!, registryState: 'BOGUS' }])).toThrow('UNKNOWN_STATE');
  });

  it('refuses to combine masks from another revision', () => {
    const left = encodeOrdinalMasksV1(revision, symbols(8));
    expect(() => assertSameOrdinalMapV1(left, encodeOrdinalMasksV1(revision, symbols(8)))).not.toThrow();
    expect(() => assertSameOrdinalMapV1(left, encodeOrdinalMasksV1(`sha256:${'b'.repeat(64)}`, symbols(8)))).toThrow('ORDINAL_MAP_MISMATCH');
  });
});
