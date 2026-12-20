// @vitest-environment node
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/db/client', () => ({ db: {} }));
vi.mock('$lib/server/env.server.js', () => ({ ENV: {} }));
vi.mock('$lib/server/retrieval/search-runtime.js', () => ({}));

import { calledFunctionsV1, assessAnswerV1, checkCitationsV1, evidenceMentionsQueryV1, expandToFunctionV1, extractIdentifierTermsV1, findDenseChunksV1, fuseChunksV1, keepExactRowsV1, COMMON_TERM_CHUNKS, pathPhrasesV1, rankByQueryWordsV1, packEvidenceV1, rankDefinitionsFirstV1, takeCurrentV1, verifySpanV1 } from './ace-ask-grounded-v1.js';

describe('expandToFunctionV1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ace-expand-'));
  const fn = [
    'export function reconnectDelay(attempt: number): number {',
    '  const base = 250;',
    '  const grown = base * 2 ** attempt;',
    '  const capped = Math.min(grown, 30_000);',
    '  return Math.floor(Math.random() * capped);',
    '}',
  ];
  const hit = async (name: string, lines: string[], content: string) => {
    writeFileSync(join(dir, name), lines.join('\r\n'));
    const span = await verifySpanV1(dir, { sourceRef: name, content });
    expect(span).not.toBeNull();
    return span!;
  };

  it('returns the whole function when the hit is a piece of it', async () => {
    const span = await hit('a.ts', ['// header', ...fn, '', 'export const other = 1;'], fn.slice(2, 4).join('\n'));
    expect(await expandToFunctionV1(dir, span)).toEqual({ ...span, startLine: 2, endLine: 7, text: fn.join('\n') });
  });

  it('works inside a Svelte script block', async () => {
    const span = await hit('a.svelte', ['<script lang="ts">', ...fn, '</script>', '<p>hi</p>'], fn.slice(2, 4).join('\n'));
    expect((await expandToFunctionV1(dir, span)).text).toBe(fn.join('\n'));
  });

  it('keeps all of a hit that runs past the end of the function', async () => {
    const lines = [...fn, '', 'export const trailingConstant = 12345;'];
    const span = await hit('b.ts', lines, lines.slice(4).join('\n'));
    expect((await expandToFunctionV1(dir, span)).text).toBe(lines.join('\n'));
  });

  it('finds the function in valid TypeScript that tree-sitter rejects', async () => {
    const lines = ["type R = { readonly rows: readonly import('./x.js').Row[] };", ...fn];
    const span = await hit('f.ts', lines, fn.slice(2, 4).join('\n'));
    expect((await expandToFunctionV1(dir, span)).text).toBe(fn.join('\n'));
  });

  it('leaves the hit alone when the function is too large', async () => {
    const big = ['export function big() {', ...Array.from({ length: 400 }, (_, i) => `  console.log('line number ${i}');`), '}'];
    const span = await hit('c.ts', big, big.slice(100, 110).join('\n'));
    expect(await expandToFunctionV1(dir, span)).toEqual(span);
  });

  it('leaves the hit alone when the file changed after it was verified', async () => {
    const span = await hit('d.ts', fn, fn.slice(2, 4).join('\n'));
    writeFileSync(join(dir, 'd.ts'), [...fn, '// edited'].join('\n'));
    expect(await expandToFunctionV1(dir, span)).toEqual(span);
  });

  it('leaves languages without a parser alone', async () => {
    const span = await hit('e.md', fn, fn.slice(2, 4).join('\n'));
    expect(await expandToFunctionV1(dir, span)).toEqual(span);
  });
});

describe('calledFunctionsV1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ace-callee-'));
  const caller = ['export function search(q) {', '  log(q);', '  return searchStored<string>(q) ?? elsewhere(q);', '}'];
  const callee = ['function searchStored(q) {', "  return 'SELECT * FROM evidence_vectors';", '}'];
  const unrelated = ['function log(q) {', '  console.log(q);', '}'];
  const lines = [...caller, '', ...callee, '', ...unrelated];
  const hit = async (content: string) => {
    writeFileSync(join(dir, 'r.ts'), lines.join('\r\n'));
    return (await verifySpanV1(dir, { sourceRef: 'r.ts', content }))!;
  };

  it('returns a called function of the same file that names question words', async () => {
    const span = await hit(caller.join('\n'));
    expect(await calledFunctionsV1(dir, span, 'where are evidence vectors searched')).toEqual([
      { ...span, startLine: 6, endLine: 8, text: callee.join('\n') },
    ]);
  });

  it('returns nothing when the span already holds the function or the file changed', async () => {
    expect(await calledFunctionsV1(dir, await hit(lines.join('\n')), 'evidence vectors')).toEqual([]);
    const span = await hit(caller.join('\n'));
    writeFileSync(join(dir, 'r.ts'), [...lines, '// edited'].join('\n'));
    expect(await calledFunctionsV1(dir, span, 'evidence vectors')).toEqual([]);
  });
});

