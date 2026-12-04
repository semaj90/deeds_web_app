#!/usr/bin/env node
/** Bounded lexical search over a source-byte-verified pre-admission chunk plan. */
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SUPPORTED_EXTENSIONS } from './plan-okf-chunks-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((x) => x.startsWith('--')).map((x) => { const [k, ...v] = x.slice(2).split('='); return [k, v.join('=') || true]; }));
const hash = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const tokenise = (text) => text.toLowerCase().match(/[a-z0-9_:-]{2,}/g) || [];
const STOPWORDS = new Set(['about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'ought', 'our', 'ourselves', 'out', 'over', 'own', 'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours']);
const BM25_K1 = 1.2;
const BM25_B = 0.75;

export async function searchOkfChunkPlanBatchV1(plan, queries, { root = ROOT, topK = 10 } = {}) {
  if (plan?.schema !== 'atlas.okf-chunk-plan.v1' || plan.canonicalAuthority !== false) throw new Error('CHUNK_PLAN_NOT_PRE_ADMISSION');
  if (plan.workspaceAuthority !== false || plan.admittedWorkspaceRevision !== null || plan.revisionKind !== 'SOURCE_MANIFEST_ONLY_NOT_ADMITTED_WORKSPACE') throw new Error('CHUNK_PLAN_AUTHORITY_CLAIM_INVALID');
  if (plan.writesPerformed !== false || plan.datastoreWritesPerformed !== false) throw new Error('CHUNK_PLAN_WRITE_BOUNDARY_INVALID');
  if (!Array.isArray(plan.sources) || !Array.isArray(plan.chunks) || plan.sourceCount !== plan.sources.length || plan.chunkCount !== plan.chunks.length) throw new Error('CHUNK_PLAN_COUNTS_INVALID');
  if (!Number.isSafeInteger(topK) || topK < 1 || topK > 100) throw new Error('CHUNK_SEARCH_TOP_K_INVALID');
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > 128) throw new Error('CHUNK_SEARCH_BATCH_SIZE_INVALID');
  const queryTerms = queries.map((query) => [...new Set(tokenise(query).filter((term) => term.length >= 3 && !STOPWORDS.has(term)))]);
  if (queryTerms.some((terms) => !terms.length)) throw new Error('CHUNK_SEARCH_QUERY_EMPTY');
  const queriesByTerm = new Map();
  for (let queryIndex = 0; queryIndex < queryTerms.length; queryIndex += 1) {
    for (const term of queryTerms[queryIndex]) {
      if (!queriesByTerm.has(term)) queriesByTerm.set(term, []);
      queriesByTerm.get(term).push(queryIndex);
    }
  }
  const sourceRoot = path.resolve(root, plan.scanRoot);
  const realSourceRoot = await realpath(sourceRoot);
  const sourceBytes = new Map();
  const sourceRows = new Map();
  if (new Set(plan.sources.map((source) => source?.sourceRef)).size !== plan.sources.length) throw new Error('CHUNK_PLAN_DUPLICATE_SOURCE_REF');
  for (const source of plan.sources ?? []) {
    const absolute = path.resolve(sourceRoot, String(source.relativePath ?? ''));
    const relative = path.relative(sourceRoot, absolute);
    if (!relative || relative === '.' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('CHUNK_SOURCE_PATH_OUTSIDE_SCAN_ROOT');
    const normalizedRelative = relative.replaceAll('\\', '/');
    if (source.sourceRef !== `workspace:${normalizedRelative}`) throw new Error('CHUNK_SOURCE_REF_PATH_MISMATCH');
    if (!SUPPORTED_EXTENSIONS.has(path.extname(absolute).toLowerCase())) throw new Error('CHUNK_SOURCE_EXTENSION_NOT_IN_PLANNER_CONTRACT');
    const actualPath = await realpath(absolute);
    const actualRelative = path.relative(realSourceRoot, actualPath);
    if (!actualRelative || actualRelative === '.' || actualRelative.startsWith(`..${path.sep}`) || path.isAbsolute(actualRelative)) throw new Error('CHUNK_SOURCE_REALPATH_OUTSIDE_SCAN_ROOT');
    const bytes = await readFile(actualPath);
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (bytes.length !== source.byteLength || hash(bytes) !== source.sourceRevision) throw new Error('CHUNK_SOURCE_REVISION_STALE');
    sourceBytes.set(source.sourceRef, bytes);
    sourceRows.set(source.sourceRef, source);
  }
  const manifestMaterial = plan.sources
    .map((source) => `${source.sourceRef}\0${source.sourceRevision}\0${source.byteLength}`)
    .join('\n');
  if (hash(manifestMaterial) !== plan.workspaceRevision || hash(manifestMaterial) !== plan.sourceManifestRevision) throw new Error('CHUNK_PLAN_SOURCE_MANIFEST_DIGEST_MISMATCH');
  const verifiedChunks = [];
  for (const row of plan.chunks ?? []) {
    const bytes = sourceBytes.get(row.sourceRef);
    const source = sourceRows.get(row.sourceRef);
    if (!bytes || row.schema !== 'atlas.okf-chunk-plan-row.v1' || row.canonicalAuthority !== false || row.sourceRevision !== source?.sourceRevision) throw new Error('CHUNK_SOURCE_BINDING_MISMATCH');
    if (!Number.isSafeInteger(row.startByte) || !Number.isSafeInteger(row.endByte) || row.startByte < 0 || row.endByte <= row.startByte || row.endByte > bytes.length) throw new Error('CHUNK_SPAN_INVALID');
    const chunkBytes = bytes.subarray(row.startByte, row.endByte);
    if (chunkBytes.length !== row.byteLength || hash(chunkBytes) !== row.chunkChecksum) throw new Error('CHUNK_BYTE_READBACK_MISMATCH');
    const expectedChunkId = hash(`${row.sourceRef}\0${row.sourceRevision}\0${row.startByte}\0${row.endByte}`);
    if (row.chunkId !== expectedChunkId) throw new Error('CHUNK_ID_BINDING_MISMATCH');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(chunkBytes);
    verifiedChunks.push({ row, text });
  }
  const hitsByQuery = Array.from({ length: queries.length }, () => []);
  const documentFrequencies = new Map();
  let totalDocumentLength = 0;
  for (const { row, text } of verifiedChunks) {
    const counts = new Map();
    const documentTokens = tokenise(text);
    totalDocumentLength += documentTokens.length;
    for (const token of documentTokens) counts.set(token, (counts.get(token) || 0) + 1);
    for (const term of counts.keys()) {
      if (queriesByTerm.has(term)) documentFrequencies.set(term, (documentFrequencies.get(term) || 0) + 1);
    }
    const matchedByQuery = new Map();
    for (const [term, count] of counts) {
      for (const queryIndex of queriesByTerm.get(term) ?? []) {
        if (!matchedByQuery.has(queryIndex)) matchedByQuery.set(queryIndex, { termFrequencies: new Map(), matchedTerms: [] });
        const hit = matchedByQuery.get(queryIndex);
        hit.termFrequencies.set(term, count);
        hit.matchedTerms.push(term);
      }
    }
    for (const [queryIndex, hit] of matchedByQuery) {
      hitsByQuery[queryIndex].push({
        chunkId: row.chunkId,
        sourceRef: row.sourceRef,
        sourceRevision: row.sourceRevision,
        chunkChecksum: row.chunkChecksum,
        byteSpan: { startByte: row.startByte, endByte: row.endByte },
        matchedTerms: hit.matchedTerms,
        termFrequencies: Object.fromEntries(hit.termFrequencies),
        documentLength: documentTokens.length,
        canonicalAuthority: false,
      });
    }
  }
  const averageDocumentLength = verifiedChunks.length ? totalDocumentLength / verifiedChunks.length : 0;
  const idf = (term) => {
    const df = documentFrequencies.get(term) || 0;
    return Math.log(1 + (verifiedChunks.length - df + 0.5) / (df + 0.5));
  };
  return hitsByQuery.map((candidates, index) => {
    for (const candidate of candidates) {
      let score = 0;
      for (const [term, termFrequency] of Object.entries(candidate.termFrequencies)) {
        const normalization = averageDocumentLength > 0
          ? BM25_K1 * (1 - BM25_B + BM25_B * candidate.documentLength / averageDocumentLength)
          : BM25_K1;
        score += idf(term) * (termFrequency * (BM25_K1 + 1)) / (termFrequency + normalization);
      }
      candidate.lexicalScore = score;
      delete candidate.termFrequencies;
      delete candidate.documentLength;
    }
    candidates.sort((a, b) => b.lexicalScore - a.lexicalScore || a.sourceRef.localeCompare(b.sourceRef) || a.byteSpan.startByte - b.byteSpan.startByte || a.chunkId.localeCompare(b.chunkId));
    return {
      schema: 'atlas.okf-lexical-search.v1', query: queries[index], queryTerms: queryTerms[index],
      workspaceRevision: plan.workspaceRevision,
      sourceManifestRevision: plan.sourceManifestRevision,
      admittedWorkspaceRevision: null,
      workspaceAuthority: false,
      candidateCount: Math.min(topK, candidates.length),
      candidates: candidates.slice(0, topK),
      searchOwner: 'scripts/atlas/search-okf-chunk-plan-v1.mjs',
      canonicalAuthority: false, writesPerformed: false, datastoreWritesPerformed: false, externalNetworkCallsPerformed: false,
      scoreAlgorithm: 'LOCAL_BM25_K1_1_2_B_0_75',
      note: 'Local bounded BM25 diagnostic only; PostgreSQL 18 FTS/GIN and SearchRuntime remain production search/fusion owners.',
    };
  });
}

export async function searchOkfChunkPlanV1(plan, query, options = {}) {
  const [result] = await searchOkfChunkPlanBatchV1(plan, [query], options);
  return result;
}

async function main() {
  const planPath = path.resolve(ROOT, String(args.get('plan') || '.tmp/atlas/okf-root-chunk-plan-v1.json'));
  const query = String(args.get('query') || 'documentation retrieval error fixing');
  const topK = Math.min(100, Math.max(1, Number(args.get('top-k') || 10)));
  const output = path.resolve(ROOT, String(args.get('output') || '.tmp/atlas/okf-root-lexical-search-v1.json'));
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  const report = await searchOkfChunkPlanV1(plan, query, { root: ROOT, topK });
  report.generatedAt = new Date().toISOString();
  report.inputPlan = path.relative(ROOT, planPath).replaceAll('\\', '/');
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ report: path.relative(ROOT, output).replaceAll('\\', '/'), candidateCount: report.candidateCount, sourceManifestRevision: report.sourceManifestRevision, workspaceAuthority: false, writesPerformed: false }, null, 2));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
