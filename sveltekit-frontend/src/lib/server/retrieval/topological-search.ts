/**
 * Advanced Topological Retrieval Boost
 *
 * Leverages SOM (Self-Organizing Map) grid coordinates, PageRank centrality,
 * and hyperedge cluster membership (from run-hypergraph.ts Redis keys) to
 * refine vector search results.
 */

import type { RankedChunk } from './codebase-context.js';
import type { QueryBmuResult } from '$lib/server/gpu/libtorch-bridge.js';
import type { Manifold4Point } from './manifold4-search.js';

export interface BoostOptions {
  radius?: number;           // Manhattan distance for spatial boost (default: 2)
  spatialWeight?: number;    // Multiplier for nearby buddies (default: 1.2)
  centralityWeight?: number; // Multiplier for pageRankScore (default: 0.3)
  densityMaxBoost?: number;  // Cap for cluster density boost (default: 1.5)
  hyperedgeBoost?: number;   // Additive boost for same-hyperedge chunks (default: 0.06)
  queryBmu?: QueryBmuResult; // Query embedding's BMU — nearby chunks get extra SOM affinity boost
  queryBmuWeight?: number;   // Additive boost per SOM grid step toward query BMU (default: 0.03)
  /** 4D manifold center for Euclidean proximity boost (weight 0.16 per ACE spine) */
  manifold4Center?: Manifold4Point;
  /** Manifold4 boost weight (default: 0.16) */
  manifold4Weight?: number;
}

/**
 * Hyperedge grade → numeric boost mapping.
 * Grade A (top 10% PageRank) → strongest signal; D → neutral.
 */
const GRADE_BOOST: Record<string, number> = { A: 0.10, B: 0.07, C: 0.04, D: 0.01 };

/**
 * Load hyperedge membership for a set of Qdrant point IDs from Redis.
 * Keys: hg:edge:{hash} → JSON { memberIds: string[], gradeLabel: string }
 * Index: hg:edge:idx ZSET (hashes sorted by gradeScore)
 *
 * Returns a Map<qdrantId → { hash, gradeLabel }> for O(1) lookup.
 */
async function loadHyperedgeMembership(
  ids: string[]
): Promise<Map<string, { hash: string; gradeLabel: string; gradeScore: number }>> {
  const map = new Map<string, { hash: string; gradeLabel: string; gradeScore: number }>();
  if (ids.length === 0) return map;

  try {
    const { getRedis } = await import('$lib/server/redis.js');
    const redis = getRedis();

    // Read top-scoring hyperedges from index (cap at 50 to stay fast)
    const hashes = await redis.zrange('hg:edge:idx', 0, 49, 'REV');
    if (!hashes.length) return map;

    const blobs = await Promise.all(hashes.map((h) => redis.get(`hg:edge:${h}`)));
    const idSet = new Set(ids);

    for (let i = 0; i < hashes.length; i++) {
      const raw = blobs[i];
      if (!raw) continue;
      try {
        const edge = JSON.parse(raw) as {
          hash: string;
          memberIds: string[];
          gradeLabel: string;
          gradeScore: number;
        };
        for (const mid of edge.memberIds) {
          if (idSet.has(mid)) {
            // Keep highest-grade edge if a chunk belongs to multiple
            const existing = map.get(mid);
            if (!existing || edge.gradeScore > existing.gradeScore) {
              map.set(mid, { hash: edge.hash, gradeLabel: edge.gradeLabel, gradeScore: edge.gradeScore });
            }
          }
        }
      } catch { /* malformed blob — skip */ }
    }
  } catch { /* Redis unavailable — non-fatal */ }

  return map;
}

/**
 * Apply topological boosts to a set of ranked chunks.
 *
 * 1. Hyperedge coherence: chunks sharing the same GPU k-means hyperedge get a
 *    grade-weighted boost (A=+0.10, B=+0.07, C=+0.04, D=+0.01).
 * 2. Spatial Adjacency: chunks near each other on the SOM grid get a density boost.
 * 3. Centrality (PageRank): high-authority files get a multiplier boost.
 */
