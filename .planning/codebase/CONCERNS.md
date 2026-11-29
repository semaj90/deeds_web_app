# Codebase Concerns

**Analysis Date:** 2026-11-28

## Tech Debt

**Duplicate NES LUT palette owners:**
- Issue: Two palettes disagree on `nes_hex` for 8 of 10 domains; router adds `svelte5_runes` (0x2A) absent from palette
- Files: `scripts/atlas/lib/domain-taxonomy-nes-lut-batch-gemm-v1.mjs` (candidate canonical), `python/parent_atlas_learning/ace_compiler.py` (`NES_LUT_PALETTES`), `python/atlas_compute/ast_chunk_routing_helpers.py`
- Impact: ACE context colors/routing diverge from `atlas_nes_lut_v1`
- Fix approach: Make `ace_compiler.py` import or generate from the `.mjs` palette; record divergence until decided

**`scripts/atlas/` vs `packages/*` split ownership:**
- Issue: Mid-migration; either side may hold the newer copy
- Files: `scripts/atlas/`, `packages/parent-atlas/src/core/`, `packages/atlas-core/src/`
- Impact: Silent divergence, second contract owners
- Fix approach: Diff + `git log -1` both sides before editing; track mirrors in owning `openspec/changes/*/tasks.md`

**Multiple graph-algorithm / reranker owners:**
- Issue: Several PageRank owners; Neo4j GDS feeds authority table while NetworkX↔cuGraph is the trusted parity path; `topology/pagerank-contract.ts` duplicates the version constant from `graph-contract.ts`
- Files: `sveltekit-frontend/src/lib/server/graph/graph-analysis-runner.ts`, `scripts/atlas/promote-pagerank-authority-from-neo4j.mjs`, `python/atlas_graph_runtime/networkx_executor.py`
- Fix approach: Run `npm run atlas:audit:ownership`; extend `docs/architecture/runtime-ownership-registry.json` canonical owner only

**Misnamed lanes / stale labels:**
- `Bm25Lane` (`'bm25'` in `search-lanes.ts`) is pg_trgm similarity, not BM25; string is a live routing key in `cognitive-router.ts`
- `routes/api/llm/gemma4-chat-clean/+server.ts`, `src/lib/server/ai/gemma4-tool-controller.ts` names do not reflect served model
- Fix approach: Add aliases before rename; never blanket-rename

**Drizzle schema drift:**
- Issue: (corrected 2026-11-29: `schema-postgres.ts` has no `uuid('user_id')` declaration, and had none at map commit `f368491acd4`) manual `drizzle/manual/*.sql` not in journal; `codebase_chunk_index.domain_id` column appeared without a migration (partial backfill)
- Files: `sveltekit-frontend/src/lib/server/db/schema-postgres.ts`, `sveltekit-frontend/drizzle.config.ts`, `sveltekit-frontend/drizzle/manual/`
- Fix approach: `drizzle-kit introspect`; never `push`; review generated SQL for DROP/CREATE collisions

**Legacy Headroom LangGraph bridge:**
- Issue: Character budgets, arbitrary JSON truncation, runtime `ensureSchema()` table creation
- Files: `sveltekit-frontend/src/mcp/langgraph-bridge.ts`
- Fix approach: `HEADROOM-V2-01` (UTF-8 byte budgets, pinned identity refs, fail closed)

**Large OpenSpec backlog:**
- Issue: 141 change directories under `openspec/changes/`, many with open tasks and stale checkboxes
- Fix approach: Use `docs/reports/openspec-workboard-v1.json` / openspec-quickhit skill; close smallest first

## Known Bugs

**Type-check errors in scene layout module:**
- Symptoms: 5 errors from `npx svelte-check-native --workspace .`
- Files: `sveltekit-frontend/src/lib/server/atlas/scenes/scene-layout-seaweedfs-v1.ts`
- Trigger: `npm run check` (authoritative gate; `check:fast` has hidden errors before)
- Workaround: None; fix before merging

