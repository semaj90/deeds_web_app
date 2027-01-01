# AGENTS.md — Deeds Web App

For contextual chat, SvelteKit RPC, gRPC, Caddy and native prefill work, start with the [shared Codex and Claude Code handoff](openspec/changes/parent-atlas-contextual-chat-prefill-routing/handoff.md) and [CHAT task dependencies](openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md). The 2026-12-23 plan records open work. Recheck current grants, revisions and runtime evidence before claiming delivery.

> **Active chat/synthesis model (operator-confirmed 2026-12-13):** use Ornith 1.5 9B on llama-server `:8090`; the operator reports it was working previously. Current process identity still requires a live `GET :8090/props` readback. The 2026-11-16 Gemma 4 entry is historical. This is the synthesis model, not the EmbeddingGemma 2 embedding owner.


> Legal-AI platform: SvelteKit 2 + Svelte 5 (runes) + Bits UI v2 + Drizzle + pgvector + Qdrant + Redis + Ollama + LibTorch GPU.

## Response rules

- Answer directly and concisely. Do not plan aloud before answering.
- For short/simple inputs, respond immediately — do not run audits or checklists unless explicitly asked.
- Use `rg` (ripgrep) to search before opening files. Never load an entire `.md` into context.

## Search first — never read whole files

Before opening any file, search with `rg` (ripgrep):
```bash
rg -l "keyword"                    # find files containing keyword
rg "keyword" src/ --type ts        # search TypeScript files
rg --no-ignore "keyword"           # include gitignored files (NES/CHROM packets)
```
Only `Read` a file if `rg` confirms it contains what you need. Never load an entire `.md` into context to find one fact.

## Critical constraints

- Svelte 5 runes only: no `export let`, `$:`, `on:click`, or `<slot>`; use `$state`, `$derived`, `$props`, `onclick`, and snippets.
- Bits UI uses namespace imports from `bits-ui`; prefer the `child` snippet pattern.
- Drizzle server code: `$lib/server/db/client`, keep `.js` import extensions, use `migrate` not `drizzle-kit push` on live data.
- GET API routes must return stable JSON shape even on failure (same top-level keys, empty defaults).
- Zod-validate every `request.json()` payload.
- Use `env.server.ts` for service URLs; do not hardcode `localhost` in app code.
- **Port 8888**: Reserved for SeaweedFS Filer. Do NOT bind SearXNG to 8888; use 8889.
- **No hidden thoughts**: Do not persist `hiddenThoughts`, `chainOfThought`, `kv_cache`, or `tensor` to any store.
- **Archive, never delete**: See Parent Atlas section above for archival rules

## OpenCode Skill Contract (Mandatory Addendum)
Every skill/subagent must conclude its execution by providing these structured fields:
*   **`likely_cause`**: A one-sentence summary of the root cause or primary trigger for the task.
*   **`evidence`**: The specific data points, file paths, or concepts that informed the solution (e.g., `src/lib/foo.ts`, "User requested feature X").
*   **`patch_targets`**: A list of relative file paths that were modified or should be reviewed for changes.
*   **`safe_next_command`**: The recommended, non-destructive command to run next (e.g., a dry-run audit).
*   **`smoke_command`**: The final validation command to confirm the fix/feature works in a controlled environment.
*   **`report_path`**: A path where the detailed report of this skill's execution should be stored.
## 🧠 ACE/Atlas Context Editor Gate (Mandatory)

This gate is the canonical process for synthesizing a final, actionable context packet from raw retrieval hits. It ensures that the LLM receives a single, highly curated, and versioned source of truth, minimizing token waste and hallucination.

### The 5-Step Data Flow
1. **Raw Retrieval**: Initial search (e.g., `trace_kag_search`) returns raw, un-ranked hits.
2. **Filtering & Scoring**: Hits are filtered by relevance, authority, and recency, generating a preliminary score.
3. **Context Assembly**: The system uses `atlas-tools_build_agentic_rag_context` to select the top-K, most relevant chunks.
4. **Canonicalization**: The selected chunks are passed through a final scoring/reranking layer (e.g., `turbovec_turbovec_rank_chunks`) to determine the single best source of truth.
5. **Injection**: The final, compressed context is written to Redis (`ace:packet:{runId}`) for the current session's use.

### Required Data Structures
*   **`sourceRef`**: The primary identifier, linking the context to the source file/chunk.
*   **`ConceptID`**: The high-level topic or feature ID that anchors the context.
*   **`ConfidenceScore`**: A calculated score (0.0 to 1.0) representing the system's certainty in the provided context.
*   **`ContextBlob`**: The final, serialized, and token-budgeted context payload.

**Actionable Rule**: Never pass raw search results directly to the LLM. Always pass the result of the final, canonicalized context injection.

Example:
```yaml
likely_cause: The existing context building process lacked a centralized, versioned contract for defining new features and their associated data sources.
evidence: [intent:qdrant_payload_enrichment, file:scripts/atlas/build-implementation-intent-aliases.mjs]
patch_targets: ["src/lib/server/db/qdrant-sync.ts"]
safe_next_command: "npm run atlas:concept-evidence:backfill:dry"
smoke_command: "npm run atlas:concept-evidence:audit"
report_path: "docs/reports/atlas_context_build_run_{timestamp}.json"
do_not_do: ["src/lib/server/db/qdrant-sync.ts"]
```

