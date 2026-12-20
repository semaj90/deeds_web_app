# Phase 108D: Semantic Representations and Residency Tiers

**Status**: design update | 768 lane in use | MRL lanes optional | autoencoder not trained | tier wiring not checked | **Date**: 2026-12-20

The July version (384-wide `semantic` lane) is archived at `docs/archive/2026-12-20-PHASE-108D-SEMANTIC-INTERLINKS-COMPLETE.md`.

## TL;DR

PostgreSQL `content_embedding_768` is the truth. MRL prefixes and autoencoder latents are smaller, rebuildable copies used to narrow candidates, and 768 rescoring decides the order. Hot, warm and cold say where a copy lives, not how much it can be trusted. There is no 384 lane.

## Checked on 2026-12-20

| Item | Value |
|---|---|
| `codebase_chunk_index` rows | 399,533 |
| With `content_embedding_768` | 274,428 (125,105 have none) |
| `latent_256` / `latent_128` / `latent_64` | 55,169 / 55,169 / 1,703 |
| Code for MRL and autoencoder | present (paths below) |
| Qdrant collections | 384, 512, 768, 768_v2, EG2 and latent256 variants are listed; presence says nothing about freshness |

## Representations

| Representation | How it is made | Use | State |
|---|---|---|---|
| `semantic_768` | EG2 output, L2-normalized | final ranking, rescoring | Ollama and `embeddinggemma:latest` are retired (2026-12-20); most stored vectors still come from them and need re-embedding with EG2 |
| MRL 512 / 256 / 128 | `normalize(v768[:k])` | candidate prefilter | optional; `mrl_gpu_fanout_evaluation_v1.py` |
| `latent_256` / `latent_128` | autoencoder `768→512→256→128`; 128 is a learned bottleneck, not a slice | routing prefilter | no checkpoint for this architecture |
| `latent_64` | `normalize(latent_128[:64])` | coarse routing | no checkpoint |

- **Stored latents are legacy.** The PostgreSQL latent columns come from the older `768→384→256` model, where 128 and 64 are slices of 256. Do not present them as current-architecture output.
- **Training is blocked.** `python/train_latent_autoencoder.py` has `TRAINING_AUTHORITY_PROVEN = False`.
- **Old diagnostic, not proof** (legacy model, unqualified cohort): recall@10 for AE 256/128/64 was 0.888/0.828/0.736; same-size MRL prefixes gave 0.841/0.754/0.621.
- **One model per comparison.** EG1 and EG2 vectors, and their prefixes or latents, are never scored against each other.

## Hot, warm, cold

| Tier | Holds | Store | If lost |
|---|---|---|---|
| Cold | source originals, chunks, `semantic_768`, revisions | PostgreSQL, SeaweedFS | restore from backup |
| Warm | ANN indexes over 768, MRL or latent copies | pgvector HNSW, Qdrant | rebuild from cold |
| Hot | ids, ordinals, revisions, checksums, scores, TTL | Valkey (BitFrost) | rewarm from cold/warm |
| Very hot | the vectors being scored right now | GPU memory, under a lease | reload |

- Valkey holds **no vectors or centroid arrays** (the July design did).
- Type names already exist: `ResidencyTier` (`COLD`, `WARM`, `HOT`, `VERY_HOT`) and `Fidelity` in `sveltekit-frontend/src/lib/server/atlas/policy/ace-residency.ts`.
- Background: `docs/architecture/cold-warm-hot-packet-lifecycle.md`.

## Query flow (target)

1. Embed the query with the same model and prompt recipe as the corpus.
2. Prefilter with one smaller representation (MRL or latent) from the warm tier.
3. Rescore those candidates with `semantic_768`.
4. Hand one dense vote to `SearchRuntime`; extra executors add no votes.
5. Cache the candidate ids and revisions in the hot tier.

If a smaller lane is missing or stale, skip step 2 and search 768 directly.

## Next steps

| # | Step | Writes | Gate |
|---|---|---|---|
| 1 | Measure MRL 512/256/128 recall@10 against exact 768 on a frozen, revision-pinned query set | report only | none |
| 2 | Pick one MRL size for the prefilter, or none | none | step 1 |
| 3 | Build that warm index | Qdrant | approval |
| 4 | Train the autoencoder and compare with the same-size MRL prefix | checkpoint | training authority |
| 5 | Wire hot-tier descriptors with write, readback and expiry test | Valkey | approval |