describe('rankDefinitionsFirstV1', () => {
  const texts = (terms: string[], input: string[]) => rankDefinitionsFirstV1(terms, input.map((text) => ({ text }))).map((s) => s.text);

  it.each([
    'export function fuseThings(a) {',
    'export async function fuseThings<T>(a: T) {',
    'const fuseThings = (a) => a;',
    'export class fuseThings {',
  ])('puts the definition ahead of tests and call sites: %s', (definition) => {
    expect(texts(['fuseThings'], ["it('calls fuseThings', () => fuseThings(x));", definition, 'return fuseThings(y);'])[0]).toBe(definition);
  });

  it('keeps the incoming order otherwise', () => {
    expect(texts(['fuseThings'], ['b', 'function fuseThingsElse() {}', 'a'])).toEqual(['b', 'function fuseThingsElse() {}', 'a']);
    expect(texts([], ['b', 'a'])).toEqual(['b', 'a']);
  });
});

describe('packEvidenceV1', () => {
  const span = (startLine: number, endLine: number, text: string) => ({ sourceRef: 'a.ts', startLine, endLine, fileSha256: 'sha256:x', text });
  const count = async (block: string) => block.length;

  it('sends one copy of a function that several hits expand to', async () => {
    const whole = span(1, 40, 'whole function');
    const out = await packEvidenceV1([span(5, 10, 'piece one'), span(20, 30, 'piece two')], async () => whole, count, 1000);
    expect(out.map((e) => e.text)).toEqual(['whole function']);
  });

  it('puts a callee right behind its caller, ahead of lower-ranked hits', async () => {
    const callees = async (s: { text: string }) => (s.text === 'caller' ? [span(50, 60, 'callee')] : []);
    const out = await packEvidenceV1([span(1, 5, 'caller'), span(20, 30, 'other'), span(52, 55, 'inside callee')], async (s) => s, count, 1000, callees);
    expect(out.map((e) => [e.id, e.text])).toEqual([['E1', 'caller'], ['E2', 'callee'], ['E3', 'other']]);
  });

  it('falls back to the hit itself when the whole function does not fit', async () => {
    const out = await packEvidenceV1([span(5, 10, 'piece')], async () => span(1, 40, 'x'.repeat(500)), count, 100);
    expect(out.map((e) => [e.id, e.text])).toEqual([['E1', 'piece']]);
  });
});

const root = mkdtempSync(join(tmpdir(), 'ace-span-'));
mkdirSync(join(root, 'src'));
writeFileSync(join(root, 'src', 'a.ts'), 'line one\r\nexport function resolveBinding() {\r\n  return null;\r\n}\r\n');
writeFileSync(join(root, '.env'), 'SECRET_VALUE_THAT_MUST_NOT_BE_READ=1\n');
const body = 'export function resolveBinding() {\n  return null;\n}';

describe('verifySpanV1', () => {
  it('locates a chunk in a CRLF file and reports its lines', async () => {
    expect(await verifySpanV1(root, { sourceRef: 'src/a.ts', content: body }))
      .toMatchObject({ sourceRef: 'src/a.ts', startLine: 2, endLine: 4 });
  });
  it.each([
    ['text that is no longer in the file', 'src/a.ts', body.replace('null', 'undefined')],
    ['a missing file', 'src/gone.ts', body],
    ['a path outside the repository', '../../a.ts', body],
    ['an env file', '.env', 'SECRET_VALUE_THAT_MUST_NOT_BE_READ=1'],
    ['a chunk too short to identify', 'src/a.ts', 'return'],
  ])('refuses %s', async (_label, sourceRef, content) => {
    expect(await verifySpanV1(root, { sourceRef, content })).toBeNull();
  });
  it.each([
    'scripts/api-cleanup/reports/backup-2026-01-01/a.ts',
    'sveltekit-frontend/scripts/phase104-backups/a.ts',
    'scripts\\phase104-backups\\a.ts',
    'sveltekit-frontend/memory/runs/2026-05-07/audit_failures.json',
  ])('refuses a backup copy even when its text is on disk: %s', async (sourceRef) => {
    const path = join(root, ...sourceRef.split(/[\\/]/));
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, body);
    expect(await verifySpanV1(root, { sourceRef, content: body })).toBeNull();
  });
});