## Repo map
- `sveltekit-frontend/` — main app root
- `services/` — standalone Go/Python services
- `docker/` — compose/runtime stacks
- `drizzle/` — migrations and schema assets
- `scripts/` — repo-level tooling
- `docs/` — architecture docs and reports

## Commands

```bash
cd sveltekit-frontend && npm ci
cd sveltekit-frontend && npm run dev
cd sveltekit-frontend && npm run check
cd sveltekit-frontend && npm run test:run
npm run audit:contracts          # full 8-layer audit
npm run audit:drizzle            # Drizzle ↔ Postgres drift
npm run services:health          # TCP health gate
```

## Redis / Valkey enabled mode (current)

```
ENGRAM_ONLY=false  REDIS_ENABLED=true  VALKEY_ENABLED=true  QDRANT_ENABLED=false
NEO4J_ENABLED=false  GRAPHIFY_STARTUP_ENABLED=false
```

Startup has Redis/Valkey cache on `:6379` enabled for transient ACE and RLM packet caching. Note (2026-12-25): live Docker Qdrant (`:6333`, healthy, `codebase_chunks_eg2_768_turbo8` = `135,287` pts) and Neo4j (`:7474/:7687`, `5.26.30`) are currently running even though these startup env defaults remain `false`.

## Gotchas

- User IDs are mixed across tables; check schema before querying.
- SeaweedFS is the primary S3 gateway; ignore MinIO stubs.
- UnoCSS is the styling baseline; do not assume default Tailwind classes exist.
- `drizzle/meta/` must contain only JSON snapshot/journal files — no `.md` or `.txt`.
- Sidecar migrations in `drizzle/` that are not in `_journal.json` must be listed in `drizzle/sidecar-migrations.json`.
- WSL2 GPU environments are separate: RAPIDS/cuVS work uses `/home/james/miniforge3/envs/atlas-rapids-cu13`; the optional cuTile challenger uses `/home/james/.venvs/atlas-cutile-cu132`. On the 8 GiB card, GPU jobs require idle `/slots` and the applicable free-VRAM threshold. `scripts/manage-llama-8090-vram.ps1 -Action status` is read-only; `-Action release` currently fails closed because this checkout has no ingress-drain plus supported graceful-shutdown control, and it does not stop a PID, issue a lease, or write a release receipt. Restore is separate and must follow the operator-authorized lifecycle procedure. See `CLAUDE.md` and `.agents/skills/llama-server-vram-manager/SKILL.md`. Never `taskkill /IM llama-server.exe`.
- Service lifecycle: the agent may restart TRACE (`:8788`) and `:8090` only through the documented procedure and only after every gate in `CLAUDE.md` § Production hardening passes (operator secret configured by the human, fake-token refusal, `/slots` idle precheck for `:8090`, port-scoped PID, receipt). Ollama, Docker and datastores stay human-only unless the human operator grants explicit permission in chat for a specific documented procedure. `requireToken` delegates to `verifyMcpOperatorToken`, which checks `TRACE_MCP_OPERATOR_TOKEN` and fails closed when unconfigured; this does not authorize lifecycle actions or prove the running process has a configured secret. Agents may add read-only status tools or write a request record for a human. Embedding seed/backfill scripts must fail closed (no placeholder/hash vectors); normalize `OLLAMA_HOST=0.0.0.0` to `127.0.0.1:11434`. Full rule: `CLAUDE.md` § Production hardening.
- Qdrant `v1.20.2` upgrade & volume preservation: `docker-compose.yml` and `docker/docker-compose.gpu.yml` pin `qdrant/qdrant:v1.20.2` with persistent named volumes `deeds_qdrant_production_data` (`/qdrant/storage`) and `deeds_qdrant_snapshots` (`/qdrant/snapshots`) plus HTTP `6333` / gRPC `6334`. Never run `docker compose down -v` or change the Compose project name (`deeds`) during upgrade. Before recreating `qdrant` (either by the human or by the agent when given explicit permission in chat), take a collection snapshot (`POST http://127.0.0.1:6333/collections/codebase_chunks_512/snapshots`), then run `docker compose -f docker-compose.yml pull qdrant` and `docker compose -f docker-compose.yml up -d --no-deps --force-recreate qdrant`, and verify `curl.exe -fsS http://127.0.0.1:6333/` and `/collections` point counts.
- Verified CPU/GPU/Binary Stack Baseline (2026-11-23): `:8095` (`miniforge-nlp-sidecar`, CPU-only, `oaklib 0.7.4`) mounts `../../python:/app/python:ro` with `ATLAS_OAKLIB_ONTOLOGY_ROOT=/workspace/.okf/ontologies`, `ATLAS_OAKLIB_ONTOLOGY_FILE=atlas-domain-and-language-terms-v1.obo`, and `/step1/pack-pfb1` (`PFB1` LSB0 bitset + 4-bit nibble packing). `services/go-retrieval-service` uses `github.com/qdrant/go-client v1.20.2` over client gRPC `:6334` and emits `query_stage_trace` on `/search/codebase`. Keep `EmbeddingGemma` `semantic_768` canonical in PG18, keep Qdrant `turbo16`/`turbo8` and `code` BM25 isolated until full-corpus Recall@10/P95 gates pass, and enforce `PFB1` (`104B` header, zeroed tail bits/high nibble), `ARPC` (`SHA-256`, no Base64), `assertPixelFilingAlignmentV1` (`256B` texture pitch / `16B` uniform alignment), and `SnapshotHandleV1`/`GpuResourceLifecycleV1` fence lifetimes. Archival rule remains in force: never delete Qdrant snapshots, canonical records, or source history; only remove verified unreferenced `.tmp/` scratch files after review.