**gRPC port 50055 collision:**
- Symptoms: CHR97 agent and go-search-service both default to 50055
- Files: `sveltekit-frontend/src/lib/server/grpc/chr97-agent-client.ts`, `sveltekit-frontend/src/lib/server/grpc/retrieval-client.ts`
- Workaround: HTTP `:8100`/`:8096` path; gRPC disabled by default (`*_GRPC_ENABLED=false`)
- Related: `grpc/generation-client.ts` has zero consumers (corrected 2026-11-29: `GRAPH_ML_GRPC_URL` is in `env.server.ts`)

**cuVS soft KMeans failure (resolved before the map commit):**
- Files: `python/atlas_compute/cluster_softmax.py`
- Status: `_as_cupy_array` already wraps the `pairwise_distance` result. Source check only; no GPU run on 2026-11-29

**Port 8098 default conflict:**
- Files: `atlas_rapids_sidecar_graph.py` defaults to 8098 held by Docker `atlas-gpu-8098`; use `ATLAS_RAPIDS_SIDECAR_PORT`

**`packet-key-builder.ts::computePacketKey()` mismatch throw:**
- Symptoms: Node-scoped 64-hex algorithm differs from dominant `packet:<12hex>` scheme; latent mismatch throw with 4 live callers
- Files: `sveltekit-frontend/src/lib/server/**/packet-key-builder.ts`
- Workaround: `atlas_packet_identity_aliases` + `resolveCanonicalPacketKey()`

## Security Considerations

**Unauthenticated / unvalidated API routes (G4/G5):**
- Risk: Unbounded local-LLM cost and unvalidated mutations
- Files: `src/routes/api/ai/emotion`, `api/batch-summary/jobs`, `api/retrieval/dual-lane`, `api/telemetry/implementation-clusters`, `api/phase102/retrieval-pipeline`, `api/trpc/[...procedure]` (needs router-level check); 19 authenticated routes lack Zod on mutating methods (e.g. `api/evidence/analyze`, `api/files/[id]`, `api/codebase-index/*`, `api/phase89/*`, `api/wiki/watch`)
- Current mitigation: Non-public `/api/` paths require sign-in via `api-route-access.ts`; `DEV_BYPASS_AUTH` active in dev
- Recommendations: Single production-hardening pass with tests; re-verify each route first (`api/metrics/*` is public)

**`gemma4-chat-clean` proxy (listed gap resolved before the map commit):**
- Files: `sveltekit-frontend/src/routes/api/llm/gemma4-chat-clean/+server.ts`
- Status: Calls `requireUserOrService` and defines a bounded Zod body schema. Source check only; not exercised live

**SSE ownership:**
- Status: `sveltekit-frontend/src/routes/api/sse/[id]/+server.ts` now filters `chatMetadata` by `userId = actorId` (line ~99); verify other `api/sse/*` routes follow the same pattern

**MCP `ops.*` lifecycle tools:**
- Risk: Model-driven service restarts
- Files: `sveltekit-frontend/src/mcp/trace-mcp-server.ts` (`requireToken` → `verifyMcpOperatorToken`)
- Current mitigation: Fails closed when `TRACE_MCP_OPERATOR_TOKEN` unconfigured
- Recommendations: Keep lifecycle human-only until `OPS-LIFECYCLE-AUTH-01` proven; never expose generic shell/Docker tools

**A2A/permission fixes (committed in `a0069da1c0d`, before the map commit):**
- Files: `src/routes/api/agent/rpc`, `src/lib/agent/tool-permissions.ts`, `src/routes/api/agent/rpc-access.spec.ts`
- Risk: Not run live with `DEV_BYPASS_AUTH` off

**Placeholder vectors in seed scripts:**
- Risk: Silent pseudo-vectors (337 written previously)
- Files: `seed-tool-manifest-vectors.mjs`
- Recommendations: Fail closed; only `SEED_ALLOW_PSEUDO_VECTORS=1` for labeled fixtures

## Performance Bottlenecks

**`codebase_chunk_index` write amplification:**
- Problem: 48 indexes incl. 768 MB HNSW, 0.57% HOT updates, fillfactor 100
- Improvement path: Avoid per-row columns/batch updates; use side tables or views (`v_chunk_domain_resolved_v1`)

