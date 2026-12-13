import { describe, expect, it } from 'vitest';
import { extractAstFeatures, extractStaticBehaviorObservationsV1 } from './ast-grep-extractor.js';

describe('ast-grep evidence provenance', () => {
  it.each(['example.js', 'example.ts'])('reads declaration fields in %s', async (path) => {
    const source = '// 🔎\nclass Store { static async query() {} }\nasync function load() {}';
    const features = await extractAstFeatures(source, path);
    expect(features.map(f => f.name)).toEqual(expect.arrayContaining(['Store', 'Store.query', 'load']));
    expect(features.find(f => f.name === 'Store')?.byteStart).toBe(Buffer.byteLength('// 🔎\n'));
  });

  it('does not parse unsupported language hints as TypeScript', async () => {
    await expect(extractAstFeatures('def helper(value):\n    return value\n', 'python')).resolves.toEqual([]);
    await expect(extractAstFeatures('function helper() {}', 'unknown-language')).resolves.toEqual([]);
  });

  it('recognizes explicit JavaScript and TypeScript language identifiers and paths', async () => {
    const source = 'export function helper() { return 1; }';
    await expect(extractAstFeatures(source, 'python')).resolves.toEqual([]);
    await expect(extractAstFeatures(source, 'javascript')).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'helper', type: 'ast_function' })]),
    );
    await expect(extractAstFeatures(source, 'src/helper.ts')).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'helper', type: 'ast_function' })]),
    );
  });

  it('recognizes LSP React language identifiers without broad fallback', async () => {
    const tsx = 'export function Helper() { return <div />; }';
    const jsx = 'export function Helper() { return <div />; }';

    await expect(extractAstFeatures(tsx, 'typescriptreact')).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Helper', type: 'ast_function' })]),
    );
    await expect(extractAstFeatures(jsx, 'javascriptreact')).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Helper', type: 'ast_function' })]),
    );
  });

  it('keeps byte spans and emits a revision-qualified evidence key', async () => {
    const features = await extractAstFeatures(
      'const café = () => 1;\r\n',
      'typescript',
      {
        sourceRef: 'file:example.ts',
        sourceRevision: 'git:abc',
        providerRevision: 'ast-grep:napi-v1',
      },
    );
    const arrow = features.find((feature) => feature.type === 'ast_arrow');
    expect(arrow?.byteStart).toBeTypeOf('number');
    expect(arrow?.byteEnd).toBeTypeOf('number');
    expect(arrow?.provenance?.sourceRevision).toBe('git:abc');
    expect(arrow?.evidenceKey).toMatch(/^ast:[a-f0-9]{64}$/);
  });

  it('extracts static behavior observations with byte spans and never marks them as executed', async () => {
    const source = [
      'import { readFileSync } from "node:fs";',
      'const ep = "NvTensorRTRTXExecutionProvider";',
      'export async function syncData() {',
      '  const raw = readFileSync("a.txt");',
      '  await fetch("http://127.0.0.1:8100/health");',
      '  return pool.query("SELECT 1", [raw]);',
      '}',
    ].join('\n');

    const obs = await extractStaticBehaviorObservationsV1(source, 'src/sync.ts', {
      sourceRef: 'src/sync.ts',
      sourceRevision: 'sha256:' + 'a'.repeat(64),
      providerRevision: 'ast-grep:napi-v1',
    });

    const kinds = new Set(obs.map((o) => o.behaviorKind));
    expect(kinds).toEqual(new Set(['fs_io', 'network_io', 'db_read_write', 'gpu_declaration', 'async_event']));
    for (const item of obs) {
      expect(item.observationKind).toBe('STATIC_OBSERVATION');
      expect(item.executed).toBe(false);
      expect(item.rawTextSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
      expect(item.byteEnd).toBeGreaterThan(item.byteStart);
      expect(item.sourceRevision).toBe('sha256:' + 'a'.repeat(64));
    }
  });
});