## Parent Atlas verified retrieval and analysis fabric (2026-08-29)

The repository contains several analysis representations, but they share one authority order:

```text
source bytes / workspace revision
        ↓
8095 Tree-sitter CST + AST-grep structural observations
        ↓
canonical identity, source/content revisions, packet/chunk bindings
        ↓
PostgreSQL 18 canonical eligibility and evidence state
        ↓
PostgreSQL planner (FTS/GIN/B-tree/pgvector; AIO and bitmap scans are planner behavior)
        ↓
semantic_768 / EmbeddingGemma representation
        ↓
rebuildable projections: Qdrant, Go Retrieval, GPU/topology artifacts
        ↓
SearchRuntime lane normalization and single fusion owner
        ↓
ACE cards → ContextManifest → bounded agent/DAG execution
```

### Ownership rules

- **PostgreSQL 18** owns packet/chunk identity, source and workspace revisions, eligibility, evidence, feature metadata, FTS state, and canonical `content_embedding_768` rows.
- **PostgreSQL AIO/bitmap scans** are execution-plan optimizations. Do not create an application “AIO bitmap” abstraction or require a particular scan type for correctness; record `EXPLAIN (ANALYZE, BUFFERS, SETTINGS)` when performance is being evaluated.
- **8095** owns Tree-sitter CST/AST observations, AST-grep structural matches, bounded NLP/extraction observations, and exact source spans. It does not own CandidateOrdinal, canonical ontology promotion, or GPU execution.
- **Go Retrieval** is a read-only retrieval executor. It may query PostgreSQL, pgvector, Qdrant, cache, and the embedding service, and it may stream raw evidence/chunks. It must return revision/identity metadata and must not become the canonical writer or final RRF owner.
- **Qdrant** is a rebuildable retrieval projection. Qdrant point IDs are projection IDs; they are never packet identity, source identity, or CandidateOrdinal. The logical `semantic_768` vector is stored under the Qdrant vector key `content`.
- **SearchRuntime** owns cross-executor normalization, same-lane deduplication, and production fusion/RRF. Multiple executors for one logical lane produce one vote.
- **8098** is the WSL2/Linux RAPIDS/cuVS/cuGraph executor lane. It is not a canonical store. Native-Windows TensorRT/LibTorch experiments are a separate lane. Current fixture ABI proofs do not imply that the live RAPIDS environment is installed or reachable.
- **Neo4j/cuGraph/topology** are derived structural traversal and routing projections. SOM, latent, manifold, PageRank, and graph coordinates cannot create identity or an additional retrieval vote. PageRank/PPR may prioritize which un-embedded or `FEATURES_UNAVAILABLE` candidates are logged (`canonicalErrorJoinKeyV1`) and scheduled next for E7 EG2 backfill, but it never substitutes for missing cosine similarity or hides `null` scores.

### Ornith, adapters, and agentic memory boundary

- **Ornith 1.5 9B** is the operator-selected chat/synthesis default on llama-server `:8090` (2026-12-13; previously reported working). Resolve the loaded model via `/props`, `/v1/models`, or the environment-backed model resolver; configuration alone is not live-process proof. As of 2026-12-25, `:8090` is intentionally `VERIFIED_STOPPED` to hold `5,877 MiB` free VRAM (`.tmp/review/llama-8090-vram-release-receipt-v1.json`).
- **EmbeddingGemma 2** remains the separate canonical embedding family: `semantic_768` is not produced by the Ornith synthesis model. Keep model roles and their receipts distinct.
- **Legal adapters and QLoRA merges** are future, revisioned artifacts. A legal/domain adapter may be proposed, evaluated, and merged only under a new model/adapter/parameter revision with immutable checksums, held-out evaluation, replay evidence, rollback metadata, and an explicit promotion receipt. Do not imply that an adapter is merged merely because it is available on disk.
- **BitFrost/Valkey** caches revision- and checksum-addressed manifests, candidate lists, ACE cards, residency descriptors, and context plans. It must not become canonical storage for source truth, hidden thoughts, KV cache, tensors, or unvalidated adapter state.
- **HyperGraphRAG and ontology links** consume evidence-qualified, revision-bound tuples and graph projections. Domain classification can route a request and choose bounded context/memory budgets, but it cannot promote identity, invent graph revisions, or add a retrieval vote.
- **Agentic error fixing** must follow `verified claim → KernelDagCandidate → schema/lineage/authorization admission → bounded execution → independent readback`. A verified claim is not authorization to mutate.
- **Memory swaps** are bounded residency/context decisions keyed by model, adapter, candidate snapshot, representation, graph/feature revisions, and artifact checksums. Swap only approved descriptors or evidence cards; never persist hidden reasoning or silently replace canonical evidence.

### RLM, learned ranking, and GPU residency rules

