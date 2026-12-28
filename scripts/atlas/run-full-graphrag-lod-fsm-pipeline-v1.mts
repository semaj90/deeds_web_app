#!/usr/bin/env tsx
/**
 * Full End-to-End GraphRAG (>50 Golden BFS) -> :8098 PageRank/CheiRank ->
 * :8095 Lexical/OBO/PFB1 -> PG18 halfvec(768) HNSW + AVX2 ->
 * NES LOD ($1..$20) + CHROM97 Cartridge Buffer + Domain-Summary Gap Audit (v1).
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import {
  alignWebGpuBytesPerRow,
  assertPixelFilingAlignmentV1,
} from '../../sveltekit-frontend/src/lib/gpu/arpc-envelope-v1.ts';
import { getLoDCharacteristics } from '../../sveltekit-frontend/src/lib/server/atlas/cache/lod-ladder-cache-adapter-v1.ts';
import {
  buildCartridge,
  parseCartridgeHeader,
  type RuneData,
} from '../../sveltekit-frontend/src/lib/server/cartridge/chr97-builder.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/full-graphrag-lod-fsm-pipeline-v1.json');
const DATABASE_URL = process.env.ATLAS_DATABASE_URL ?? 'postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db';
const NEO4J_HTTP = (process.env.NEO4J_HTTP_URL ?? 'http://127.0.0.1:7474').replace(/\/$/, '');

async function loadNeo4jPassword(): Promise<string> {
  for (const rel of ['.env', 'sveltekit-frontend/.env']) {
    const p = path.join(ROOT, rel);
    if (existsSync(p)) {
      const txt = await readFile(p, 'utf8');
      const line = txt.split(/\r?\n/).find((l) => l.startsWith('NEO4J_PASSWORD='));
      if (line) return line.split('=')[1].trim();
    }
  }
  return process.env.NEO4J_PASSWORD ?? 'password';
}

async function queryNeo4jGoldenBfs(limit = 64): Promise<{ ok: boolean; goldenCount: number; sampleLabels: string[]; error: string | null }> {
  try {
    const pw = await loadNeo4jPassword();
    const res = await fetch(`${NEO4J_HTTP}/db/neo4j/tx/commit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Basic ${Buffer.from(`neo4j:${pw}`).toString('base64')}`,
      },
      body: JSON.stringify({
        statements: [
          {
            statement: `
              MATCH (a)-[r:IMPORTS|CALLS|DEPENDS_ON|USES_TOOL|USES_ENDPOINT|IMPLEMENTS_FEATURE]->(b)
              WITH DISTINCT b, labels(b)[0] AS lbl
              LIMIT $limit
              RETURN count(b) AS cnt, collect(DISTINCT lbl) AS sampleLabels
            `,
            parameters: { limit },
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    const payload = (await res.json()) as {
      errors?: Array<{ message: string }>;
      results?: Array<{ data?: Array<{ row?: [number, string[]] }> }>;
    };
    if (payload.errors && payload.errors.length > 0) {
      return { ok: false, goldenCount: 0, sampleLabels: [], error: payload.errors[0].message };
    }
    const row = payload.results?.[0]?.data?.[0]?.row ?? [0, []];
    return { ok: true, goldenCount: Number(row[0] ?? 0), sampleLabels: row[1] ?? [], error: null };
  } catch (err) {
    return { ok: false, goldenCount: 0, sampleLabels: [], error: err instanceof Error ? err.message : String(err) };
  }
}

function parsePgVector(text: string): number[] {
  return text
    .trim()
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((x) => Number(x));
}

async function main() {
  const [neo4jBfs, graph8098, avx2E2e, stage4Svd] = await Promise.all([
    queryNeo4jGoldenBfs(64),
    readFile(path.join(ROOT, '.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json'), 'utf8').then(JSON.parse),
    readFile(path.join(ROOT, '.tmp/atlas/avx2-agentic-dense-retrieval-e2e-v1.json'), 'utf8').then(JSON.parse),
    readFile(path.join(ROOT, '.tmp/atlas/stage4-pagerank-cheirank-svd-e2e-v1.json'), 'utf8').then(JSON.parse),
  ]);

  // PG18 domain summaries & gaps + real vectors for CHR97 cartridge texture
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  let atlasDomains: Array<{ domain_class: string | null; c: number }> = [];
  let eg2Domains: Array<{ domain: string | null; c: number }> = [];
  let eg2Gaps = { total: 0, nullDomain: 0, truncatedInputs: 0 };
  let runes: RuneData[] = [];

  try {
    const [d1, d2, g1, vecRows] = await Promise.all([
      pool.query<{ domain_class: string | null; c: number }>(
        `SELECT domain_class, count(*)::int AS c FROM atlas_packets GROUP BY domain_class ORDER BY c DESC LIMIT 12`
      ),
      pool.query<{ domain: string | null; c: number }>(
        `SELECT domain, count(*)::int AS c FROM codebase_chunk_eg2_embeddings WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' GROUP BY domain ORDER BY c DESC`
      ),
      pool.query<{ total: number; null_domain: number; truncated_inputs: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE domain IS NULL)::int AS null_domain, count(*) FILTER (WHERE input_truncated)::int AS truncated_inputs FROM codebase_chunk_eg2_embeddings WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'`
      ),
      pool.query<{ source_id: string; relative_path: string; domain: string; vec_text: string }>(
        `SELECT source_id::text AS source_id, relative_path, domain, embedding::text AS vec_text FROM codebase_chunk_eg2_embeddings WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1' AND domain IS NOT NULL ORDER BY source_id LIMIT 8`
      ),
    ]);
    atlasDomains = d1.rows;
    eg2Domains = d2.rows;
    eg2Gaps = {
      total: g1.rows[0]?.total ?? 0,
      nullDomain: g1.rows[0]?.null_domain ?? 0,
      truncatedInputs: g1.rows[0]?.truncated_inputs ?? 0,
    };
    runes = vecRows.rows.map((r, idx) => ({
      id: idx,
      clusterId: idx % 4,
      embedding: parsePgVector(r.vec_text),
      text: `${r.domain}: ${r.relative_path}`,
      sourceId: r.source_id,
      sourceName: r.relative_path,
    }));
  } finally {
    await pool.end();
  }

  // NES LOD $1..$20 budget ladder
  const lodTiers = [3, 10, 18].map((t) => getLoDCharacteristics(t));

  // CHROM97 binary cartridge texture + WebGPU pixel-filing alignment check
  const chr97Buf = buildCartridge(runes, {
    caseId: 'atlas-eg2-lod-fsm-v1',
    createdAt: new Date().toISOString(),
    sourceCount: runes.length,
    notes: 'PROPOSAL_ONLY CHROM97 cartridge over PG18 semantic_768_eg2_trt_rtx_v1',
  });
  const chr97Header = parseCartridgeHeader(chr97Buf);
  const alignedPitch = alignWebGpuBytesPerRow(runes.length * 64);
  assertPixelFilingAlignmentV1({
    bytesPerRow: alignedPitch,
    rows: 1,
    textureBufferByteLength: chr97Buf.byteLength,
    uniformBufferByteLength: 64,
  });

  const report = {
    schema: 'atlas.full-graphrag-lod-fsm-pipeline.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    stage1Neo4jGoldenBfs: neo4jBfs,
    stage2Graph8098: {
      pagerankNodes: graph8098.pagerank?.nodeCount ?? 0,
      pagerankMaxErr: graph8098.pagerank?.cpuGpuMaxAbsError ?? null,
      cheirankMaxErr: graph8098.cheirank?.cpuGpuMaxAbsError ?? null,
    },
    stage3Avx2AndSvd: {
      avx2Supported: avx2E2e.hardwareSimd?.avx2Supported ?? false,
      simdJsonBackend: avx2E2e.hardwareSimd?.simdJsonBackend ?? null,
      maxCosineParityDelta: avx2E2e.stage2Retrieval?.maxCosineParityDelta ?? null,
      arpcEnvelopeBytes: avx2E2e.stage4PackingAndArpc?.arpcEnvelopeBytes ?? null,
      svdTensorShape: stage4Svd.tensorShape ?? null,
      svdBackend: stage4Svd.svdBackend ?? null,
      pfb1RowCount: stage4Svd.pfb1RowCount ?? null,
    },
    stage4NesLodAndChrom97: {
      lodTiers: lodTiers.map((l) => ({
        tier: l.tier,
        tierGroup: l.tierGroup,
        quantizationDepth: l.quantizationDepth,
        bytesPerRow: l.bytesPerRow,
        storageTarget: l.storageTarget,
        maxCandidates: l.maxCandidates,
      })),
      chrom97: {
        totalBytes: chr97Buf.byteLength,
        magic: chr97Header.magic,
        version: chr97Header.version,
        runeCount: chr97Header.runeCount,
        tensorSize: chr97Header.tensorSize,
        manifoldDim: chr97Header.manifoldDim,
        webgpuAlignedBytesPerRow: alignedPitch,
      },
    },
    domainSummaryAndGaps: {
      atlasPacketsTopDomains: atlasDomains,
      eg2Domains,
      eg2Gaps,
      identifiedGaps: [
        `EG2_NULL_DOMAIN_ROWS:${eg2Gaps.nullDomain}`,
        `EG2_TRUNCATED_INPUTS:${eg2Gaps.truncatedInputs}`,
        `QDRANT_INDEXED_VECTORS_0_ON_1271_POINTS`,
        `NEO4J_HYPEREDGE_AND_SOM_GRID_EDGES_0`,
        `E0_WORKSPACE_QUIET_WINDOW_NEEDED_FOR_E6_E7_APPLY`,
      ],
    },
  };

  await mkdir(path.dirname(OUT_PATH), { recursive: true });
  await writeFile(OUT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    JSON.stringify(
      {
        schema: report.schema,
        outPath: path.relative(ROOT, OUT_PATH),
        neo4jGoldenCount: neo4jBfs.goldenCount,
        pagerankNodes: report.stage2Graph8098.pagerankNodes,
        avx2Supported: report.stage3Avx2AndSvd.avx2Supported,
        svdTensorShape: report.stage3Avx2AndSvd.svdTensorShape,
        chrom97Bytes: report.stage4NesLodAndChrom97.chrom97.totalBytes,
        chrom97Runes: report.stage4NesLodAndChrom97.chrom97.runeCount,
        eg2Gaps: report.domainSummaryAndGaps.eg2Gaps,
        identifiedGaps: report.domainSummaryAndGaps.identifiedGaps,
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