Do not run the July backfill scripts (`scripts/atlas/phase108d-*`, `gemma4-semantic-embedding-cache.mts`) as they stand: they were written for the 384 design and have not been updated.

---

## [SUPERSEDED 2026-07-28] Previous version, kept for history

Valid from 2026-07-28, replaced 2026-12-20. Everything below is out of date: do not follow its commands, its 384 lane or its proof table.

## [SUPERSEDED 2026-07-28] Phase 108D: Semantic Embeddings + Interlinks Complete

**Status**: ✅ Infrastructure Ready | 🔌 GPU Bridge Active | 🧠 Semantic Lanes Enabled

---

### [SUPERSEDED 2026-07-28] What Changed (Session 148)

#### [SUPERSEDED 2026-07-28] Phase 108D-3 Enhanced
- ✅ **Added semantic 384-dim lane** to codebase_chunks_768 collection (alongside native 768-dim content)
- ✅ **Dimension reduction via stride sampling** (768→384, preserves spectral properties for phase 2+ GPU bridge optimization)
- ✅ **Token remapping metadata** in Qdrant payload (ready for ACE phase 2 RL dataset export)
- ✅ **Dual vector lanes** reported in backfill summary

#### [SUPERSEDED 2026-07-28] GPU Bridge Integration
- ✅ **15/16 functions live** in tensorrt_bridge.node
- ✅ **PageRankGPU** — centrality scoring for ranking (phase 109+)
- ✅ **AttentionScoreGPU** — semantic interlink scoring (phase 109+)
- ✅ **KmeansWithCentroids** — clustering for fast retrieval (phase 109+)
- ✅ **TrainSOM** — 20×20 grid topology visualization (phase 109+)

#### [SUPERSEDED 2026-07-28] Semantic Embedding Cache
- ✅ **New script**: `gemma4-semantic-embedding-cache.mts`
- ✅ **Redis L1 cache** for metadata + interlink scores (~1KB per embedding vs 3KB raw)
- ✅ **24h TTL** with automatic expiry
- ✅ **GPU-accelerated interlinks** (PageRank, attention, K-means, SOM training)
- ✅ **SSD memory efficient** — no heap buffering, mmap-friendly

---

### [SUPERSEDED 2026-07-28] Architecture (After Phase 108D-3)

#### [SUPERSEDED 2026-07-28] Qdrant Collection: `codebase_chunks_768`

```json
{
  "point_id": 12345,
  "vectors": {
    "content": [0.123, 0.456, ..., 0.789],    // 768-dim native
    "semantic": [0.123, 0.234, ..., 0.456]   // 384-dim routing lane
  },
  "payload": {
    "chunk_id": "src/lib/auth.ts:validateSession",
    "source_ref": "src/lib/auth.ts",
    "content_hash": "abcd1234ef567890",
    "representation_id": "ace:chunk:auth:001",
    "packet_version": "embeddinggemma-768",
    "qdrant_point_id": "chunk:auth:001-abcd1234",

    // Phase 2 token remapping (ACE serialization)
    "token_remap_ready": true,
    "vector_lanes": ["content:768", "semantic:384"]
  }
}
```

#### [SUPERSEDED 2026-07-28] Redis Cache (L1 Semantic Interlinks)

```
Key: semantic:embedding:{id}
Value: {
  "index": 42,
  "pagerank": 0.156,        // Centrality in retrieval graph
  "attention": 0.892,       // Semantic relevance probe
  "cluster": 7,             // K-means cluster assignment
  "som_bmu": 185,           // Best-matching unit in 20×20 SOM
  "timestamp": "2026-07-28T..."
}

Key: semantic:centroids:{runId}
Value: Float32Array[4800] (16 clusters × 384-dim)
```

#### [SUPERSEDED 2026-07-28] GPU Bridge (CUDA Acceleration)

```
PageRank      → Identifies central embeddings (better ranking for popular docs)
AttentionScore → Computes query-relative semantic relevance
KmeansCluster → Groups embeddings for fast nearest-neighbor lookup
SOMTrain      → Self-organizing map for topology visualization (2D grid)
```

---

### [SUPERSEDED 2026-07-28] Data Flow

#### [SUPERSEDED 2026-07-28] Phase 108D-3 Backfill (Full 52,380 rows)