export async function applyTopologicalBoostAsync(
  results: RankedChunk[],
  opts: BoostOptions = {}
): Promise<RankedChunk[]> {
  if (results.length === 0) return results;

  const {
    radius = 2,
    spatialWeight = 1.2,
    centralityWeight = 0.3,
    densityMaxBoost = 1.5,
    hyperedgeBoost: _he = 0.06,
    queryBmu,
    queryBmuWeight = 0.03,
    manifold4Center,
    manifold4Weight = 0.16,
  } = opts;

  // Collect Qdrant IDs from results (stored as qdrantId or id field)
  const qdrantIds = results
    .map((r) => (r as unknown as Record<string, unknown>).qdrantId ?? (r as unknown as Record<string, unknown>).id)
    .filter((id): id is string => typeof id === 'string');

  const edgeMap = await loadHyperedgeMembership(qdrantIds);

  // Observability: log hyperedge match rate so we can diagnose qdrantId format drift
  if (qdrantIds.length > 0) {
    const matchCount = qdrantIds.filter((id) => edgeMap.has(id)).length;
    const matchRate  = (matchCount / qdrantIds.length * 100).toFixed(0);
    if (matchCount === 0) {
      console.warn(`[topological] 0/${qdrantIds.length} chunks matched hg:edge:* — check qdrantId format (sample: ${qdrantIds[0]})`);
    } else if (Number(matchRate) < 30) {
      console.debug(`[topological] hg:edge match rate low: ${matchCount}/${qdrantIds.length} (${matchRate}%)`);
    }
  }

  const boosted = results.map((r) => {
    const rx = r as unknown as Record<string, unknown>;
    const qdrantId = String(rx.qdrantId ?? rx.id ?? '');
    let boost = 0;

    // 1. Hyperedge coherence boost
    const edgeInfo = edgeMap.get(qdrantId);
    if (edgeInfo) {
      boost += GRADE_BOOST[edgeInfo.gradeLabel] ?? 0.01;
    }

    // 2. SOM spatial adjacency
    let adjacencyCount = 0;
    if (r.somBmuRow != null && r.somBmuCol != null) {
      for (const other of results) {
        if (other.relativePath === r.relativePath) continue;
        if (other.somBmuRow == null || other.somBmuCol == null) continue;
        const dist = Math.abs(r.somBmuRow - other.somBmuRow) + Math.abs(r.somBmuCol - other.somBmuCol);
        if (dist <= radius) adjacencyCount++;
      }
    }
    const densityBoost = adjacencyCount > 0
      ? Math.min(densityMaxBoost, Math.pow(spatialWeight, Math.min(adjacencyCount, 4)))
      : 1.0;

    // 3. Query BMU proximity: chunks near the query's SOM position get affinity boost
    let queryProximityBoost = 0;
    if (queryBmu && r.somBmuRow != null && r.somBmuCol != null) {
      const distToQuery = Math.abs(r.somBmuRow - queryBmu.bmuRow) + Math.abs(r.somBmuCol - queryBmu.bmuCol);
      // Closest neurons get full weight; each step away decays by half of queryBmuWeight
      const maxRadius = Math.max(queryBmu.gridW, queryBmu.gridH);
      queryProximityBoost = Math.max(0, queryBmuWeight * (1 - distToQuery / maxRadius));
    }

    // 4. PageRank centrality
    const pagerankBoost = 1.0 + ((r.pageRankScore ?? 0) * centralityWeight);

    // 5. Manifold4 Euclidean proximity (ACE spine weight 0.16)
    let manifold4Boost = 0;
    let manifoldDistance: number | null = null;
    if (manifold4Center) {
      const m4 = (rx.manifold4 as number[] | null | undefined);
      if (m4?.length === 4) {
        const d2 = (
          Math.pow(m4[0] - manifold4Center[0], 2) +
          Math.pow(m4[1] - manifold4Center[1], 2) +
          Math.pow(m4[2] - manifold4Center[2], 2) +
          Math.pow(m4[3] - manifold4Center[3], 2)
        );
        manifoldDistance = Math.sqrt(d2);
        manifold4Boost = manifold4Weight * (1 / (1 + manifoldDistance));
      }
    }

    const finalScore = Math.min(1.0, (r.score + boost + queryProximityBoost + manifold4Boost) * densityBoost * pagerankBoost);

    return {
      ...r,
      score: finalScore,
      _topological_stats: {
        neighbors: adjacencyCount,
        densityBoost,
        pagerankBoost,
        hyperedgeGrade: edgeInfo?.gradeLabel ?? null,
        hyperedgeBoost: boost,
        queryProximityBoost,
        manifold4Boost,
        manifoldDistance,
        originalScore: r.score,
      },
    };
  });

  return boosted.sort((a, b) => b.score - a.score);
}

/** Sync version (no Redis) — used as fallback when async context unavailable */
export function applyTopologicalBoost(
  results: RankedChunk[],
  opts: BoostOptions = {}
): RankedChunk[] {
  if (results.length === 0) return results;

  const { radius = 2, spatialWeight = 1.2, centralityWeight = 0.3, densityMaxBoost = 1.5 } = opts;

  const boosted = results.map((r) => {
    let adjacencyCount = 0;
    if (r.somBmuRow != null && r.somBmuCol != null) {
      for (const other of results) {
        if (other.relativePath === r.relativePath) continue;
        if (other.somBmuRow == null || other.somBmuCol == null) continue;
        const dist = Math.abs(r.somBmuRow - other.somBmuRow) + Math.abs(r.somBmuCol - other.somBmuCol);
        if (dist <= radius) adjacencyCount++;
      }
    }
    const densityBoost = adjacencyCount > 0
      ? Math.min(densityMaxBoost, Math.pow(spatialWeight, Math.min(adjacencyCount, 4)))
      : 1.0;
    const pagerankBoost = 1.0 + ((r.pageRankScore ?? 0) * centralityWeight);
    const finalScore = Math.min(1.0, r.score * densityBoost * pagerankBoost);
    return {
      ...r,
      score: finalScore,
      _topological_stats: { neighbors: adjacencyCount, densityBoost, pagerankBoost, originalScore: r.score },
    };
  });

  return boosted.sort((a, b) => b.score - a.score);
}
