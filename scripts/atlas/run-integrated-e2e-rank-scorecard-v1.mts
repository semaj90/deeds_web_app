#!/usr/bin/env tsx
/**
 * Integrated End-to-End Pipeline & 0-100% Rank Scorecard (v1, PROPOSAL_ONLY).
 *
 * Integrates verified outputs from:
 *  - Stage 1-4 Live Probe (`stages-1-4-live-probe-v1.json`)
 *  - E8 Interleaved HNSW Benchmark (`e8-hnsw-interleaved-benchmark-v1.json`)
 *  - E12 Flat Candidate Table (`e12-candidate-table-summary-v1.json`)
 *  - Neo4j -> :8098 PageRank & CheiRank (`neo4j-8098-pagerank-cheirank-v1.json`)
 *  - AVX2 Dense Retrieval + ARPC (`avx2-agentic-dense-retrieval-e2e-v1.json`)
 *  - Stage 4 5D SVD + L2 Norm + PFB1 (`stage4-pagerank-cheirank-svd-e2e-v1.json`)
 *  - Summary :8095 POS/OBO + NES LUT (`summary-8095-neslut-lowrank-agentic-v1.json`)
 *  - Full GraphRAG + NES LOD ($1..$20) + CHROM97 (`full-graphrag-lod-fsm-pipeline-v1.json`)
 *  - LDR + SearXNG + BS4/Pydantic + radixSort (`ldr-searxng-radix-ingest-v1.json`)
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAtlasNativeCoreAddon } from '../../sveltekit-frontend/src/lib/server/atlas/fsm/nes-fsm-native-runtime-v1.ts';
import { fastJsonValidate } from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TMP_ATLAS = path.join(ROOT, '.tmp/atlas');
const OUT_PATH = path.join(TMP_ATLAS, 'integrated-e2e-rank-scorecard-v1.json');

async function loadJson<T>(rel: string): Promise<T | null> {
  const p = path.join(TMP_ATLAS, rel);
  if (!existsSync(p)) return null;
  return JSON.parse(await readFile(p, 'utf8')) as T;
}

async function main() {
  const [probe, e8, e12, graph8098, avx2, svd5d, summaryNlp, fullLod, ldrIngest] = await Promise.all([
    loadJson<any>('stages-1-4-live-probe-v1.json'),
    loadJson<any>('e8-hnsw-interleaved-benchmark-v1.json'),
    loadJson<any>('e12-candidate-table-summary-v1.json'),
    loadJson<any>('neo4j-8098-pagerank-cheirank-v1.json'),
    loadJson<any>('avx2-agentic-dense-retrieval-e2e-v1.json'),
    loadJson<any>('stage4-pagerank-cheirank-svd-e2e-v1.json'),
    loadJson<any>('summary-8095-neslut-lowrank-agentic-v1.json'),
    loadJson<any>('full-graphrag-lod-fsm-pipeline-v1.json'),
    loadJson<any>('ldr-searxng-radix-ingest-v1.json'),
  ]);

  // 1. Integrated 0-100% Candidate Ranking (mask-aware, never imputes missing signals)
  const svdCandidates: any[] = svd5d?.candidates ?? [];
  const prMax = Math.max(
    1e-9,
    ...((graph8098?.pagerank?.top10 ?? []).map((r: any) => Number(r.score ?? 0)))
  );
  const crMax = Math.max(
    1e-9,
    ...((graph8098?.cheirank?.top10 ?? []).map((r: any) => Number(r.score ?? 0)))
  );

  const scored = svdCandidates.map((c, idx) => {
    const eg2 = typeof c.nativeCosine === 'number' ? Math.max(0, Math.min(1, c.nativeCosine)) : null;
    const svdL2 = typeof c.svdLatentL2Norm === 'number' ? Math.max(0, Math.min(1, c.svdLatentL2Norm)) : null;
    const pr = typeof c.pagerank === 'number' ? Math.max(0, Math.min(1, c.pagerank / prMax)) : null;
    const cr = typeof c.cheirank === 'number' ? Math.max(0, Math.min(1, c.cheirank / crMax)) : null;

    const terms: Array<{ val: number | null; weight: number }> = [
      { val: eg2, weight: 0.60 },
      { val: svdL2, weight: 0.15 },
      { val: pr, weight: 0.15 },
      { val: cr, weight: 0.10 },
    ];
    let num = 0;
    let den = 0;
    for (const t of terms) {
      if (t.val !== null) {
        num += t.val * t.weight;
        den += t.weight;
      }
    }
    const scorePct = den > 0 ? Number(((num / den) * 100).toFixed(2)) : 0;
    const clusterBucket = Math.max(0, Math.min(10000, Math.round((100 - scorePct) * 100)));
    const somCell = typeof c.somBmu?.cellId === 'number' ? Math.max(0, Math.min(399, c.somBmu.cellId)) : 0;

    return {
      ordinal: idx,
      sourceId: c.sourceId,
      relativePath: c.relativePath,
      domain: c.domain,
      scorePct,
      clusterBucket,
      somCell,
      availabilityMask: c.availabilityMask,
      svdLatent5d: c.svdLatentTopK ?? [],
    };
  });

  let radixOrder = scored.map((_, i) => i);
  if (scored.length > 0) {
    const { addon } = loadAtlasNativeCoreAddon();
    radixOrder = Array.from(
      addon.radixSortSomCandidateIndicesV1(
        Uint16Array.from(scored.map((s) => s.clusterBucket)),
        Uint16Array.from(scored.map((s) => s.somCell)),
        Uint32Array.from(scored.map((s) => s.ordinal))
      )
    );
  }

  const rankedCandidates = radixOrder.map((idx, rankPos) => ({
    rank: rankPos + 1,
    scorePct: scored[idx].scorePct,
    sourceId: scored[idx].sourceId,
    relativePath: scored[idx].relativePath,
    domain: scored[idx].domain,
    somCell: scored[idx].somCell,
    availabilityMask: scored[idx].availabilityMask,
  }));

  // 2. 0-100% End-to-End Pipeline Stage Scorecard
  const stages = [
    {
      stage: '1. Live Sidecars (:8095 oaklib, PG18, Neo4j GDS)',
      weight: 10,
      pct: probe?.stage1?.ok && probe?.stage2?.ok && probe?.stage3_4?.ok ? 100 : 0,
    },
    {
      stage: '2. LDR + SearXNG (:8889) + BS4/Pydantic (:8095) + radixSort',
      weight: 10,
      pct: ldrIngest?.searxngStatus?.ok && ldrIngest?.bs4VerifiedCount > 0 ? 100 : 0,
    },
    {
      stage: '3. E8 Interleaved PG18 halfvec(768) HNSW Benchmark',
      weight: 10,
      pct: e8?.modes?.relaxed_hnsw?.recallAt10VsExact === 1 ? 100 : 0,
    },
    {
      stage: '4. E12 2,433-Row Flat Candidate Normalization',
      weight: 10,
      pct: e12?.candidateRowCount === 2433 ? 100 : 0,
    },
    {
      stage: '5. Neo4j Community -> :8098 PageRank + CheiRank',
      weight: 10,
      pct: graph8098?.pagerank?.loaded && graph8098?.cheirank?.loaded ? 100 : 0,
    },
    {
      stage: '6. AVX2 Dense Retrieval + cosineBatchFlat + ARPC ZLIB',
      weight: 15,
      pct: avx2?.hardwareSimd?.avx2Supported && avx2?.stage4PackingAndArpc?.simdJsonValid ? 100 : 0,
    },
    {
      stage: '7. 5D torch.svd_lowrank + L2 Norm + PFB1',
      weight: 15,
      pct: svd5d?.singularValuesTopK?.length === 5 && svd5d?.pfb1RowCount > 0 ? 100 : 0,
    },
    {
      stage: '8. Gemma4 Summary :8095 POS/OBO + NES LUT N-API',
      weight: 10,
      pct: summaryNlp?.processedSummaries > 0 && summaryNlp?.hardwareSimd?.avx2NesLutSupported ? 100 : 0,
    },
    {
      stage: '9. GraphRAG >50 BFS + NES LOD ($1..$20) + CHROM97',
      weight: 10,
      pct: (fullLod?.stage1Neo4jGoldenBfs?.goldenCount ?? 0) > 50 && (fullLod?.stage4NesLodAndChrom97?.chrom97?.totalBytes ?? 0) > 0 ? 100 : 0,
    },
  ];

  const totalWeight = stages.reduce((s, x) => s + x.weight, 0);
  const shadowPipelinePct = Number(
    (stages.reduce((s, x) => s + (x.pct * x.weight) / totalWeight, 0)).toFixed(2)
  );

  const report = {
    schema: 'atlas.integrated-e2e-rank-scorecard.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    shadowPipelineCompletionPct: shadowPipelinePct,
    stages,
    remainingProductionGates: [
      'E0/E3/E6/E7 quiet-window --apply + PG18 readback',
      'Qdrant codebase_chunks_eg2_768_q8 -> named eg2_768 + turbo8 + nested ast_nodes rebuild',
      ':8095 /v1/annotate/batch + PG18 RETURNING OLD/NEW -> Neo4j :HyperEdge / :SOM_GRID_ADJACENT',
      'E12 human relevance grading (currently 0/2,433 graded)',
    ],
    rankedCandidates,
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
        shadowPipelineCompletionPct: report.shadowPipelineCompletionPct,
        stagesPassed: `${stages.filter((s) => s.pct === 100).length}/${stages.length}`,
        top5Ranked: rankedCandidates.slice(0, 5).map((c) => ({
          rank: c.rank,
          scorePct: c.scorePct,
          domain: c.domain,
          relativePath: c.relativePath,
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