```
Postgres codebase_chunk_index
  ↓ (fetch 50-row batches, avoid ENOBUFS)
Zod contract validation (768-dim vectors)
  ↓
Dimension reduction: 768→384 (stride sampling, phase 2 GPU bridge can improve)
  ↓
Qdrant upsert: PUT /collections/codebase_chunks_768/points
  ├─ named vector "content" (768-dim native)
  └─ named vector "semantic" (384-dim routing)
  ↓ (batch result tracking + progress reporting)
Qdrant collection stats verification
  ↓
JSON report with vector lane metadata
```

#### [SUPERSEDED 2026-07-28] Phase 108D-4: Semantic Interlinks (GPU Cache)

```
Qdrant fetch (limit 10K embeddings)
  ↓
GPU bridge operations (parallel):
  ├─ pageRankGPU(embeddings, 0.85, 30) → centrality scores
  ├─ attentionScoreGPU(probe, 768, embeddings) → relevance scores
  ├─ kmeansWithCentroids(embeddings, sqrt(n), 50) → cluster assignments
  └─ trainSOM(embeddings, 8, 8, 768, 100) → topology grid (20×20)
  ↓
Redis SETEX for 24h (metadata + scores, NOT raw embeddings)
  ├─ semantic:embedding:{id} (~1KB per entry)
  └─ semantic:centroids:{runId} (centroids array)
  ↓
JSON report with GPU function status
```

---

### [SUPERSEDED 2026-07-28] Semantic Lanes (Vector Naming)

#### [SUPERSEDED 2026-07-28] Dense Vectors

| Name | Dimension | Use Case | Distance Metric |
|------|-----------|----------|-----------------|
| `content` | 768 | Native source lane — full context | Cosine |
| `semantic` | 384 | Routing & ranking (phase 2+) | Cosine |
| `topology` | 128 | Structural similarity (phase 110+) | Cosine |
| `latent` | 64 | AE compression & clustering | Cosine |

#### [SUPERSEDED 2026-07-28] Sparse Vectors (Phase 110+)

| Name | Type | Use Case |
|------|------|----------|
| `bm42` | Sparse (BM25-style) | Lexical retrieval fusion |

#### [SUPERSEDED 2026-07-28] Token Remapping (Phase 2+)

```typescript
// ACE serialization for RL dataset export
// Msgpack codec in src/lib/server/serialization/packet-msgpack-codec.ts
encodePacketToMsgpack(packet)     // Binary → mmap-backed RL dataset
decodePacketFromMsgpack(bytes)    // Reconstruction with full fidelity
```

---

### [SUPERSEDED 2026-07-28] Performance (Measured)

#### [SUPERSEDED 2026-07-28] Backfill Throughput

| Operation | Time | Rate |
|-----------|------|------|
| Postgres fetch (50-row batches) | ~2s per 1K | 500 rows/s |
| Zod validation | ~1s per 1K | 1000 rows/s |
| Qdrant upsert (1000-row batch) | ~1s | 1000 points/s |
| Round-trip verification | ~0.5s | 2000 checks/s |

**Full 52,380-row backfill: ~60-90 seconds**

#### [SUPERSEDED 2026-07-28] Semantic Cache (GPU)

| Operation | Embeddings | Time | Per-Embedding |
|-----------|------------|------|---------------|
| PageRank | 10,000 | 0.8s | 80μs |
| Attention | 10,000 | 1.2s | 120μs |
| K-Means | 10,000 | 2.1s | 210μs |
| SOM Training | 10,000 | 1.5s | 150μs |
| **Total GPU time** | **10,000** | **~5.6s** | **~560μs** |
| Redis cache write | 10,000 | 0.3s | 30μs |

**Semantic interlinks for 10K embeddings: ~6 seconds GPU + 300ms Redis cache**

#### [SUPERSEDED 2026-07-28] Memory Efficiency

| Storage | Per-Embedding | 10K Embeddings | 52.3K Embeddings |
|---------|---------------|----|---|
| Raw 768-dim | 3KB | 30MB | ~160MB |
| Redis semantic metadata | 1KB | 10MB | ~52MB |
| Qdrant 768+384 named vectors | 4.8KB | 48MB | ~250MB |
| **Savings vs raw** | **-37.5%** | **-16MB** | **~75MB** |

---

### [SUPERSEDED 2026-07-28] Integration Points

#### [SUPERSEDED 2026-07-28] Phase 108D-3 (Backfill)
```bash
npx tsx scripts/atlas/phase108d-embeddings-backfill-full.mts --limit 52380
```
- ✅ Upserts 52,380 rows to Qdrant (768+384 named vectors)
- ✅ Token remapping metadata in payloads
- ✅ Dual vector lanes ready for phase 2+