**Unfiltered string aggregates in Postgres:**
- Problem: `regexp_split_to_array` over summary text caused 30–60 s exports
- Improvement path: `codebase_chunk_index_stats` + partial indexes

**Sequential AST extraction:**
- Files: `scripts/atlas/lib/ast-grep-symbol-extraction.mjs`
- Improvement path: Bounded CPU worker pool (not GPU)

**VRAM contention (8 GiB RTX 3060 Ti):**
- Problem: `:8090` holds ~6.2–6.7 GiB; RAPIDS jobs require stopping it; WDDM `cudaMemGetInfo` overstates free VRAM
- Improvement path: Size from `nvidia-smi`; use VS Code prepare/restore tasks

**Golden-breadth query runner is sequential:**
- Improvement path: Bounded pool (≤4), per-server limit 1 for `npx` stdio MCP

## Fragile Areas

**`simd-bridge/cpp/binding.cc`:**
- Why fragile: `PcaProjectWrapper`/`Init` region corrupted by incremental edits before (2026-11-29: `git status` shows no `simd-bridge` changes)
- Safe modification: Restore region from git (`0abba595f3`) rather than patching; build with both MSVC and clang via `scripts/dev/clang-vs.bat`

**Svelte files from Phase 99 corruption:**
- Files: 83 `.svelte` files from commit `0a2bd98929` (clean at `fa8498dc4a`); `static/sw.js` had auto-fixer corruption
- Safe modification: Never rerun the Phase 99 tool; check `memory/corruption-patterns.md`

**Bits UI / compiler config:**
- Files: `svelte.config.js`, `src/types/bits-ui.d.ts` (ambient shadowing), `src/lib/config/svelte-compile-options.spec.ts`
- Why fragile: Global `componentApi: 4` breaks `onOpenChangeComplete`; restart Vite after changes

**Windows CLI entry guards:**
- Why fragile: `import.meta.url === \`file://${argv[1]}\`` never matches on Windows, silently skips `main()`
- Safe modification: Use `fileURLToPath(import.meta.url)` comparison

**Cross-directory relative paths:**
- Files: `build-domain-snapshot.mts`, `freeze-vector-snapshot-5k.mts`, `build-vector-index-lanes.mts`
- Why fragile: Relative config paths created a 327 MB duplicate DuckDB under `sveltekit-frontend/data/`

**Audit scripts overwrite tracked receipts:**
- Files: `scripts/atlas/verify-quantized-feature-block-cross-language.mjs` and other receipt writers under `docs/reports/`
- Safe modification: Archive to `docs/reports/archive/<date>-<slug>/` first; pass `--output`

**`$lib` alias resolution in standalone scripts:**
- Why fragile: `tsx` from repo root cannot resolve `$lib`; modules in `packages/atlas-core/src/` silently fall back to `[]`

## Scaling Limits

**Qdrant mirror is partial:**
- Current capacity: `codebase_chunks_768_v2` ~52,816 points; `codebase_chunks_768_turbo16` 41,000 vs 274,428 Postgres vectors
- Limit: 5,634 duplicate PG mappings; 15 duplicate targets in canary
- Scaling path: Multi-worker `?wait=false` projection (`scripts/atlas/project_pg18_to_qdrant_turbo16_v1.py`), CandidateOrdinal map, blue/green alias readback

**Summary coverage:**
- Current capacity: 40,306 of 274,465 chunks summarized (14.7%); revision-qualified summary queue empty (0 rows with `source_revision`)
- Limit: Summary-based ranking is biased
- Scaling path: Backfill after source_revision work (deferred until after Phase 20)

**Stale chunk index:**
- Newest `codebase_chunk_index` chunk ~2026-09-15; new code not indexed

**Disk:**
- C: near-full history; Docker `docker_data.vhdx` never auto-shrinks on Windows 10 (manual diskpart compact, Admin)

## Dependencies at Risk

**Ollama (embedding lane):**
- Risk: Phase-out intended, no replacement chosen (`:8097` Go service on CPU; EG-GGUF early)
- Impact: All `embeddinggemma:latest` callers
- Migration plan: Parity proof before cutover; do not remove until documented

