#!/usr/bin/env tsx
/**
 * Summary -> :8095 POS (nouns/-ly adverbs/verbs) + OBO Taxonomy +
 * NES LUT N-API + radixSort + Low-Rank SVD / Agentic Error-Fixing Pipeline (v1).
 *
 * Non-promotional invariants:
 *  - `canonicalAuthority: false`, `writesPerformed: false`, `authority: "PROPOSAL_ONLY"`
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAtlasNativeCoreAddon } from '../../sveltekit-frontend/src/lib/server/atlas/fsm/nes-fsm-native-runtime-v1.ts';
import { bridgeCandidatePaths } from '../../sveltekit-frontend/src/lib/server/gpu/native-addon-paths.mjs';
import { fastJsonValidate } from '../../sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts';
import { isUsableGemma4Summary, sanitizeGemma4Summary } from './lib/gemma4-summary-sanitizer.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const IN_NDJSON = path.join(ROOT, '.tmp/gemma4-summaries-5k.ndjson');
const OUT_PATH = path.join(ROOT, '.tmp/atlas/summary-8095-neslut-lowrank-agentic-v1.json');
const NLP_URL = (process.env.NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');
const LIMIT = Math.max(5, Math.min(40, Number(process.argv.find((a) => a.startsWith('--limit='))?.slice(8) ?? '15') || 15));

function loadTensorRtBridge() {
  const req = createRequire(import.meta.url);
  for (const p of bridgeCandidatePaths()) {
    if (existsSync(p)) {
      return { path: p, addon: req(p) as Record<string, (...args: unknown[]) => unknown> };
    }
  }
  return { path: null, addon: null };
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; data: T | null }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, data: null };
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, data: null };
  }
}

async function main() {
  const bridge = loadTensorRtBridge();
  const avx2NesLut =
    typeof bridge.addon?.nesLutSupportsAvx2 === 'function' ? Boolean(bridge.addon.nesLutSupportsAvx2()) : false;
  const { addonPath: radixAddonPath, addon: radixAddon } = loadAtlasNativeCoreAddon();

  const rawLines = (await readFile(IN_NDJSON, 'utf8')).split(/\r?\n/).filter(Boolean);
  const items: Array<{ packetKey: string; summary: string; sourceRef: string | null }> = [];
  for (const line of rawLines) {
    const obj = JSON.parse(line) as { packetKey?: string; packet_key?: string; summary?: string; sourceRef?: string; source_ref?: string };
    const sanitized = sanitizeGemma4Summary(obj.summary ?? '');
    if (!sanitized.safe || !isUsableGemma4Summary(sanitized.summary)) continue;
    const clean = sanitized.summary;
    items.push({
      packetKey: obj.packetKey ?? obj.packet_key ?? `row:${items.length}`,
      summary: clean,
      sourceRef: obj.sourceRef ?? obj.source_ref ?? null,
    });
    if (items.length >= LIMIT) break;
  }

  const enriched = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const [posRes, oakRes] = await Promise.all([
      postJson<{ nouns?: string[]; verbs?: string[]; adverbs?: string[]; lemmas?: string[] }>(`${NLP_URL}/pos`, {
        text: item.summary.slice(0, 1200),
      }),
      postJson<{ results?: Array<{ curie?: string; label?: string }> }>(`${NLP_URL}/oak/search`, {
        query: item.summary.slice(0, 200),
        limit: 3,
      }),
    ]);

    const nouns = posRes.data?.nouns ?? [];
    const verbs = posRes.data?.verbs ?? [];
    const adverbs = posRes.data?.adverbs ?? [];
    const lyAdverbs = adverbs.filter((w) => w.toLowerCase().endsWith('ly'));
    const lexicalDensity = Number(
      Math.min(1, (nouns.length * 1.0 + verbs.length * 0.8 + lyAdverbs.length * 0.6) / 25).toFixed(6)
    );

    enriched.push({
      ordinal: i,
      packetKey: item.packetKey,
      sourceRef: item.sourceRef,
      summaryPreview: item.summary.slice(0, 140),
      nouns: nouns.slice(0, 8),
      verbs: verbs.slice(0, 6),
      lyAdverbs,
      oakCuries: (oakRes.data?.results ?? []).map((r) => r.curie).filter(Boolean),
      lexicalDensity,
      clusterId: Math.max(0, Math.min(9, Math.floor((1 - lexicalDensity) * 10))),
      somCell: Math.max(0, Math.min(399, Math.round((1 - lexicalDensity) * 399))),
    });
  }

  const sortedIndices = Array.from(
    radixAddon.radixSortSomCandidateIndicesV1(
      Uint16Array.from(enriched.map((e) => e.clusterId)),
      Uint16Array.from(enriched.map((e) => e.somCell)),
      Uint32Array.from(enriched.map((e) => e.ordinal))
    )
  );

  // Complete path map for Low-Rank (torch.svd_lowrank replacing Ewin Tang) & Agentic Error Fixing
  const completePathOwners = {
    lowRankAuditAndToc: 'scripts/atlas/audit-lowrank-hll-radix-cugraph-toc-v1.mjs',
    lowRankTaskRpcSynthesizer: 'scripts/atlas/synthesize-lowrank-task-rpc-v1.py',
    stage4SvdLowrankRunner: 'scripts/atlas/run-stage4-pagerank-cheirank-svd-e2e-v1.py',
    adaptiveMlpRnnAgenticRecommender: 'scripts/atlas/recommend-adaptive-mlp-rnn-v1.mts',
    agenticErrorFixingRunner: 'scripts/atlas/run-agentic-error-fixing-v1.mjs',
    nesFsmNativeRuntime: 'sveltekit-frontend/src/lib/server/atlas/fsm/nes-fsm-native-runtime-v1.ts',
    nApiPrimitives: 'sveltekit-frontend/src/lib/server/gpu/n-api-primitives.ts',
  };
  const ownerPresence = Object.fromEntries(
    Object.entries(completePathOwners).map(([k, rel]) => [k, { path: rel, exists: existsSync(path.join(ROOT, rel)) }])
  );

  const report = {
    schema: 'atlas.summary-8095-neslut-lowrank-agentic.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    authority: 'PROPOSAL_ONLY',
    hardwareSimd: {
      avx2NesLutSupported: avx2NesLut,
      tensorrtBridgePath: bridge.path,
      radixAddonPath,
    },
    processedSummaries: enriched.length,
    radixSortedOrdinals: sortedIndices,
    groupedByCluster: sortedIndices.map((idx, rank) => ({
      rank: rank + 1,
      ...enriched[idx],
    })),
    completePathOwners: ownerPresence,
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
        avx2NesLutSupported: avx2NesLut,
        processedSummaries: enriched.length,
        totalLyAdverbs: enriched.reduce((s, e) => s + e.lyAdverbs.length, 0),
        allOwnersExist: Object.values(ownerPresence).every((o) => o.exists),
        top3: report.groupedByCluster.slice(0, 3).map((r) => ({
          rank: r.rank,
          packetKey: r.packetKey,
          lexicalDensity: r.lexicalDensity,
          nouns: r.nouns.slice(0, 4),
          lyAdverbs: r.lyAdverbs,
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
