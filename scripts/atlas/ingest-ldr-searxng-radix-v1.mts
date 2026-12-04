#!/usr/bin/env tsx
/**
 * LDR + SearXNG (:8889) + BeautifulSoup/Pydantic (:8095 /evidence/web) +
 * TypeScript Node-API radixSort (`radixSortSomCandidateIndicesV1`) Ingest & Rank Pipeline (v1).
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 *  - Reuses existing owners:
 *      - SearXNG `:8889` (never `:8888`, reserved for SeaweedFS Filer)
 *      - LDR MCP (`./ldr-report-v1.mjs` `connectLdrMcpV1`)
 *      - `:8095` `miniforge-nlp-sidecar` `/evidence/web` (BeautifulSoup + Pydantic `WebEvidenceRequestV1`)
 *      - `atlas_native_core.node` `radixSortSomCandidateIndicesV1` via `nes-fsm-native-runtime-v1.ts`
 *      - `n-api-primitives.ts` `fastJsonValidate`
 */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAtlasNativeCoreAddon } from '../../sveltekit-frontend/src/lib/server/atlas/fsm/nes-fsm-native-runtime-v1.ts';
import { fastJsonValidate } from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';
import { connectLdrMcpV1 } from './ldr-report-v1.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/ldr-searxng-radix-ingest-v1.json');

const SEARXNG_URL = (process.env.SEARXNG_URL ?? 'http://127.0.0.1:8889').replace(/\/$/, '');
const NLP_SIDECAR_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');

