<!-- refreshed: 2026-11-28 -->
# Architecture

**Analysis Date:** 2026-11-28

## System Overview

```text
┌───────────────────────────────────────────────────────────────────┐
│                Browser (Svelte 5 runes + Bits UI + UnoCSS)         │
│  pages `sveltekit-frontend/src/routes/(app)/*`  client AI          │
│  `src/lib/ai/` (ONNX/WebGPU)  3D viewers `src/lib/splat`,          │
│  `src/lib/courtroom`, `src/lib/reconstruction`                     │
└───────────────┬───────────────────────────────────────────────────┘
                │ fetch / tRPC / SSE
                ▼
┌───────────────────────────────────────────────────────────────────┐
│     SvelteKit server  `sveltekit-frontend/src/hooks.server.ts`     │
│  API routes `src/routes/api/*` (~158 dirs)   MCP `src/mcp/*`       │
│  Server libs `src/lib/server/*` (retrieval, ace, atlas, db, ...)   │
└──────┬──────────────┬───────────────┬──────────────┬──────────────┘
       │              │               │              │ HTTP/gRPC
       ▼              ▼               ▼              ▼
┌────────────┐ ┌────────────┐ ┌─────────────┐ ┌──────────────────────┐
│ PostgreSQL │ │ Valkey     │ │ Qdrant /    │ │ Go services          │
│ 18 + pgvec │ │ (BitFrost  │ │ Neo4j       │ │ `services/go-*`      │
│ TRUTH      │ │ cache)     │ │ mirrors     │ │ Python sidecars      │
│ `src/lib/  │ │ `src/lib/  │ │ `src/lib/   │ │ `python/*` (:8095)   │
│ server/db` │ │ server/    │ │ server/     │ │ llama-server :8090   │
│            │ │ redis.ts`  │ │ qdrant`     │ │ native `simd-bridge` │
└────────────┘ └────────────┘ └─────────────┘ └──────────────────────┘
       ▲
       │ offline/batch writers
┌───────────────────────────────────────────────────────────────────┐
│ `scripts/atlas/*` (~3.4k scripts) + `packages/*` (library mirror)  │
└───────────────────────────────────────────────────────────────────┘
```

## Component Responsibilities

| Component | Responsibility | File |
|-----------|----------------|------|
| Request hooks | Auth, readiness checks, warmups, error handling | `sveltekit-frontend/src/hooks.server.ts` (`handle` line 707, `handleError` line 1022) |
| DB client | Drizzle/Postgres canonical access | `sveltekit-frontend/src/lib/server/db/client.ts`, `schema-postgres.ts` |
| SearchRuntime | Single retrieval fusion owner (RRF) | `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts` |
| Retrieval orchestrator | ANN entry boundary | `src/lib/server/retrieval/orchestrator.ts`, `src/lib/server/search/qdrant-search.ts` |
| ACE context | Context assembly for synthesis | `src/lib/server/ace/`, `context-assembler.ts` |
| Env config | Service URLs (no hardcoded localhost) | `sveltekit-frontend/src/lib/server/env.server.ts` |
| TRACE MCP | Typed agent tools (:8788) | `sveltekit-frontend/src/mcp/trace-mcp-server.ts` |
| Go Retrieval | Read-only search executor (:8100) | `services/go-retrieval-service/main.go` |
| NLP sidecar | Tree-sitter/ast-grep/NLP observations (:8095) | `python/miniforge_nlp_sidecar_v2.py` |
| Vision workers | YOLOX / SAM2 / Depth Anything | `python/atlas_yolox_nano_v1.py`, `python/atlas_sam2_silhouette_runner_v1.py`, `python/atlas_depth_anything_worker_v1.py` |
| Native addon | simdjson / LibTorch CUDA | `simd-bridge/cpp/binding.cc` → `tensorrt_bridge.node` |
| Ownership registry | Canonical owner per capability | `docs/architecture/runtime-ownership-registry.json` |

## Pattern Overview

**Overall:** SvelteKit monolith with canonical-store + derived-mirror data architecture, plus out-of-process sidecars.

**Key Characteristics:**
- PostgreSQL is truth; Qdrant, Valkey (BitFrost), Neo4j, DuckDB are rebuildable projections.
- One canonical runtime owner per capability (enforced by `npm run atlas:audit:ownership`, `scripts/atlas/audit-runtime-ownership.mjs`).
- Proposal vs admission separation: classifiers/LLMs/NLP propose; deterministic gates admit; statuses are evidence-based (`CREATED`/`WIRED`/`DRY_RUN_PROVEN`/`APPLY_PROVEN`).
- Versioned contract files (`*-v1.ts`, `*-v2.ts`) with co-located `*.spec.ts`.

## Layers

**Presentation:**
- Purpose: UI pages and components
- Location: `sveltekit-frontend/src/routes/(app)/`, `src/lib/components/`
- Contains: `+page.svelte`, `+page.server.ts`, Svelte 5 components
- Depends on: API routes, `src/lib/stores/`, `src/lib/machines/` (XState)
- Used by: browser

**API:**
- Purpose: HTTP endpoints, Zod-validated
- Location: `sveltekit-frontend/src/routes/api/`
- Depends on: `src/lib/server/*`
- Used by: browser, OpenAI facade clients (`src/routes/api/v1/`), agents

**Server domain libraries:**
- Purpose: retrieval, ACE, atlas identity, evidence, reconstruction, LLM calls
- Location: `sveltekit-frontend/src/lib/server/`
- Depends on: db, redis, qdrant, grpc clients (`src/lib/server/grpc/`)

**Canonical contracts (library):**
- Location: `packages/atlas-core/src/`, `packages/parent-atlas/src/core/`
- Rule: check here first before creating a contract; new work lands in `scripts/atlas/` first, mirrored to packages after validation.

**Batch/offline:**
- Location: `scripts/atlas/`, `python/`
- Writes Postgres first, then mirrors.

## Data Flow

### Primary Request Path (retrieval → synthesis)

1. Request enters `handle` (`sveltekit-frontend/src/hooks.server.ts:707`)
2. API route (e.g. `src/routes/api/retrieval/search-unified/`) validates with Zod
3. `SearchRuntime` (`src/lib/server/retrieval/search-runtime.ts`) fans out lanes: pgvector HNSW, FTS, Go Retrieval (`go-retrieval-orchestrator.ts`), Qdrant mirror
4. Candidates hydrated back to Postgres (`src/lib/server/search/hydrate-canonical-candidates.ts`)
5. ACE ContextManifest assembled (`src/lib/server/ace/`)
6. llama-server `:8090` streamed synthesis (`stream: true`)

### Canonical write flow

1. Validate (`packet_key`, `source_ref`, `feature_id` required)
2. Write Postgres (`atlas_packets` / `codebase_chunk_index`)
3. Invalidate Valkey keys
4. Emit RabbitMQ/events (`src/lib/server/rabbitmq.ts`)
5. Rebuild mirrors (Qdrant/Neo4j) from Postgres

### Crime-scene reconstruction

1. Evidence upload → SeaweedFS + Postgres (`src/lib/server/evidence/`)
2. Python vision workers (YOLOX/SAM2/Depth) produce detections/depth
3. Scene contracts in `src/lib/reconstruction/` (`scene-*-v1.ts`), server persistence `src/lib/server/scene-document-revisions-v1.ts`, `src/lib/server/reconstruction/`
4. Rendering: Three.js (`src/lib/splat/`), Babylon courtroom (`src/lib/courtroom/`)

**State Management:**
- Client: Svelte 5 `$state` in `.svelte.ts` classes (`src/lib/stores/`), XState v5 (`src/lib/machines/`)
- Server per-request: `event.locals`; no global `$state` on server

## Key Abstractions

**SearchBackend<T>:** swappable ANN backends — `src/lib/server/search/` (`codebase-ann-backend.ts`, `create-codebase-search-backend.ts`)
**CandidateOrdinal / ContextManifest:** fusion and admission identities — `src/lib/server/atlas/`, `packages/atlas-core/src/`
**Packet identity:** `packet_key` + `source_ref` + `sourceRevision` — `src/lib/server/identity/`
**Versioned contracts:** `*-v1.ts` pure modules with specs — e.g. `src/lib/reconstruction/scene-object-contract-v1.ts`

## Entry Points

**SvelteKit app:** `sveltekit-frontend/src/hooks.server.ts`, `src/routes/+layout.svelte` — `npm run dev`
**TRACE MCP:** `sveltekit-frontend/src/mcp/trace-mcp-server.ts` (:8788)
**Go services:** `services/go-retrieval-service/main.go` (:8100/:50053), `services/go-embedding-service/` (:8097)
**Python sidecars:** `python/miniforge_nlp_sidecar_v2.py` (:8095), `docker/` compose stacks
**Batch CLIs:** `scripts/atlas/*.mjs|.mts` via `npm run atlas:*`

## Architectural Constraints

- **Threading:** Node event loop; CPU parallelism via bounded worker pools (`simd-bridge/worker-pool.cjs`, `src/workers/`); GPU only for tensor work.
- **Global state:** `src/lib/server/redis.ts` (`getRedis()`), db client singleton `src/lib/server/db/client.ts`.
- **Module aliases:** `$lib` resolves only inside `sveltekit-frontend/`; scripts using it must run from that directory.
- **VRAM:** 8 GiB card shared with llama-server `:8090`.
- **Lifecycle:** no MCP tool may stop/start datastores.

## Anti-Patterns

### Mirror as truth
**What happens:** answering from Qdrant payloads or Redis.
**Why it's wrong:** mirrors are partial/stale.
**Do this instead:** hydrate via `src/lib/server/search/hydrate-canonical-candidates.ts`.

### Second peer owner
**What happens:** new reranker/retrieval lane/cache beside an existing one (e.g. multiple orchestrators in `src/lib/server/retrieval/`).
**Why it's wrong:** duplicate fusion votes and divergence.
**Do this instead:** extend the `CANONICAL_OWNER` listed in `docs/architecture/runtime-ownership-registry.json`.

### Direct Qdrant client use
**Do this instead:** go through `src/lib/server/retrieval/orchestrator.ts` / `search/qdrant-search.ts`.

## Error Handling

**Strategy:** graceful degradation.

**Patterns:**
- GET routes return same JSON shape with empty defaults on failure (200).
- Page loads use `safe()` + `loadError` instead of `throw error(500)`.
- Batch scripts fail closed (no placeholder vectors; explicit null steps).

## Cross-Cutting Concerns

**Logging:** `src/lib/server/logger.ts`, `production-logger.ts`
**Validation:** Zod on every `request.json()`; Superforms v2 for forms
**Authentication:** Lucia (`src/lib/server/lucia.ts`, `auth/`); route access in `api-route-access.ts`; `DEV_BYPASS_AUTH` in dev

---

*Architecture analysis: 2026-11-28*