- **Runtime state versus trained artifacts:** Never persist private reasoning traces, raw model activations or hidden states, inference KV-cache contents, device/GPU pointers, or live allocator state to PostgreSQL, Qdrant, Valkey/Redis, ACE JSON, MsgPack, or object storage. Versioned model weights, LoRA/QLoRA adapters, calibration parameters, and approved optimizer checkpoints may be stored only in the separately authorized training-artifact registry with immutable checksums, lineage, held-out evaluation, rollback metadata, and a promotion receipt. Training artifacts are not live session state.
- **RLM and tool authority:** DSPy RLM may use only explicitly authorized, bounded, read-only retrieval and verification tools in the online path. Enforce iteration, model-call, token, result-count, output-byte, and wall-time budgets. Host tools retain their own privileges; an RLM/agent prompt does not grant permission. Never send raw retrieval hits directly to a model: use the canonical ACE `ContextManifest` path above.
- **DSPy/GEPA:** GEPA and prompt/program optimization run offline against reviewed examples and a separate held-out set. Keep proposals, evaluation receipts, and promotion separate. A live agent may not rewrite or promote its own prompt, ranker, reward model, ontology mapping, or training checkpoint.
- **Learned ranking and training:** MLP/backpropagation and other learned rankers require real, versioned feature vectors, reviewed relevance labels, pinned feature/model revisions, reproducible splits, calibration/quality metrics, and held-out evaluation. Reinforcement learning is a separate experimental lane and requires observable, independently verified rewards. Linear regression predicts continuous values; classification/ranking must use an explicitly evaluated objective and must not treat uncalibrated softmax scores as confidence. KMeans, SOM, low-rank projections, and Ewin-Tang-inspired sampling generate candidates or features only; they do not prove identity, dependency, evidence, or ontology relations.
- **Embedding lineage:** Bind every embedding to the model artifact fingerprint, tokenizer/prefix policy, dimensions, normalization, chunk/source hash, and producer revision. `semantic_768` in PostgreSQL remains canonical; lower-dimensional/MRL or latent representations are rebuildable projections and require their own transform revision and parity/quality receipt. Do not infer that slicing a 768-vector creates a trained lower-rank representation.
- **Relation extraction and ontology review:** Lexical, parser, and LLM extraction outputs are proposals. Each candidate must preserve source/chunk identity and revisions, extractor revision, predicate, and independently verified source-byte span. Map labels to canonical ontology IDs only through a reviewed, revision-bound mapping. Distinguish mention, proposal, reviewed relation, and admitted graph edge; PageRank, clustering, or a model score cannot promote a relation.
- **ACE/Valkey authorization:** A cache write requires an authorized writer, case/tenant scope where applicable, current source/candidate/representation revisions, content checksum, bounded descriptor schema, TTL/expiry, invalidation behavior, and independent readback. Cache only approved manifests, candidate IDs, ACE cards, and residency descriptors; never cache source bodies, embeddings/vectors, tensors, hidden state, or GPU pointers. A cache hit never skips fresh authorization or revision checks, and cache state cannot change rank, identity, admission, or retrieval-vote ownership.
- **SSR/CSR residency:** SSR may return only authorized compact manifests, cards, and artifact references. Fetch larger L2/L3 representations on demand through the authorized route; verify scope, revision, dimensions, checksum, and byte budget before use. Worker decoding and transfer must be bounded, abortable, stale-response-safe, and release resources when the last consumer is done. A Service Worker may cache revision-keyed authorized bytes for offline use, but it is not a compute worker or authorization authority.
- **HyperLogLog:** HyperLogLog may estimate distinct-candidate cardinality for monitoring. Its approximate count cannot determine exact identity, membership, authorization, deduplication, or evidence correctness.
- **C++/SIMD/Node-API:** Native helpers may accelerate bounded, deterministic transformations behind an existing portable contract. Preserve explicit buffer ownership/lifetime and finalization rules, validate lengths/alignment/endianness, and require CPU-reference plus cross-language parity before routing production work through an addon. Node-API binaries are runtime/OS/ABI artifacts; they are not browser WASM. WASM requires a separately built and verified target.
- **GPU residency and execution:** A residency FSM declaration is not proof of a transfer, cache hit, or eviction. GPU use requires the existing resource lease/preflight, bounded VRAM, explicit transfer-completion events, no eviction while referenced, revision invalidation, CPU/GPU parity, and an execution receipt naming the backend actually dispatched. Keep CPU as the correctness oracle and CUDA/cuGraph/cuTile as optional challengers until measured parity and performance justify promotion.
- **Promotion boundary:** Keep `PROPOSAL_ONLY`, retrieval/index eligibility, ACE candidate admission, graph admission, training-artifact approval, and cache-write authorization as separate states. Missing or stale source/model/feature/graph revisions, checksums, spans, ordinal maps, budgets, or receipts fail closed. No retrieval result, training run, passing unit test, or cache write alone marks an OpenSpec task `DONE`.

### Structural and domain analysis

Use the existing providers in this order:

```text
Tree-sitter CST
  → exact node type, parent/field path, byte range, syntax facts
AST-grep
  → structural patterns, metavariables, syntax-aware matches
compiler/LSP/Graphify
  → symbols, definitions, references, typed/relationship observations
.okf YAML/JSON manifests
  → validated rule/artifact inputs, never direct executable authority
LangExtract/Ornith
  → structured proposals and grounded text spans, never invented byte identity
```

`.okf`, YAML, and JSON artifacts must pass schema validation, semantic validation, canonical serialization, and checksum generation before use. Large JSONL/NDJSON or Arrow IPC streams may be parsed in bounded batches; parsing/transport does not promote identity.

### Embedding and chunk-stream contract

Embed only after the canonical source/chunk eligibility join is established:

```text
exact source/chunk binding
  → CandidateOrdinalMapV1
  → canonical semantic_768 vector
  → vector/revision receipt
  → Qdrant or GPU projection
```