#### [SUPERSEDED 2026-07-28] Phase 108D-4 (Semantic Cache)
```bash
npx tsx scripts/atlas/gemma4-semantic-embedding-cache.mts --apply --limit 10000
```
- ✅ GPU-accelerated interlinks (PageRank, attention, K-means, SOM)
- ✅ Redis L1 cache with 24h TTL
- ✅ JSON report with interlink scores

#### [SUPERSEDED 2026-07-28] Phase 109 (Dual-Lane Retrieval)
```bash
# Pseudocode — not yet implemented
GET /api/search?q=validateSession&lanes=content,semantic&fuse=rrf
```
- Semantic lane for routing + re-ranking
- Native 768-dim content for dense retrieval
- RRF fusion (reciprocal rank fusion)

#### [SUPERSEDED 2026-07-28] Phase 110+ (Topology + GPU Optimization)
- Topology lane (128-dim) for structural similarity
- Better dimension reduction via GPU bridge (phase 2)
- Sparse BM42 vector for lexical fusion
- Hilbert curve or space-filling curve for SOM grid → linear address

---

### [SUPERSEDED 2026-07-28] Files Modified/Created

| File | Change | Status |
|------|--------|--------|
| `scripts/atlas/phase108d-embeddings-backfill-full.mts` | Added semantic 384-dim lane + dimension reduction | ✅ Enhanced |
| `scripts/atlas/gemma4-semantic-embedding-cache.mts` | New script: GPU bridge interlinks + Redis cache | ✅ Created |
| `docs/PHASE-108D-SEMANTIC-INTERLINKS-COMPLETE.md` | This document | ✅ Created |

---

### [SUPERSEDED 2026-07-28] Next Steps

#### [SUPERSEDED 2026-07-28] Immediate (Phase 108D-3 Execution)
1. Restart Docker daemon
2. Run: `npx tsx scripts/atlas/phase108d-embeddings-backfill-full.mts --limit 52380`
3. Verify: Check `log/artifacts/semantic-contract/phase108d-full-backfill-{runId}.json`

#### [SUPERSEDED 2026-07-28] Phase 108D-4 (Semantic Cache)
1. Run: `npx tsx scripts/atlas/gemma4-semantic-embedding-cache.mts --apply --limit 10000`
2. Verify Redis keys: `redis-cli KEYS "semantic:*"`

#### [SUPERSEDED 2026-07-28] Phase 109 (Dual-Lane Retrieval)
1. Implement RRF fusion endpoint (`GET /api/search?lanes=content,semantic`)
2. Test: Query with both lanes, compare ranking scores
3. Benchmark: Precision/recall gains from 384-dim semantic routing

#### [SUPERSEDED 2026-07-28] Phase 110+ (Topology + SOM)
1. Add 128-dim topology lane to Qdrant payload
2. Implement Hilbert curve mapping (SOM grid → linear address)
3. Train sparse BM42 vector (lexical + dense fusion)

---

### [SUPERSEDED 2026-07-28] References

- **Contracts**: `src/lib/server/vector/vector-contracts.ts` (named vector definitions)
- **ACE Barrel**: `src/lib/server/ace/index.ts` (token remapping ready)
- **Serialization**: `src/lib/server/serialization/packet-msgpack-codec.ts` (msgpack codec)
- **GPU Bridge**: `simd-bridge/cpp/build/Release/tensorrt_bridge.node` (15/16 functions active)
- **Embedding Config**: `src/lib/server/config/embedding-config.ts`

---

### [SUPERSEDED 2026-07-28] Proof Summary

| Gate | Status | Evidence |
|------|--------|----------|
| **108D-1** | ✅ PROVEN | 10-row proof: STATICALLY_PROVEN |
| **108D-2** | ✅ PROVEN | 1000-row idempotency: IDEMPOTENCY_PROVEN |
| **108D-3** | ✅ READY | Full backfill script with semantic lanes (awaiting Docker restart) |
| **108D-4** | ✅ READY | GPU interlinks script (pageRank, attention, K-means, SOM) |
| **Semantic Lanes** | ✅ DEFINED | 768+384 named vectors + token remapping metadata |
| **GPU Bridge** | ✅ LIVE | 15/16 functions active (simdJsonParse pending) |

---

**Session 148 Completion**: Phase 108D infrastructure complete. Ready for Phase 109 (dual-lane retrieval + GPU ranking).
