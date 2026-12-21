import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { evaluateChunkingVariant, evaluateFrozenSymbolLexicalStructuralV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';
import { validateFrozenEg2WindowVariantV1 } from './lib/frozen-eg2-window-validation-v1.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const arg = name => process.argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const sha = b => createHash('sha256').update(b).digest('hex');
const release = arg('release'), windowsPath = arg('windows'), output = arg('output');
const tokenizer = arg('tokenizer'), python = arg('python'), tokenizerSha = arg('tokenizer-sha256');
if (!release || !windowsPath || !tokenizer || !python || !/^[a-f0-9]{64}$/.test(tokenizerSha ?? '') ||
    !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const base = await evaluateFrozenSymbolLexicalStructuralV1(release);
const bytes = await readFile(windowsPath), windows = JSON.parse(bytes);
const expectedWindows = arg('windows-sha256');
if (expectedWindows && sha(bytes) !== expectedWindows) throw Error('WINDOW_DIGEST_MISMATCH');
if (windows.schema !== 'atlas.frozen-eg2-token-windows.v1' || windows.releaseManifestSha256 !== base.releaseManifestSha256 ||
    windows.tokenizerSha256 !== tokenizerSha)
  throw Error('WINDOW_RELEASE_MISMATCH');
// The Python owner independently loads the pinned tokenizer and remeasures
// every formatted input. Bind its result to the exact bytes read above.
const verifier = fileURLToPath(new URL('./measure-frozen-chunk-eg2-tokens-v1.py', import.meta.url));
const { stdout } = await promisify(execFile)(python, [verifier, '--release', release,
  '--tokenizer', tokenizer, '--verify-windows', windowsPath], { timeout: 120000, maxBuffer: 1024 * 1024 });
const tokenProof = JSON.parse(stdout);
if (tokenProof.windowsSha256 !== sha(bytes) || tokenProof.variantsVerified !== windows.variants.length)
  throw Error('WINDOW_TOKEN_PROOF_MISMATCH');
// The base evaluator verifies the candidate and query artifacts against the manifest.
const readRows = async name => (await readFile(path.join(release, name), 'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
const candidates = await readRows('candidates.jsonl'), queries = await readRows('queries.jsonl');
const baselineChunks = candidates.map(c => ({
  candidateId: c.candidateId, parentCandidateId: c.candidateId, parentOrdinal: c.candidateOrdinal,
  sourceRef: c.sourceRef, sourceRevision: c.sourceRevision, workspaceRevision: c.workspaceRevision,
  byteStart: 0, byteEnd: Buffer.byteLength(c.contentUtf8), text: c.contentUtf8,
  sourceBytes: Buffer.from(c.contentUtf8), contentSha256: c.contentSha256,
}));
const variants = [evaluateChunkingVariant('frozen_source_candidate_baseline', baselineChunks, queries, candidates, {
  baselineAuthority: 'FROZEN_FIXTURE_SOURCE_SPANS_NOT_CANONICAL_CHUNKS',
}),
  ...windows.variants.map(v => {
  const chunks = validateFrozenEg2WindowVariantV1(v, candidates);
  return evaluateChunkingVariant(v.variant, chunks, queries, candidates,
    { windowTokenBasis: v.windowTokenBasis });
})];
const result = { schema: 'atlas.frozen-eg2-window-bm25-eval.v1', releaseManifestSha256: base.releaseManifestSha256,
  windowsSha256: sha(bytes), tokenizerSha256: windows.tokenizerSha256, tokenProof, variants,
  authority: { productionAdmission: false, writesPerformed: false } };
const out = Buffer.from(JSON.stringify(result, null, 2) + '\n');
await writeFile(output, out, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(out), variants: variants.length }));