The canonical dense owner is `codebase_chunk_index.content_embedding_768` with `semantic_768`, 768 dimensions, and cosine distance. Qdrant and GPU vectors must be independently reconciled to that owner before promotion. Never fill a missing candidate with aliases, fuzzy paths, synthetic revisions, legacy 384 vectors, or an unrelated Qdrant point.

Go Retrieval streaming is progressive delivery, not authority transfer:

```text
StreamCodebase / StreamEvidence
  → bounded raw lane events
  → canonical identity/revision normalization
  → ACE eligibility and selection
  → ContextManifest
```

Every streamed event must remain bounded, revision-qualified where applicable, and safe to discard/replay. Do not pass raw streamed results directly to an LLM. Do not treat chunk order, Qdrant point order, or transport offsets as CandidateOrdinal.

### Current proof status

- Structural CST/AST and AST-grep provider surfaces: present; promotion still requires exact source/revision evidence.
- `.okf` documentation/analysis pipeline: present with schema-driven receipts; derived outputs remain non-canonical.
- PostgreSQL `semantic_768` ↔ Qdrant `content` parity: frozen 15-candidate proof passed after projection repair.
- CandidateFeatureMatrix manifest and graph A/B replay: proven for 15 candidates; graph features remain non-promotional.
- CandidateOrdinal executor ABI: fixture-proven; `:8098` (`atlas-gpu-8098`) is reachable with `cudaAvailable: true`, `executionOnly: true`, and `torchAvailable: false` (live RAPIDS/`torch`/`cuvs`/`nx-cugraph` parity remains in bring-up).
- Full-corpus source lineage, 128/768 scaling, learned sparse/classifier lanes, graph fan-out, and production mutation paths remain separate gates.
- Sidecars & Environments Notice (2026-12-03): Sidecar environments (`:8098`, `:8095`, `:8788`, `:8889`, `:5173`, `:8100`, `:18094`) are still being integrated end-to-end; always check live `/health` and run bounded read-only / `PROPOSAL_ONLY` end-to-end tests first rather than treating `AGENTS.md` status notes as a static blocker against running experiments.
- 2026-12-25 verified updates:
  - `find_feature` via external `atlas-tools` MCP uses `authority: "neo4j_projection"` (returned `UNRESOLVED` / `graphRevision: null` for `SearchRuntime`); resolve `SearchRuntime` directly from `search-runtime.ts` and PG18, not Neo4j.
  - `public.legal_chunks` (`60,432` rows) and `public.legal_nodes` (`35,106` rows) have ParadeDB BM25 indexes (`idx_legal_chunks_pgsearch_bm25`, `idx_legal_nodes_pgsearch_bm25`; warm ad-hoc `1.975ms`), while their stored dense vectors remain **EG1** (`embeddinggemma:latest`; incompatible with EG2, mean cosine `-0.03` per REC-15). Proposal sidecar DDL: `drizzle/manual/20261225_legal_chunks_eg2_embeddings_v1_PROPOSAL.sql` (not applied).
  - `:8097` (`legal-ai-go-embedding`) is rebuilt on `eg2-worker` (`:8094`) with Valkey raw-vector caching disabled. Valkey `atlas_hot_vectors_v1` still declares legacy `embeddinggemma_300m_768_native_v1` (keep unprovisioned until EG2-migrated).
  - `:8095` (`miniforge-nlp-sidecar`, OpenAPI v2.0.0) still reports stale `configuredModelEnv: gemma4-legal-iq4xs-direct.gguf` and `authMiddlewareConfigured: false` (loopback/trusted network only).
  - `:8122` (`atlas-dspy-repair-worker`, `dspy 3.5.0`, `gepa 0.1.4`) is **UP and active** (do not treat it as an unused exited container).
- 2026-12-27 verified updates:
  - **PostgreSQL `18.7` live (`c08e5e83364`):** `legal-ai-postgres` upgraded from `18.4` → `pgvector-pgsearch:pg18.7` (Debian bookworm glibc `2.36`, `shm_size=2gb`, `memory=4G`, `shared_buffers=1GB`, `maintenance_work_mem=256MB`, `work_mem=16MB`, `max_locks_per_transaction=256`, `io_method=worker`). Extensions: `pg_search 0.25.1`, `pg_trgm 1.6`, `pgcrypto 1.4`, `plpgsql 1.0`, `uuid-ossp 1.1`, **`vector 0.8.7`**. All `49/49` custom helpers (`44` `plpgsql` + `5` `sql`) intact; `36` exact-duplicate non-constraint B-tree indexes dropped concurrently (`33.40 MB` reclaimed, `2,469 → 2,433` public indexes, `0` invalid indexes); live BM25 `17,881` hits.
  - **Verified `PROPOSAL_ONLY` / `OBSERVATION_ONLY` slices:** `FB-02` atomic `SemanticRpcOutbox` (`semantic_rpc_outbox` / `semantic_rpc_inbox` live, `f9773d02c94`), `ARD-01`/`ARD-02` diagnostic repair prompt bundle (`6206448c6e0`, live `:8090` verified), `FUNKG-02` `ast_parser` labelSource (`9cdb8271862`), `atlas_feature_map` drift fix (`7ce9242b0f8`), `OaK × GEPA` ASI taxonomy enricher + fail-closed aggregator (`5b5056f9c76`, `a791bacd8d8`, `25/25` pytest PASS, `:8095/oak/health` live).
  - **WebGPU / LOD slices:** 5-stage WGSL `taau-resolve-v1.{wgsl,ts,spec.ts}` (`bca7b9daa24`), live `/demos/taau-resolve` (`STATUS: PASS`, `cf057ba87e6`), OBJ/FBX/GLB `taau-mesh-gbuffer-v1` (`abe00a174ae`), `nes-lod-budget-v1` (`aafe03f1f82`), `N64TextureLODSystem.planSceneLodBudget()` (`dbf0f0a32be`).
  - **Legal OpenSpecs:** `case-investigation-layer` `19/19` done; `evidence-relief-source-bound-annotations` SeaweedFS isolation guard (`1.2`, `2e9d22e8c2f`), `modelRevision: 'UNRECORDED'` policy (`2.1`, `aafe03f1f82`), Playwright `serviceWorkers: 'block'` (`4.3`, `e3d3449e322`); `evidence-analysis-bdd-pipeline` VAD admission guard (`5.7`) + anonymous `^spk_\d{2,4}$` regex (`5.10`, `0e4ef0f74ac`).