function parseArg(flag: string, fallback: string): string {
  const prefix = `${flag}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const QUERY = parseArg('--query', 'ParadeDB pg_search BM25 pgvector halfvec HNSW RRF');
const LIMIT = Math.max(1, Math.min(20, Number(parseArg('--limit', '6')) || 6));
const WITH_LDR_PROBE = process.argv.includes('--ldr-probe');

interface SearxngHit {
  url: string;
  title: string;
  content: string;
  engine: string;
  score: number;
}

interface IngestedCandidate {
  candidateOrdinal: number;
  url: string;
  title: string;
  engine: string;
  searxngScore: number;
  captureStatus: 'BS4_PYDANTIC_8095' | 'SEARXNG_SNIPPET_FALLBACK';
  bs4Error: string | null;
  chunkCount: number;
  normalizedSha256: string;
  relevanceScore: number;
  kmeansClusterId: number;
  somBmuId: number;
  excerpt: string;
}

function scoreCandidate(query: string, title: string, text: string, searxngScore: number, bs4Verified: boolean): number {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  const haystack = `${title}\n${text}`.toLowerCase();
  let matched = 0;
  for (const term of terms) {
    if (haystack.includes(term)) matched++;
  }
  const termCoverage = terms.length > 0 ? matched / terms.length : 0;
  const searxNorm = Math.max(0, Math.min(1, searxngScore / 5));
  const bs4Bonus = bs4Verified ? 0.15 : 0;
  return Number(Math.min(1, termCoverage * 0.65 + searxNorm * 0.2 + bs4Bonus).toFixed(6));
}

async function fetchSearxng(query: string, limit: number): Promise<{ ok: boolean; hits: SearxngHit[]; error: string | null }> {
  try {
    const url = `${SEARXNG_URL}/search?q=${encodeURIComponent(query)}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) {
      return { ok: false, hits: [], error: `HTTP_${res.status}` };
    }
    const data = (await res.json()) as { results?: Array<Record<string, unknown>> };
    const seen = new Set<string>();
    const hits: SearxngHit[] = [];
    for (const row of data.results ?? []) {
      const hitUrl = typeof row.url === 'string' ? row.url.trim() : '';
      if (!hitUrl || seen.has(hitUrl)) continue;
      seen.add(hitUrl);
      hits.push({
        url: hitUrl,
        title: typeof row.title === 'string' && row.title.trim() ? row.title.trim() : hitUrl,
        content: typeof row.content === 'string' ? row.content.trim() : '',
        engine: typeof row.engine === 'string' ? row.engine : 'searxng',
        score: typeof row.score === 'number' && Number.isFinite(row.score) ? row.score : 1.0,
      });
      if (hits.length >= limit) break;
    }
    return { ok: true, hits, error: null };
  } catch (err) {
    return { ok: false, hits: [], error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchWebEvidence8095(url: string): Promise<{
  ok: boolean;
  chunkCount: number;
  excerpt: string;
  error: string | null;
}> {
  try {
    const res = await fetch(`${NLP_SIDECAR_URL}/evidence/web`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        url,
        provider: 'BEAUTIFULSOUP_HTTP',
        maximum_chars: 3000,
        overlap_chars: 300,
        maximum_chunks: 6,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, chunkCount: 0, excerpt: '', error: `HTTP_${res.status}:${body.slice(0, 160)}` };
    }
    const payload = (await res.json()) as {
      chunks?: Array<{ text?: string }>;
      chunk_count?: number;
      title?: string;
    };
    const chunks = Array.isArray(payload.chunks) ? payload.chunks : [];
    const excerpt = chunks
      .map((c) => (typeof c.text === 'string' ? c.text.trim() : ''))
      .filter(Boolean)
      .join(' ')
      .slice(0, 400);
    return {
      ok: true,
      chunkCount: typeof payload.chunk_count === 'number' ? payload.chunk_count : chunks.length,
      excerpt,
      error: null,
    };
  } catch (err) {
    return { ok: false, chunkCount: 0, excerpt: '', error: err instanceof Error ? err.message : String(err) };
  }
}

async function probeLdrMcp(): Promise<{ probed: boolean; tools: string[]; error: string | null }> {
  if (!WITH_LDR_PROBE) {
    return { probed: false, tools: [], error: null };
  }
  const client = connectLdrMcpV1();
  try {
    const listed = await client.initialize();
    const tools = Array.isArray(listed?.tools) ? listed.tools.map((t: { name: string }) => t.name) : [];
    return { probed: true, tools, error: null };
  } catch (err) {
    return { probed: true, tools: [], error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.close();
  }
}

async function main() {
  const [searx, ldr] = await Promise.all([fetchSearxng(QUERY, LIMIT), probeLdrMcp()]);

  const candidates: IngestedCandidate[] = [];
  for (let i = 0; i < searx.hits.length; i++) {
    const hit = searx.hits[i];
    const web = await fetchWebEvidence8095(hit.url);
    const bodyText = web.ok && web.excerpt ? web.excerpt : hit.content;
    const relevanceScore = scoreCandidate(QUERY, hit.title, bodyText, hit.score, web.ok);
    const kmeansClusterId = Math.max(0, Math.min(9, Math.floor((1 - relevanceScore) * 10)));
    const somBmuId = Math.max(0, Math.min(399, Math.round((1 - relevanceScore) * 399)));
    const normalizedSha256 = createHash('sha256')
      .update(`${hit.url}\n${hit.title}\n${bodyText}`, 'utf8')
      .digest('hex');

    candidates.push({
      candidateOrdinal: i,
      url: hit.url,
      title: hit.title,
      engine: hit.engine,
      searxngScore: hit.score,
      captureStatus: web.ok ? 'BS4_PYDANTIC_8095' : 'SEARXNG_SNIPPET_FALLBACK',
      bs4Error: web.error,
      chunkCount: web.chunkCount,
      normalizedSha256,
      relevanceScore,
      kmeansClusterId,
      somBmuId,
      excerpt: bodyText.slice(0, 280),
    });
  }

  let radixAddonPath: string | null = null;
  let radixSortedIndices: number[] = [];
  if (candidates.length > 0) {
    const { addonPath, addon } = loadAtlasNativeCoreAddon();
    radixAddonPath = addonPath;
    const clusters = Uint16Array.from(candidates.map((c) => c.kmeansClusterId));
    const somCells = Uint16Array.from(candidates.map((c) => c.somBmuId));
    const ordinals = Uint32Array.from(candidates.map((c) => c.candidateOrdinal));
    const sorted = addon.radixSortSomCandidateIndicesV1(clusters, somCells, ordinals);
    radixSortedIndices = Array.from(sorted);
  }

  const ranked = radixSortedIndices.map((idx, rankPos) => ({
    rank: rankPos + 1,
    ...candidates[idx],
  }));

  const report = {
    schema: 'atlas.ldr-searxng-radix-ingest.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    query: QUERY,
    endpoints: {
      searxng: SEARXNG_URL,
      nlpSidecar: NLP_SIDECAR_URL,
    },
    ldrMcp: ldr,
    searxngStatus: {
      ok: searx.ok,
      hitCount: searx.hits.length,
      error: searx.error,
    },
    radixSortNapi: {
      addonPath: radixAddonPath,
      inputCount: candidates.length,
      sortedSourceIndices: radixSortedIndices,
    },
    bs4VerifiedCount: ranked.filter((r) => r.captureStatus === 'BS4_PYDANTIC_8095').length,
    rankedCandidates: ranked,
  };

  const json = JSON.stringify(report, null, 2);
  const simdJsonValid = fastJsonValidate(json);
  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${json}\n`, 'utf8');

  console.log(
    JSON.stringify(
      {
        schema: report.schema,
        outPath: path.relative(ROOT, OUT_PATH),
        simdJsonValid,
        searxngOk: searx.ok,
        hitCount: searx.hits.length,
        bs4VerifiedCount: report.bs4VerifiedCount,
        radixAddonLoaded: Boolean(radixAddonPath),
        top3: ranked.slice(0, 3).map((r) => ({
          rank: r.rank,
          score: r.relevanceScore,
          captureStatus: r.captureStatus,
          title: r.title,
          url: r.url,
        })),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