**MinIO naming:**
- Risk: `MINIO_*` env vars and `minio-client.ts` remain; SeaweedFS mapped via `src/lib/server/env.server.ts`
- Migration plan: Explicit storage-contract rename to `S3_*`

**pg_search 0.25.1:**
- Risk: Unpromoted BM25 challenger; upgrade decision pending

**CUDA lanes:**
- Risk: LibTorch cu130 vs planned 13.2.2/cu132; RAPIDS 26.08 only supports 13.0–13.3
- Files: `scripts/startup/build-cuda-libtorch-on-startup.mjs`, `simd-bridge/cpp/build-x64-cuda/Release/tensorrt_bridge.node`

**ORT WASM binaries not in git:**
- Files: `sveltekit-frontend/static/ort/*.wasm` must be copied from `node_modules/onnxruntime-web/dist/`
- Legacy `gemma3_270m_onnx` only exists in stale `build/client/`, not `static/`

## Missing Critical Features

**source_revision / workspace_revision lineage:**
- Problem: 0 of vector rows carry source/workspace/representation revision; `workspaceRevision` v1 skips >5 MB/non-UTF-8 files
- Blocks: AE evaluation gate, summary queue, ACE admission (`NOT_SAFE_TO_PROJECT`, 6/11 predicates)

**ACE → BitFrost producer/caller:**
- Problem: No admitted producer binding `ContextManifest` + packet identity, writing BitFrost and reading back
- Blocks: `ACE-PRODUCER-TRACE-01` → `ACE-BITFROST-CALLER-01` → `ACE-BITFROST-CANARY-01`
- Files: `scripts/atlas/graphify-daily-ace-packet-step-v1.mjs` (`PACKET_COMPOSITION_NOT_WIRED`)

**ACE card bodies not tracked:**
- Problem: `.opencode/cards/` absent; June packet cannot be rebuilt (`scripts/ingest/compress-cards.mjs`)

**Reviewed classification gold set:**
- Problem: 49 revision-qualified rows vs floor 200 / 30 per class
- Files: `python/train_domain_classifier.py`, `docs/reports/domain-review-sheet-v1.html`

**Atlas graph projection via TRACE:**
- Problem: `find_feature`, `find_source_refs`, `build_agentic_rag_context` returned `UNRESOLVED`

**DB readiness wiring:**
- Files: `sveltekit-frontend/src/lib/server/db/readiness.ts` is imported by `/api/health/ready` and Playwright global-setup (corrected 2026-11-29). `start-all.ps1` wiring was not verified (DB-READY-WIRE-02)

## Test Coverage Gaps

**Route handlers:**
- What's not tested: Most `+server.ts` routes; stubs in `tests/routes/auto/` are `it.todo()` placeholders (`scripts/generate-route-test-stubs.mjs`)
- Risk: Auth/Zod regressions unnoticed
- Priority: High

**Evidence 3D viewer E2E:**
- Files: `tests/e2e/evidence-relief-actions-diagnostic.spec.ts` blocked by `localhost:5173` timeout; depth route lacks SHA-256 verification against `depth_sha256`; pins session-local
- Priority: Medium

**C++ packer parity:**
- What's not tested: C++ side of `simd-bridge/cpp/quantized_feature_block.h` only checked by ad hoc harness
- Priority: Medium

**GPU parity:**
- What's not tested: BF16/FP16 vs FP32 for `AtlasGemmaRankV1`; LibTorch APIs lack parity/latency proof (`LIBTORCH-PARITY-01`); Gemma4 ONNX export differs by 4.386
- Priority: Medium

**Files that were untracked at mapping time:**
- Status: The three sampled files (`qdrant_fallback_policy_test.go`, `rotate4d_avx512.cc`, `scene-dynamics-v1.ts`) were committed in `e2a217456b3`; the others listed originally were not rechecked
- Risk: The only GitHub workflow is `openwiki-update.yml`, so no tests run in CI
- Priority: High

---

*Concerns audit: 2026-11-28. Partial correction pass 2026-11-29: only entries marked above were rechecked; treat the rest as unverified leads.*