### MLP, DSPy RLM, ACE, and Residency v2

1. **Separate canonical authority from learning and execution:** PostgreSQL and existing admission owners remain authoritative for source identity, task identity, source revisions, evidence spans, ontology admission, and approved relation facts. NetworkX, Qdrant, TurboVec, PageRank, KMeans, SOM, low-rank / Ewin Tang projections, MLP rerankers, DSPy, and CUDA executors produce derived results only.
2. **Never persist runtime hidden state in ACE or retrieval stores:** Raw model activations, MLP/RNN hidden states, private chain-of-thought, inference KV-cache contents, device pointers, and unreviewed internal reasoning traces are prohibited in PostgreSQL, Qdrant, Valkey, ACE JSON, or MsgPack. Revision-bound identifiers, verified source spans, typed relation evidence, bounded scalar scores, feature/model revisions, checksums, candidate ordinals, and authenticated tensor-artifact descriptors are allowed; versioned weights, adapters, and checkpoints belong in a separately authorized training-artifact registry.
3. **Source-first relations and retrieval:** Every proposed API or ontology relation must reference exact captured source bytes, source/chunk identity, source revision, extractor revision, predicate, and UTF-8 evidence span. Keep `OBSERVED`, `PROPOSED`, `REVIEWED`, and `GRAPH_ADMITTED` strictly distinct.
4. **Bounded DSPy RLM and offline learning:** DSPy RLM is an inference module with explicit iteration, model-call, token, result-count, output-size, and wall-time budgets and read-only tools. DSPy GEPA optimizes offline on reviewed examples; MLP backpropagation uses versioned feature vectors and reviewed relevance labels; reinforcement learning (GRPO) remains a separate experimental training lane with externally verified rewards. No live agent can rewrite or promote its own ranker, prompts, reward model, or ontology facts.
5. **Explicit ACE, Valkey, HyperLogLog, and centroid write gates:** Valkey ACE cache writes (`writeAcePacketV3ToBitfrostV1`) require an authorized writer, revision/scope validation, content checksum, TTL, invalidation policy, and readback. Redis/Valkey HyperLogLog (`PFADD`/`PFCOUNT`) is for approximate observability telemetry only—never exact identity or membership. Centroid creation (`buildCentroidManifestV1`) requires a separately admitted, versioned vector membership manifest.
6. **Native SIMD and CUDA execution:** C++/Node-API and SIMD may accelerate bitsets, INT4 codecs, sparse arithmetic, and bounded tensor transforms provided CPU reference parity and explicit native buffer ownership/finalizer tests pass. CUDA execution requires residency leases, bounded VRAM admission, transfer-completion events, and CPU/GPU parity; a residency FSM transition alone does not prove live GPU eviction/LRU.
7. **Promotion and fail-closed rules:** Fail closed when source revisions, scope, model fingerprint, embedding dimensions, evidence spans, ontology identities, graph revisions, candidate ordinal maps, binary checksums, or required receipts are missing or inconsistent. Keep `PROPOSAL_ONLY`, `INDEX_ELIGIBLE`, `ACE_CANDIDATE_ADMITTED`, `GRAPH_ADMITTED`, and `CACHE_WRITE_AUTHORIZED` as separate authorization states.
8. **Machine learning matrix building & feature snapshots:** Bind every ML matrix (`CandidateFeatureMatrix`, sparse CSR `Chunk × Term` / `Chunk × Concept`, dense `N × 768`, `Query × Candidate` `[K, F]`, and `Task × Document`) to a frozen `CandidateOrdinalMapV1`, pinned `source_revision` / `feature_revision` / `representation_revision`, and content checksum; changing row order or vocabulary mints a new `feature_revision`. Prefer sparse CSR for mostly-zero lexical/concept matrices and keep small CPU baselines on NumPy/SciPy until a measured crossover benchmark and VRAM/parity gate justify GPU offload. Never mix distinct embedding model families or revisions (e.g., `embeddinggemma-2`, legacy `embeddinggemma-300m`, or legacy `384`-d vectors) in one matrix column without a full re-embed, explicit `model_revision` isolation, and a parity/relevance receipt; keep training/validation/held-out splits strictly grouped with zero label leakage.
9. **Null-stopper masks (`m_i`), QLoRA/SFT/safetensors, and CPU/RAM/NVMe native helpers:** Keep missing or unavailable feature scores explicitly `null` with availability mask `m_i = 0` (never zero-fill or impute missing cosine similarity with PageRank/cluster IDs). Keep QLoRA/SFT/DSPy safetensors artifacts in the separate training-artifact registry (`PROPOSAL_ONLY`, checksum-pinned, held-out evaluated) and swap only approved Engram/ACE JSON descriptors in Valkey/BitFrost. Enforce `PFB1` (`104B` header, zeroed tail bits/high nibble) bit/nibble synthesis, explicit C++/Node-API `radixSort` and gRPC buffer ownership/finalizers, and AVX2/AVX-512 CPU-reference parity for CPU/RAM/NVMe helpers.

