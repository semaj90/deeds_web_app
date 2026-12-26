// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { alignSymbols, assertSameOrdinalMapV1, compareDeclarationSpansV1, decodeOrdinalMasksV1, encodeOrdinalMasksV1 } from './symbol-ace-align-v1.js';

const STATES = ['NOT_CHECKED', 'CURRENT', 'OTHER_REVISION', 'NOT_REGISTERED', 'AMBIGUOUS', 'NOT_APPLICABLE'];
const symbols = (count: number) => Array.from({ length: count }, (_, i) => ({
  name: `s${i}`, nameStartByte: i * 4, nameEndByte: i * 4 + 2,
  alignment: i % 3 ? 'ALIGNED' : 'CST_ONLY', recommendation: i % 5 ? 'NO_ACTION' : 'NOMINATE_SYMBOL', registryState: STATES[i % STATES.length]!,
}));
const revision = `sha256:${'a'.repeat(64)}`;

describe('symbol alignment ordinal masks', () => {
  it('maps TypeScript constructor declarations to method symbols with exact spans', async () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-symbol-constructor-'));
    writeFileSync(join(root, 'service.ts'), 'class RepairService { constructor(readonly name: string) {} }\n', 'utf8');
    try {
      const result = await alignSymbols({ file: 'service.ts', registry: false }, {
        root,
        readRegistry: async () => ({ state: 'UNAVAILABLE', rows: [], reason: 'NOT_REQUESTED' }),
      });
      const method = result.symbols.find((symbol) => symbol.name === 'constructor');
      expect(method).toBeDefined();
      expect(method?.cstKind).toBe('method_definition');
      expect(method?.astKind).toBe('Constructor');
      expect(method?.registryKind).toBe('method');
      expect(method?.alignment).toBe('ALIGNED');
      expect(method?.fullSpanEqual).toBe(true);
      expect(method?.spanComparison?.status).toBe('EXACT_SPAN_MATCH');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('aligns interface method signatures while preserving the provider boundary variant', async () => {
    const root = mkdtempSync(join(tmpdir(), 'atlas-symbol-span-'));
    const source = 'interface GpuAddon { autoencoderEncode(x: number): void; }\n';
    writeFileSync(join(root, 'api.d.ts'), source, 'utf8');
    try {
      const result = await alignSymbols({ file: 'api.d.ts', registry: false }, {
        root,
        readRegistry: async () => ({ state: 'UNAVAILABLE', rows: [], reason: 'NOT_REQUESTED' }),
      });
      const method = result.symbols.find((symbol) => symbol.name === 'autoencoderEncode');
      expect(method).toBeDefined();
      expect(method?.cstKind).toBe('method_signature');
      expect(method?.registryKind).toBe('method');
      expect(method?.alignment).toBe('ALIGNED');
      expect(method?.fullSpanEqual).toBe(false);
      expect(method?.spanComparison?.status).toBe('TERMINAL_SEMICOLON_BOUNDARY_VARIANT');
      expect(method?.spanComparison?.canonicalSpanSelected).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps parser declaration boundaries distinct when only one owns the terminal semicolon', () => {
    const bytes = new TextEncoder().encode('interface GpuAddon { autoencoderEncode(x: number): void; }');
    const startByte = Buffer.from(bytes).indexOf(Buffer.from('autoencoderEncode'));
    const semicolonByte = Buffer.from(bytes).indexOf(0x3b, startByte);
    const left = { provider: 'tree-sitter', startByte, endByte: semicolonByte };
    const right = { provider: 'typescript-lsp', startByte, endByte: semicolonByte + 1 };
    const result = compareDeclarationSpansV1(bytes, left, right);
    expect(result.status).toBe('TERMINAL_SEMICOLON_BOUNDARY_VARIANT');
    expect(result.left.spanSha256).not.toBe(result.right.spanSha256);
    expect(result.canonicalSpanSelected).toBe(false);
  });

  it('does not classify arbitrary one-byte extensions as a semicolon boundary variant', () => {
    const bytes = new TextEncoder().encode('declare function f(): void x');
    const result = compareDeclarationSpansV1(bytes,
      { provider: 'tree-sitter', startByte: 0, endByte: 26 },
      { provider: 'typescript-lsp', startByte: 0, endByte: 27 });
    expect(result.status).toBe('SPAN_BOUNDARY_DIFFERENCE');
  });

  it('identifies a leading export modifier as a separate provider boundary variant', () => {
    const bytes = new TextEncoder().encode('export interface Evidence { id: string }');
    const start = Buffer.from(bytes).indexOf(Buffer.from('interface'));
    const end = bytes.length;
    const result = compareDeclarationSpansV1(bytes,
      { provider: 'candidate-proposal', startByte: start, endByte: end },
      { provider: 'typescript-compiler', startByte: 0, endByte: end });
    expect(result.status).toBe('LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT');
    expect(result.canonicalSpanSelected).toBe(false);
  });

  it('rejects spans that exceed the frozen source or split UTF-8 bytes', () => {
    const bytes = new TextEncoder().encode('é;');
    expect(() => compareDeclarationSpansV1(bytes,
      { provider: 'a', startByte: 0, endByte: 4 }, { provider: 'b', startByte: 0, endByte: 3 }))
      .toThrow('DECLARATION_SPAN_OUT_OF_BOUNDS');
    expect(() => compareDeclarationSpansV1(bytes,
      { provider: 'a', startByte: 1, endByte: 3 }, { provider: 'b', startByte: 0, endByte: 3 }))
      .toThrow('DECLARATION_SPAN_NOT_UTF8_ALIGNED');
  });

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