describe('takeCurrentV1', () => {
  const current = { sourceRef: 'src/a.ts', content: body };
  const stale = { sourceRef: 'src/a.ts', content: body.replace('null', 'undefined') };
  const gone = { sourceRef: 'src/gone.ts', content: body };
  const also = { sourceRef: 'src/a.ts', content: 'export function resolveBinding() {' };
  it('drops stale chunks before the cut, so they do not use up slots', async () => {
    expect(await takeCurrentV1(root, [stale, gone, current, also], 2)).toEqual([current, also]);
  });
  it('keeps rank order and stops at the limit', async () => {
    expect(await takeCurrentV1(root, [also, stale, current], 1)).toEqual([also]);
  });
});

describe('citations and identifiers', () => {
  it('flags an evidence id that was never supplied', () => {
    expect(checkCitationsV1('Yes [E1], and also [E9].', ['E1', 'E2']))
      .toEqual({ cited: ['E1', 'E9'], unsupported: ['E9'] });
  });
  it('pulls code identifiers out of a question', () => {
    expect(extractIdentifierTermsV1('Why does EG2_BINDING_MISSING occur in resolveBinding here?'))
      .toEqual(['EG2_BINDING_MISSING', 'resolveBinding']);
  });
});

describe('evidenceMentionsQueryV1', () => {
  it('is false when the query names an identifier that no evidence contains', () => {
    expect(evidenceMentionsQueryV1(['EG2_BINDING_MISSING'], ['unrelated text [E1]'])).toBe(false);
  });
  it('is true when one span contains it, and for queries without identifiers', () => {
    expect(evidenceMentionsQueryV1(['resolveBinding'], ['x', body])).toBe(true);
    expect(evidenceMentionsQueryV1([], ['x'])).toBe(true);
  });
});

describe('dense lane', () => {
  const chunk = { sourceRef: 'src/a.ts', content: body };

  it('embeds the question with the code-retrieval prompt and returns the nearest chunks', async () => {
    const embed = vi.fn(async () => new Float32Array(768));
    const search = vi.fn(async () => [chunk]);
    expect(await findDenseChunksV1('how do retries back off?', { embed, search }))
      .toEqual({ lane: 'used', chunks: [chunk] });
    expect(embed).toHaveBeenCalledWith('task: code retrieval | query: how do retries back off?');
  });

  it('reports why it is unavailable and never searches without a query vector', async () => {
    const search = vi.fn(async () => [chunk]);
    const embed = vi.fn(async () => { throw new Error('EMBEDDINGGEMMA2_ONNX_8094_HTTP_503'); });
    expect(await findDenseChunksV1('anything', { embed, search }))
      .toEqual({ lane: 'unavailable:EMBEDDINGGEMMA2_ONNX_8094_HTTP_503', chunks: [] });
    expect(search).not.toHaveBeenCalled();
  });

  it('gives both lanes to the SearchRuntime fusion function under one key per chunk', () => {
    const fuse = vi.fn((candidates: Array<{ packetKey: string }>) => candidates);
    fuseChunksV1([chunk], [chunk], fuse as never);
    const sent = fuse.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(sent.map((c) => c.scoreSource)).toEqual(['postgres_bm25', 'qdrant_768']);
    expect(sent[0].packetKey).toBe(sent[1].packetKey);
    expect(sent[1]).toMatchObject({ embeddingLane: 'dense_768', retrievalExecutor: 'pgvector_eg2' });
  });
});

