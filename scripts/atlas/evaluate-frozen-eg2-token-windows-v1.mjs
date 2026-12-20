import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { evaluateChunkingVariant, evaluateFrozenSymbolLexicalStructuralV1 } from './lib/frozen-symbol-lexical-structural-eval-v1.mjs';

const arg = name => process.argv.find(a => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const sha = b => createHash('sha256').update(b).digest('hex');
const release = arg('release'), windowsPath = arg('windows'), output = arg('output');
if (!release || !windowsPath || !/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('INVALID_ARGUMENTS');
const base = await evaluateFrozenSymbolLexicalStructuralV1(release);
const bytes = await readFile(windowsPath), windows = JSON.parse(bytes);
if (windows.schema !== 'atlas.frozen-eg2-token-windows.v1' || windows.releaseManifestSha256 !== base.releaseManifestSha256)
  throw Error('WINDOW_RELEASE_MISMATCH');
// The base evaluator verifies the candidate and query artifacts against the manifest.
const readRows = async name => (await readFile(path.join(release, name), 'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
const candidates = await readRows('candidates.jsonl'), queries = await readRows('queries.jsonl');
const byId = new Map(candidates.map(c => [c.candidateId, c]));
const baselineChunks = candidates.map(c => ({
  candidateId: c.candidateId, parentCandidateId: c.candidateId, parentOrdinal: c.candidateOrdinal,
  sourceRef: c.sourceRef, sourceRevision: c.sourceRevision, workspaceRevision: c.workspaceRevision,
  byteStart: 0, byteEnd: Buffer.byteLength(c.contentUtf8), text: c.contentUtf8,
  sourceBytes: Buffer.from(c.contentUtf8), contentSha256: c.contentSha256,
}));
const variants = [evaluateChunkingVariant('existing_qualified_chunks', baselineChunks, queries, candidates),
  ...windows.variants.map(v => {
  const seen = new Set();
  const chunks = [];
  for (const c of v.chunks) {
    const p = byId.get(c.parentCandidateId);
    if (!p || seen.has(c.candidateId) || c.parentOrdinal !== p.candidateOrdinal
      || ['sourceRef','sourceRevision','workspaceRevision'].some(k => c[k] !== p[k])) throw Error('WINDOW_IDENTITY_INVALID');
    const slice = Buffer.from(p.contentUtf8).subarray(c.byteStart, c.byteEnd);
    if (c.byteStart < 0 || c.byteEnd <= c.byteStart || c.byteEnd > Buffer.byteLength(p.contentUtf8)
      || sha(slice) !== c.contentSha256 || !slice.equals(Buffer.from(c.text))) throw Error('WINDOW_SPAN_INVALID');
    seen.add(c.candidateId);
    chunks.push({ ...c, sourceBytes: Buffer.from(p.contentUtf8) });
  }
  return evaluateChunkingVariant(v.variant, chunks, queries, candidates,
    { windowTokenBasis: v.windowTokenBasis });
})];
const result = { schema: 'atlas.frozen-eg2-window-bm25-eval.v1', releaseManifestSha256: base.releaseManifestSha256,
  windowsSha256: sha(bytes), tokenizerSha256: windows.tokenizerSha256, variants,
  authority: { productionAdmission: false, writesPerformed: false } };
const out = Buffer.from(JSON.stringify(result, null, 2) + '\n');
await writeFile(output, out, { flag: 'wx' });
console.log(JSON.stringify({ output, sha256: sha(out), variants: variants.length }));
