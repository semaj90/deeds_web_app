import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile, realpath } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveOkfDevPublishedCorpusV1 } from './lib/okf-dev-publication-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function* rows(path) {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) if (line.trim()) yield JSON.parse(line);
}

// Join existing extracted symbols to captured page bytes. All links remain proposals.
export async function buildSourceBoundDocSymbolProposalsV1({ root, corpus, symbols, sourceId, domainId, taxonomy }) {
  if (!sourceId || !domainId || !taxonomy) throw new Error('SOURCE_DOMAIN_TAXONOMY_REQUIRED');
  const taxonomyBytes = await readFile(resolve(root, taxonomy));
  const ids = new Set([...taxonomyBytes.toString('utf8').matchAll(/^\s*- group_id: ([a-z0-9.-]+)\s*$/gm)].map(m => m[1]));
  if (!ids.has(domainId)) throw new Error('UNKNOWN_TAXONOMY_DOMAIN');
  const pages = new Map(), quarantined = [];
  const rootPath = await realpath(root);
  for await (const page of rows(corpus)) {
    if (page.source_id !== sourceId) continue;
    const full = await realpath(resolve(rootPath, page.markdown_path));
    const rel = relative(rootPath, full);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('DOC_PATH_OUTSIDE_WORKSPACE');
    const bytes = await readFile(full);
    const digest = sha(bytes);
    if (digest !== page.content_hash) {
      quarantined.push({ sourceRef: page.source_ref, reason: 'DOC_CONTENT_HASH_MISMATCH' });
      continue;
    }
    if (pages.has(full)) throw new Error('DUPLICATE_DOC_PATH');
    const text = bytes.toString('utf8');
    if (!Buffer.from(text, 'utf8').equals(bytes)) throw new Error('DOC_UTF8_INVALID');
    const lines = text.split('\n');
    const offsets = [0];
    for (let i = 0; i < lines.length - 1; i++)
      offsets.push(offsets[i] + Buffer.byteLength(lines[i] + '\n', 'utf8'));
    pages.set(full, { page, digest, lines, offsets });
  }
  const proposals = [];
  let rejected = 0;
  for await (const symbol of rows(symbols)) {
    const full = resolve(rootPath, symbol.markdown_path);
    const entry = pages.get(full);
    if (!entry) continue;
    const line = entry.lines[symbol.markdown_line - 1];
    if (symbol.source_revision !== entry.digest || !Number.isSafeInteger(symbol.markdown_line) ||
        symbol.markdown_line < 1 || typeof symbol.symbol_name !== 'string' ||
        !symbol.symbol_name || !line?.includes(symbol.symbol_name)) { rejected++; continue; }
    const column = line.indexOf(symbol.symbol_name);
    const byteStart = entry.offsets[symbol.markdown_line - 1] + Buffer.byteLength(line.slice(0, column), 'utf8');
    const byteEnd = byteStart + Buffer.byteLength(symbol.symbol_name, 'utf8');
    proposals.push({ schema: 'atlas.source-bound-doc-symbol-proposal.v1', status: 'PROPOSAL_ONLY',
      canonicalAuthority: false, sourceRef: entry.page.source_ref, url: entry.page.url,
      sourceRevision: entry.digest, markdownPath: relative(rootPath, full).replaceAll('\\', '/'),
      symbol: symbol.symbol_name, kind: symbol.symbol_kind, language: symbol.language,
      markdownLine: symbol.markdown_line, byteStart, byteEnd, domainId, taxonomyChecksum: sha(taxonomyBytes),
      evidenceMethod: symbol.evidence_methods, evidenceLevel: 'DOCUMENTATION_OBSERVATION' });
  }
  return { schema: 'atlas.source-bound-doc-symbol-index.v1', sourceId, pages: pages.size,
    rejected, quarantined, proposals, canonicalAuthority: false, trainingEligible: false };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [sourceId, domainId, output, corpusRoot = 'docs/.okf/dev'] = process.argv.slice(2);
  const published = resolveOkfDevPublishedCorpusV1(resolve(corpusRoot));
  buildSourceBoundDocSymbolProposalsV1({ root: process.cwd(), corpus: published?.corpusPath ?? resolve(corpusRoot, 'corpus.jsonl'),
    symbols: resolve(corpusRoot, 'symbol-index.jsonl'), sourceId, domainId,
    taxonomy: '.okf/domains/atlas-domain-taxonomy.yaml' }).then(async result => {
      if (!output) throw new Error('OUTPUT_REQUIRED');
      await writeFile(output, JSON.stringify(result) + '\n', { flag: 'wx' });
      console.log(JSON.stringify({ pages: result.pages, symbols: result.proposals.length, rejected: result.rejected }));
    }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