describe('assessAnswerV1', () => {
  const ids = ['E1', 'E2'];
  it.each([
    ['a valid answer', 'Retries double each time [E1].', 'ANSWERED', 'VALID', 'CITED_UNVERIFIED', true],
    ['unsupported claims (no citations)', 'Retries double each time.', 'ANSWERED', 'NONE', 'UNCITED', false],
    ['an invalid citation', 'Retries double each time [E9].', 'ANSWERED', 'INVALID', 'CITED_UNVERIFIED', false],
    ['one valid and one invalid citation', 'Doubles [E1], capped [E9].', 'ANSWERED', 'INVALID', 'CITED_UNVERIFIED', false],
    ['a partial answer', 'PARTIAL: retries double [E1]; the cap is not shown.', 'PARTIAL', 'VALID', 'CITED_UNVERIFIED', false],
    ['a correctly cited abstention', 'NOT_ANSWERED: these files only cover uploads [E2].', 'ABSTAINED', 'VALID', 'CITED_UNVERIFIED', false],
    ['a bold abstention marker', '  **NOT_ANSWERED** nothing here mentions it.', 'ABSTAINED', 'NONE', 'UNCITED', false],
    ['an empty model reply', '   ', 'FAILED', 'NONE', 'NOT_APPLICABLE', false],
  ])('%s', (_label, raw, status, citationValidity, claimSupport, grounded) => {
    expect(assessAnswerV1(raw, ids, true)).toMatchObject({ status, citationValidity, claimSupport, grounded });
  });

  it('is BLOCKED with empty evidence, whatever the text says', () => {
    expect(assessAnswerV1('Retries double [E1].', [], true)).toMatchObject({ status: 'BLOCKED', evidenceSufficiency: 'NONE', grounded: false });
  });

  it('is not grounded when the evidence never mentions the identifier asked about', () => {
    expect(assessAnswerV1('It is raised here [E1].', ids, false)).toMatchObject({ status: 'ANSWERED', evidenceSufficiency: 'IDENTIFIER_MISSING', grounded: false });
  });

  it('strips the marker from the text shown to the caller', () => {
    expect(assessAnswerV1('PARTIAL: retries double [E1].', ids, true).text).toBe('retries double [E1].');
  });

  it('does not treat prose that merely starts with the word partial as a marker', () => {
    expect(assessAnswerV1('Partial indexes are used here [E1].', ids, true).status).toBe('ANSWERED');
  });

  it('never claims the source revision was admitted', () => {
    expect(assessAnswerV1('Yes [E1].', ids, true).sourceRevisionValidity).toBe('CURRENT_FILE_TEXT_MATCH_NOT_ADMITTED');
  });
});

describe('withDeadlineV1', () => {
  const hang = () => new Promise<never>(() => {});
  const load = () => import('./ace-ask-grounded-v1.js');

  it('returns the result when the work finishes in time', async () => {
    const { withDeadlineV1 } = await load();
    await expect(withDeadlineV1('RETRIEVAL_TIMEOUT', 1000, undefined, async () => 7)).resolves.toBe(7);
  });

  it.each(['RETRIEVAL_TIMEOUT', 'GENERATION_TIMEOUT'] as const)('reports %s when its own deadline passes', async (status) => {
    const { withDeadlineV1 } = await load();
    await expect(withDeadlineV1(status, 20, undefined, hang)).rejects.toMatchObject({ status });
  });

  it('reports CANCELLED when the caller aborts, and aborts the signal given to the work', async () => {
    const { withDeadlineV1 } = await load();
    const caller = new AbortController();
    let seen: AbortSignal | undefined;
    const pending = withDeadlineV1('GENERATION_TIMEOUT', 10_000, caller.signal, (signal) => {
      seen = signal;
      return hang();
    });
    caller.abort();
    await expect(pending).rejects.toMatchObject({ status: 'CANCELLED' });
    expect(seen?.aborted).toBe(true);
  });

  it('does not start work for a caller that already left', async () => {
    const { withDeadlineV1 } = await load();
    let started = false;
    await expect(withDeadlineV1('RETRIEVAL_TIMEOUT', 1000, AbortSignal.abort(), async () => { started = true; }))
      .rejects.toMatchObject({ status: 'CANCELLED' });
    expect(started).toBe(false);
  });

  it('passes an ordinary failure through unchanged', async () => {
    const { withDeadlineV1 } = await load();
    await expect(withDeadlineV1('RETRIEVAL_TIMEOUT', 1000, undefined, async () => { throw new Error('boom'); }))
      .rejects.toThrow('boom');
  });
});

describe('keepExactRowsV1', () => {
  const row = (total: number | string, defines: boolean) => ({ total, defines });

  it('keeps every hit for a rare term', () => {
    const rows = [row(COMMON_TERM_CHUNKS, false), row('3', false)];
    expect(keepExactRowsV1(rows)).toEqual(rows);
  });

  it('keeps only definitions of a common term', () => {
    expect(keepExactRowsV1([row('1147', false), row('1147', true)])).toEqual([row('1147', true)]);
  });
});

describe('path lane helpers', () => {
  const query = 'How does evidence search find items that were uploaded with vectors?';

  it('pairs only adjacent content words', () => {
    expect(pathPhrasesV1(query)).toEqual([['evidence', 'search']]);
    expect(pathPhrasesV1('what is this')).toEqual([]);
  });

  it('puts the chunks naming the most question words first and drops the rest', () => {
    const chunks = [{ content: 'nothing here' }, { content: 'evidence' }, { content: 'uploaded evidence vectors' }];
    expect(rankByQueryWordsV1(query, chunks, 2)).toEqual([chunks[2], chunks[1]]);
  });
});