## OpenSpec proof rule (2026-12-31)

A ticked box is a claim. A task is `PROVEN` only with cited evidence on disk plus a passing `openspec_task_validation_receipt_v1` row for the current task text. Full rule, existing scripts and the approval needed for receipt writes: `CLAUDE.md` § When an OpenSpec task counts as proven.

## Reference docs (load on demand, not at startup)

- `docs/architecture/` — layer boundaries, retrieval lanes, trace/karpathy rules
- `docs/ai-os/` — OpenCode context window, MCP atlas, skill routing
- `memory/` — architecture references, session history
- `CLAUDE.md` — full project instructions (loaded separately)
- For Parent Atlas verified retrieval or agentic error repair, start with `docs/reports/agentic-error-fixing-commands-helpers-acp-a2a-kanban-v1.md` and `.okf/pipelines/feature-label-agentic-error-fixing-v1.yaml`. Treat them as a handoff and proposal. Check the current workspace and projection receipts before making readiness claims.
- For a read-only Daily Graphify status check, run `node scripts/atlas/graphify-daily-discovery-v1.mjs status` from the repo root. Use `npm --prefix sveltekit-frontend run graphify:daily:inspect` for a local inventory. The frontend `graphify:daily` and `graphify:daily:chain` scripts are operational workflows gated by projection admission.

## Retrieval Abstraction Boundary (ENFORCED)

Retrieval boundary files:
- `sveltekit-frontend/src/lib/server/search/qdrant-search.ts`
- `sveltekit-frontend/src/lib/server/retrieval/orchestrator.ts`

**Retrieval policy** (in order):
1. Filter first (payload conditions, topo_class, cluster prefilter)
2. Search compressed approximate semantic geometry (Qdrant ANN / quantized traversal)
3. Exact-rescore only the bounded candidate set when quality or telemetry requires it

**cuVS/CAGRA rule**: cuVS is an optional acceleration lane behind the same `SearchBackend<T>` interface (`search-backend.ts`). It is NOT the canonical store. Callers must never depend on Qdrant-specific client details directly — always go through `QdrantSearchBackend` or a conforming `SearchBackend` implementation.

**Canonical truth** remains: Postgres packet/ledger tables, `sourceRef` / cold-original provenance, and Parent Atlas joins. Qdrant is a mirror, not truth.

## LangGraph Boundary (ENFORCED)

LangGraph is **optional orchestration and testing only**.

**Allowed:**
- Validation workflows, planning graphs, subagent sequencing
- Gemma 4 legal via llama-server / function-tool calling, dry-run reasoning

**Not allowed — hard block:**
- Direct writes to Postgres, Qdrant, Redis, Neo4j, DuckDB, or SeaweedFS from any graph node
- Archive, move, or delete operations

Durable mutations MUST go through: promotion queue → schema gates → validation reports → bounded apply scripts.

## Lane & Phase Master Feature To-Do List (2026-11-23)

- **Verified Live Stack State (2026-11-23 baseline; superseded where noted on 2026-12-25):** `PG18 :5434` (with `idx_legal_chunks_pgsearch_bm25` and `idx_legal_nodes_pgsearch_bm25` applied 2026-12-25), `Valkey :6379` (`8.1.3`, `NOAUTH` fixed), `Qdrant v1.20.2 :6333/:6334` (`codebase_chunks_eg2_768_turbo8` & `mrl512_turbo8` at `135,287` pts; `legal_canon_chunks: 0`), `Neo4j :7687/:7474` (`5.26.30`), `Go Retrieval :8100/:50053` (`READY_EG2`), `:8097` (`eg2-worker` → `:8094`), `:8122` (`atlas-dspy-repair-worker`, UP), `:8095` (`miniforge-nlp-sidecar`, CPU-only, stale `configuredModelEnv: gemma4-legal-iq4xs-direct.gguf`, `/step1/query-intent`, `/ontology/oaklib/search`, `/extract/documentation-facts`), `:8090` (`ornith-1.5-9b`, intentionally `VERIFIED_STOPPED` for VRAM on 2026-12-25), `SvelteKit :5173`.
- **Use Existing Drizzle/PG18 Outbox + RabbitMQ (`:5673`):** Do not add Kafka/Debezium WAL or SQLAlchemy ORM; use `outbox_events`, `atlas_projection_outbox`, `promotion_outbox`, and `kanban_tasks` (`4,514` rows).
- **Pre-LLM Pipeline Order:** `:8095/step1/query-intent` (`PROPOSAL_ONLY`) + `recommend_kanban_dag_prefill_algorithm` $\rightarrow$ Valkey `atlas:mask:packet:*` / `PFB1` bitmasks $\rightarrow$ Go Retrieval (`:8100`) + Qdrant + Neo4j bounded 1-hop $\rightarrow$ PG18 `REPEATABLE READ` canonical readback $\rightarrow$ ACE `ContextManifest` / Packet V3 $\rightarrow$ Ornith 1.5 9B (`:8090`).
- **Remaining Master Gates (from `46.0%` Scorecard to `100%`):**
  1. **Disk & Archival Hygiene:** Run `docker builder prune -f` (`5.651 GB` reclaimable; `docker image prune -f` currently removes `0 B` — never run `docker image prune -a` or prune volumes blindly), review unused exited containers (keep active `atlas-dspy-repair-worker` `:8122`), compact `docker_data.vhdx` offline (`wsl --shutdown` + `Optimize-VHD`), archive `39 SAFE_ARCHIVE_CANDIDATE` files (`docs/reports/backup-superseded-inventory-v1.json`), and prune verified unreferenced `.tmp/` scratch dirs (preserving `deeds_qdrant_snapshots` and canonical PG18).
  2. **Qdrant `turbo16` / `code` BM25 Cutover:** Upgrade `scripts/atlas/project_pg18_to_qdrant_turbo16_v1.py` to multi-worker `?wait=false` + deferred HNSW indexing (`274,428` canonical `content_embedding_768` rows), pass full-corpus Recall@10/P95, wire `turbo16` + `qdrant_bm25_branch_active` in `services/go-retrieval-service/main.go`, then retire FP32 `codebase_chunks_768`.
  3. **Workspace Snapshot, Graph Admission & ACE Readback:** Refresh workspace revision `sha256:c63620c45fca8a3f2b3f17a45876925b7c978d4330bff273821de0d51d29a55c` (`0` current tuples), admit a revision-qualified `HyperedgeV1` / `CALLS`/`IMPORTS` edge (`nonNullGraphRevisionCount > 0`), and bind authenticated read-only ACE `ContextManifest` readback for DSPy RLM (`doc14-nvidia-cuda-ptx-canonical-source-binding-v1.json` already `CANONICAL_SOURCE_BINDING_VERIFIED`).
  4. **NLP, `EmbeddingGemma 2` & Offline Training:** Rename `LANGEXTRACT_ORNITH` in `python/miniforge_nlp_sidecar_v2.py`, wire `:8095` `checkpoint.joblib` classifier consumer, run isolated `EmbeddingGemma 2` (`768/512/256/128` MRL + `CodeRetrieval`) benchmark, grade the `2` pending `doc14` queries + `341` `UNRESOLVED` calibration rows, and run offline `ae:train` / `GEPA` / `MLP` / `QLoRA` only after provenance & held-out eval pass.
  5. **WebGPU & Optional GPU Challengers:** Seed `topology_snapshots`, verify live browser WebGPU 4D render at `:5173/code-intel/topology`, and keep TensorRT-RTX (`TENSORRT_RTX_NOT_INSTALLED_OR_PROVEN`) / `:8098` RAPIDS as isolated challengers behind VRAM release.

### PG18 `bytea`, PyTorch Zero-Copy & `PFB1` Nibble/Bitset Synthesis

- **Indexed search vs. `bytea` storage:** PostgreSQL `bytea` B-tree/hash indexes support only exact equality/order (`=`, `<`, `>`), not HNSW or Hamming similarity over MessagePack-framed blobs. Keep searchable embeddings in `pgvector` (`vector(768)`, `halfvec(768)`, `bit(n)`) and scalar metadata (`packet_key`, `feature_id`, `source_ref`, `payload_hash`), and store compact `PFB1` / MsgPack / `latent_64` payloads in `bytea` for bounded candidate-set fetch (`WHERE packet_key = ANY(...)`).
- **Independent PG18 verification:** Verify `bytea` integrity against `payload_hash` using `pgcrypto` (`octet_length(col)` + `encode(digest(col, 'sha256'), 'hex')`) before decoding; fail closed on mismatch.
- **PyTorch zero-copy + `PFB1` nibble/bitset synthesis:** `python/atlas_graph_runtime/eg2_mrl_latent_sparse_mlp_bridge_v1.py` (`unpack_vectors_bytea_torch_v1`, `pack_nibble_bitset_bytea_v1`, `unpack_nibble_bitset_torch_v1`) reads `bytea` buffers via `torch.frombuffer(..., dtype=torch.uint8)` and unpacks 4-bit nibbles (`lo = b & 0x0F`, `hi = (b >> 4) & 0x0F`, zeroed unused high nibble/tail bits) + LSB0 legality/feature bitsets for candidate-batch rescoring.

<!-- OPENWIKI:START -->

## OpenWiki

This repository has a generated `openwiki/` evidence index. It is optional just-in-time context, not required startup reading.

- Do not enumerate, preload, or search wikis at task start. Use retrieval when the user asks for it, when unfamiliar architecture or dependency behavior materially affects the task, or when source inspection leaves an important uncertainty. Stop once the question is grounded.
- When those conditions apply and OpenWiki retrieval tools are available, use `openwiki_search` for just-in-time context and `openwiki_read` for the relevant complete sections. If search returns `workspace_required`, ask which listed workspace to use and retry with its ID.
- Use `openwiki_list_workspaces` or `openwiki_list_wikis` when workspace membership itself needs to be discovered.
- If the retrieval tools are unavailable, read `openwiki/quickstart.md` and follow its links to the relevant pages.
- Treat source code and tests as authoritative. A brief's unknowns and review items are verification gaps, not automatic requirements.
- Prefer the narrowest quiet validation that proves the changed behavior. Preserve complete failure output.

The scheduled OpenWiki GitHub Actions workflow refreshes the repository wiki. Do not hand-edit generated OpenWiki pages unless explicitly asked; prefer updating source code/docs and letting OpenWiki regenerate.

<!-- OPENWIKI:END -->
