# Codex Bridge Notes

For contextual chat, SvelteKit RPC, gRPC, Caddy and native prefill work, start with the [shared Codex and Claude Code handoff](openspec/changes/parent-atlas-contextual-chat-prefill-routing/handoff.md) and [CHAT task dependencies](openspec/changes/parent-atlas-contextual-chat-prefill-routing/tasks.md). The 2026-12-23 plan records open work. Recheck current grants, revisions and runtime evidence before claiming delivery.

Use this repo as a Postgres-first Engram stack.

Canonical lanes:
- Postgres + pgvector: durable memory truth
- Qdrant: semantic recall and tagging
- Redis: hot memory and cache keys
- SeaweedFS: canonical object storage via the S3 gateway
- ACE / NES: context cards and prompt injection
- TurboVec / Karpathy / SOM: quantization, clustering, and routing hints

## End-to-End Recommendations & Agentic Error Fixing Closure (2026-12-15)

- **Verified Live & Tested Gates:**
  - `npm run services:health`: `13/13` UP; `:8090` `/v1/models` & `/props` `200 OK` (`ornith-1.5-9b`, `.tmp/review/gap-live8090-receipt-v1.json`).
  - `:8094` EG2 CPU ONNX vs. canonical TRT-RTX (`GAP-P5` 64-row cohort): `64/64` digests, `Recall@5: 1.0`, `Recall@10: 0.99375` (`.tmp/review/eg2-cpu-8094-real-64-recall-v1.json`).
  - `:8100` Go Retrieval: `SQLSTATE 42804` fixed in `services/go-retrieval-service/main.go`, `go test ./...` (`3.222s`), rebuilt container returning `200 OK` on `/search/bm25` (`3` hits, `error: null`).
  - Qdrant 1.20 `code_text` BM25: isolated `atlas_code_text_bm25_canary_v1` (`64` pts, `scoring: { type: "bm25" }`, `5` hits, `.tmp/review/qdrant-120-code-text-bm25-canary-v1.json`).
  - PG18 N-ary HyperGraphRAG (`arity = 4`): `25` hyperedges + `100` members admitted (`atlas_hyperedges: 62,827`, `atlas_hyperedge_members: 125,704`, `.tmp/review/nary-arity4-admission-receipt-v1.json`); `kag-taxonomy-candidate-producer-live-proof-v1.mts` `PROVEN` (`cleanup: VERIFIED_REMOVED`).
  - 5D ABI + SIMD + ATen + Radix/KMeans/OU + ACE: `reconcileStatic5ToFeatureMatrix5()` (`[3, 2, 1, 0, 4]`, `24/24` Vitest, `npm run check` `0` errors), `tensorrt_bridge.node` (`maxAbsErr: 9.28e-8`), ATen `13D->5D` (`0.0` err), `ouResidualL2: 1.80e-15`, `GAP-P5` ACE manifest (`sha256:c7134c3e...`), `PENDING_REVIEW` SFT/QLoRA (`sha256:39513389...`), `audit:drizzle` `10/11`, `audit:contracts` `high: 0`, `audit:canonical-projection-fabric` `NOT_SAFE_TO_PROJECT` (`nomination_resolution.clean: true` at `29,140/29,140`).
- **Next Steps:**
  1. Align `graphify_files.workspace_revision` to `sha256:5fbcf543...` -> run `graphify-symbol-extractor-v1.mts --limit 250 --apply` (`MINIFORGE_SIDECAR_URL=http://127.0.0.1:8095`) -> `symbol-reconciliation-writer-v1.mts --allow-create --apply`.
  2. Populate `:8100` policy/artifact pins in `docker-compose.yml` (`READY_DEGRADED` -> `READY`) and wire `GetSemanticAstPackets`.
  3. Backfill `embedding_fp32` + workspace/source admission (`135,287` rows, `4` `fp32`) before `project-eg2-mrl-batch-v1.mjs --apply`.
  4. Keep `SearchRuntime` single-fusion RRF -> `ContextManifest` -> `FourHead`/`XGBoost` -> `DSPy` -> `ACE` -> `PENDING_REVIEW` SFT/QLoRA export.

## Parent Atlas Workstation PostgreSQL endpoint (operator-confirmed 2026-12-11)

- Use the configured Parent Atlas Workstation PostgreSQL endpoint on host `127.0.0.1:5434` (`legal_ai_db`) for current Workstation reads. Do not require or invent a separate `:5432` Workstation database/DSN. A listener on `:5432` is not proof of a usable PostgreSQL database identity; its current process/service/catalog were not verified.
- The read-only `:5434` catalog reported PostgreSQL 18.4 and pgvector extension `vector` 0.8.3. PostgreSQL vector support is present; do not report pgvector as missing.
- Tiger Data (formerly Timescale) extensions are distinct: `vectorscale` is pgvectorscale, an optional indexing extension that complements pgvector; `timescaledb` is a separate time-series extension. Neither `vectorscale` nor `timescaledb` was installed/available in the inspected `:5434` image. Do not install either as a prerequisite for the existing pgvector path.
- Keep vector-search challengers distinct by extension and status: pgvector/HNSW remains the current canonical baseline; Tiger Data's `pg_vectorsearch` (PRISM/RaBitQ) is an upstream alpha; PGXN `pg_turbovec` 2.17.1 is a separate TurboQuant extension; pgvectorscale (`vectorscale`) is the separate StreamingDiskANN challenger. The existing TurboVec sidecar is another separate runtime. These are benchmark candidates, not installed Workstation capabilities. Do not add extensions or indexes to the canonical database for an exploratory comparison; use an isolated qualification environment, frozen vector/candidate set, exact-rescore oracle, recall/latency/storage/write-cost measurements, and the existing SearchRuntime fusion owner.
- Keep corpus/profile scoping explicit. The `:5434` catalog contains both Parent Atlas and legal-document tables, so a Compose service name or database name alone does not prove exclusive runtime ownership. PostgreSQL remains canonical; Qdrant and caches remain projections.

## Parent Atlas model, corpus, and training-data boundaries (2026-12-06)

- Keep code and legal-document corpora separate. Code chunks use the code-retrieval EmbeddingGemma 2 input recipe and code EG2 representation/collection family; legal documents use their own document-oriented recipe and legal collections. Never mix their candidates or vectors solely because both are 768-dimensional.
- PostgreSQL owns canonical source/chunk identity, source and workspace revisions, and eligibility. Qdrant is a rebuildable retrieval projection; its point ID is not a source or packet identity. Preserve exact representation/model revisions and verify projection readback before use.
- EmbeddingGemma 2 is the preferred model family for new Parent Atlas embeddings. The `:8090` process is a synthesis endpoint, not an embedding executor. Resolve the live model from `GET /props` and `/v1/models`; do not infer it from historical notes. `AGENTS.md` records Gemma 4 as the operator-confirmed active synthesis model and Ornith 1.5 as historical. A read-only probe on 2026-12-06 found `127.0.0.1:8090` refusing connections, so that probe did not verify a loaded model.
- Admit a QLoRA repair example only through an immutable persisted validation receipt proving the exact patch and that the post-application command passed. Raw scores, model self-evaluation, synthetic traces, or a successful retrieval are not validation receipts.
- Keep PostgreSQL example eligibility, representation/source lineage, and validation-receipt references separate from the dataset artifact. Store the frozen JSONL and manifest in SeaweedFS using a bucket/object key and SHA-256 digest; do not use a workstation path as the durable locator. Keep every direct writer and export path fail-closed until the receipt reader and artifact readback are wired.
- A completed migration rehearsal is not a live migration. Keep schema changes and OpenSpec acceptance open until live schema alignment, persisted receipt readback, actual caller identity, and artifact checksum readback are proven.

## Crime-scene reconstruction: structured geometry and runtime budgets (2026-12-06)

- Continue through `legal/openspec/changes/crime-scene-reconstruction/`; extend its owners instead of adding a parallel scene schema, asset registry, timeline, or worker. `crime-scene-schema.ts` owns typed `SceneIntent`; `scene-primitive-registry-v1.ts` owns shared primitives; `scene-compiler.ts` is deterministic but currently emits Blender Python plus metadata, not a browser Three.js scene. The OpenSpec selects Three.js as the target renderer, but a scoped source search found no Three.js imports in `src/lib` or `src/routes`; treat that browser path as NOT WIRED until a real caller and render/readback proof are found. Existing job/asset contracts and demos are not proof of an active reconstruction worker or production renderer.
- Prefer editable structural geometry for blockouts and reviewed reconstruction hypotheses: oriented boxes, planes/quads, and low-poly extrusions for walls, floors, doors, tables, and props. Keep each object as a named, revisioned scene layer with units, dimensions, object class, evidence/source references, confidence or uncertainty, source-time interval, review state, and measurement notes. Analysts should be able to edit or replace a placeholder without regenerating unrelated geometry.
- Treat generated geometry and camera alignment as hypotheses unless grounded by a reviewed calibration/measurement. A camera image can provide image-space edges, lines, and layout cues; vanishing lines, a ground plane, and monocular depth do not by themselves establish metric dimensions. Keep original pixels, measured anchors, relative-depth relief, and inferred world-space geometry distinct. Independent cameras remain in separate frames until a reviewed transform aligns them.
- Store camera motion as explicit timeline keyframes and deterministically interpolate the saved track. Preserve source clock domains and reviewed clock mappings; do not animate an event on an unqualified cross-source timeline.
- Use N64/NES ideas as design constraints—compact descriptors, shared meshes/textures, instancing, palette/tile reuse, explicit LOD, and bounded per-frame uploads—not as literal target hardware limits. Stream spatial cells and timeline deltas; prioritize visible and active evidence layers, cap uploads, and evict only unpinned inactive derived resources. Measure actual browser memory, upload time, frame time, and visual error.
- Keep CPU parsing/validation, bounds, LOD selection, and timeline interpolation in existing bounded worker/WASM-compatible contracts where available; use the existing browser renderer path and WebGL2 fallback policy. Treat WebGPU as an optional measured backend. Add no new shader, BVH, codec, or native helper until profiling shows a concrete gap and CPU-reference parity is demonstrated.
- Reuse the existing palette/texture and scene asset owners for small procedural atlases, rulers, grid marks, and evidence tags. Bind derived textures and meshes to case/scene/source revisions and checksums; never store GPU pointers, live buffers, or transient runtime state as evidence.
- Report geometry provenance and rendering proof separately: CREATED / WIRED / PROVEN / DONE. A fixture render, a structured model response, or a visual similarity to the source is not proof of measured reconstruction, calibrated camera alignment, or admissible evidence.

## Svelte 5 and Bits UI compatibility

- Keep application components on Svelte 5 runes. Do not enable global `compilerOptions.compatibility.componentApi: 4` in `sveltekit-frontend/svelte.config.js`: it applies the Svelte 4 component-instance API to every component and has been reported to break Bits UI transition completion callbacks (`onOpenChangeComplete.current is not a function`; see [Bits UI discussion #1302](https://github.com/huntabyte/bits-ui/discussions/1302)).
- The app's `dynamicCompileOptions` exception is scoped to `lucide-svelte`, the only dependency currently identified as needing Svelte 4 `$$props` behavior. Do not use a broad `node_modules` condition; keep Bits UI, `svelte-sonner`, SvelteKit internals, and other Svelte 5 dependencies on runes.
- Use Bits UI v2's documented `bind:open` / `onOpenChange` API. Do not forward an arbitrary `onOpenChangeComplete` prop through a wrapper; if a caller supplies it, validate that it is a function. No application source call site should need a no-op callback to mask a compiler-compatibility problem.
- Keep `src/lib/config/svelte-compile-options.spec.ts` covering both the absence of global `componentApi: 4` and the runes-mode exceptions. Run it after compiler-config changes.
- After changing Svelte compiler configuration, restart SvelteKit/Vite before judging the result: an already-running server or optimized `bits-ui` dependency can retain the old compiled callback shape. If the error remains after restart, inspect the effective config and optimized dependency bundle before changing dialog call sites.

## Legal AI visual assets

- The dossier theme stylesheet is `sveltekit-frontend/src/lib/styles/dossier-global.css`; the evidence document modal has its own imported stylesheet, `sveltekit-frontend/src/lib/styles/evidence-document-modal.css`.
- Prefer the existing legal/Celestial icon pack in `sveltekit-frontend/src/lib/icons/yorha/` through `sveltekit-frontend/src/lib/components/ui/Icon.svelte` names such as `yorha-ai-assistant`, `yorha-law-book`, `yorha-citation`, and `yorha-evidence`. Other names use UnoCSS `i-lucide-*` icons. Keep icon rendering on this Svelte 5 component path rather than adding a global compiler compatibility exception.

OpenCode / Claude-Mem:
- treat as an observation source only
- do not make SQLite canonical
- do not duplicate memory backends
- mirror sanitized observations into `POST /api/memory/claude-mem`

Helper:
- `node scripts/opencode/post-memory.mjs --file <observation.json>`
- `npm run opencode:post-memory -- --file <observation.json>`

Audit and safety:
- see `docs/architecture/opencode-claude-mem-bridge.md`
- see `docs/operations/stack-audit-playbook.md`
- port checks: `5173`, `37777`, `8788`, `8791`, `8792`, `8793`

If a feature exists in another lane, carry the logic forward only if it maps cleanly to this stack and does not break canonical feature IDs, labels, or storage ownership.

## Local Deep Research MCP (2026-10-17)

- When asked to use "LDR" or create a deep-research report, reuse the existing `ldr-research` stdio server: `sveltekit-frontend/scripts/mcp/ldr-mcp.mjs`, registered in `.opencode/opencode.jsonc`. Do not create a second research engine or expose generic Docker/shell control to a model. Registration in OpenCode does not prove a tool is available in another agent session.
- The vendored upstream is LearningCircuit's `local-deep-research` project (`tools/agentic-research/src/local-deep-research`; GitHub `LearningCircuit/local-deep-research`). “LearningCircuit” here names the upstream project; it is not a separate learning-circuit training subsystem.
- Tool sequence: `ldr.search_history` (authenticated lookup) → `ldr.start_research` (explicitly authorized LDR-local job) → `ldr.poll_status` → `ldr.get_report` (final Markdown/sources). Select one supported search engine and a bounded iteration count. `ldr.quick_summary` is retained only for compatibility and returns an unsupported-operation error.
- Keep the other research paths distinct: `atlas-ldr-mcp.mjs` exposes `atlas_deep_research` and `atlas_research_health` for repository retrieval through AtlasTaskKernel; TRACE's `ldr_research` tool runs the SvelteKit application orchestrator. Neither is the LearningCircuit Docker MCP, and the Docker MCP does not qualify results into ACE automatically.
- Credentials load from gitignored `sveltekit-frontend/.env.ldr.local` using `LDR_USERNAME` / `LDR_PASSWORD`; process environment takes precedence. Never print, commit, or include credentials/session tokens in reports. The existing session helper logs in on loopback only, retains cookies in memory, refreshes CSRF after login, and attempts login at most once per MCP process. Restart the MCP process after session expiry; do not bypass authentication.
- If direct MCP tools are unavailable, use the existing client from the repo root: `node scripts/atlas/ldr-report-v1.mjs --probe`; start an authorized job with `--start --query="RESEARCH QUESTION"`, or resume/export with `--task-id="EXISTING_ID"`. No implicit research launch on probe.
- Reports and checksummed JSON receipts go to `docs/ldr/`. A pending or blocked receipt is not completed research; jobs may continue in LDR after bounded polling ends. Preserve the task ID for resumption. Treat final research and citations as unreviewed derived proposals, not canonical code evidence or ContextManifest admission.
- Verified October 17: authenticated MCP history access passed; eight focused tests passed. Completed live research/report generation remains a separate gate. Ornith readiness/model identity must be checked live; an LDR HTTP 401 is authentication failure, not evidence that llama-server is down.
- Research authorization permits the requested LDR-local history/report artifacts, not canonical PostgreSQL writes, Graphify publication, Qdrant/Neo4j projection, Valkey warming, model/service lifecycle changes, or training. Source-revision backfill stays deferred. No hidden reasoning, KV cache, or tensors may be persisted.
- Validation: `node --test scripts/atlas/ldr-report-v1.test.mjs scripts/atlas/ldr-session-v1.test.mjs`. Details and closeout fields: `docs/ldr/README.md`.

## OpenSpec audit execution

- Before running any validator, inspect its implementation/package script for filesystem, database, cache, service, or network writes; classify its effects and identify exact output paths. Do not infer read-only behavior from names such as `validate`, `audit`, or `check`.
- Run applicable non-mutating validators against the current tasks/specs before editing documentation. If a validator writes reports or projections, do not run it until its outputs are isolated to a unique ignored `.tmp/` path or an explicit write approval is recorded.
- After validation, make documentation corrections from the observed result, not pasted summaries. Cite the exact receipt/report path, command, scope/revision, and exit status; if a validator produces no receipt, say so and preserve the exact command result rather than inventing a receipt path.
- Keep `tasks.md` checkboxes open until the task's own acceptance evidence exists. A passing schema/spec validator is not runtime, security, production, or end-to-end proof. Record `UNKNOWN` when activation or behavior was not tested; distinguish it from `BLOCKED` and `ABSENT`.
- For production-hardening workboards, keep OpenSpec governance, MCP discovery/authorization, SvelteKit route/schema/security/build checks, package/plugin build and publication as separate gates with owner-specific evidence. Do not publish, enable write tools, or promote canonical data as a consequence of validation alone.
- Run scoped `git diff --check` after documentation edits and rerun the relevant non-mutating strict validator; update cited receipts only when their input scope still matches.

## OpenSpec review: canonical dimensions and human labels

- When a request says “canonical dimensions,” distinguish classification axes from vector dimensionality: `domain_class` and `feature_label` are separate taxonomy targets, while `semantic_768` describes the dense-vector width. Do not change one to address a gap in the other.
- Review proposals against the owning canonical contract, not whichever dimensions are easiest to compute. For the current retrieval lane, `semantic_768` is the canonical dense representation: 768 dimensions, its approved EmbeddingGemma recipe/model revision, exact source/chunk lineage, and cosine-distance contract. A 4,096-dimensional hidden-state vector is an experimental feature lane, not a replacement or a compatible substitute based on dimension or model-family similarity.
- Keep classification targets separate: `domain_class` is a taxonomy domain; `feature_label` is a specific capability/role. Do not copy one into the other, infer a canonical label from a path regex, or treat K-means clusters, SOM cells, PageRank, or embedding neighbors as human gold labels.
- Only an identified human reviewer can create gold review evidence. Reject test-marker or model/agent reviewers; require reviewer identity and timezone-qualified timestamp on every decision; support `ABSTAIN`; preserve candidate evidence, source/taxonomy revisions, and review provenance in an immutable export. Count a second independent review only when its distinct reviewer identity and timezone-qualified timestamp are present; require it on at least 10% of the evaluation cohort and report agreement separately from model accuracy. A reviewer string in JSON is provenance data, not authentication; report identity-authentication as unproven unless the review owner verifies it.
- Review-sheet and classifier smoke tests must use clearly marked synthetic data and prove that synthetic/test reviewers cannot enter the gold-label denominator. A working UI/export or successful parser is workflow evidence, not label truth. Do not claim calibration or classifier quality when predictions have no confidence or per-class sample floors are unmet; state the cohort, per-class counts, reviewer agreement, and first unmet threshold.
- An evaluation harness must not count a row as gold from `reviewedGroup`, `reviewStatus`, or a path-derived candidate signal alone. Require a valid canonical taxonomy ID, an eligible human reviewer and review timestamp on every gold row, reject test/model/agent reviewer markers before computing metrics, and enforce the owning evaluation floor (currently at least 200 reviewed rows and 30 per evaluated class); if these checks are absent or unmet, report `NO_GOLD_LABELS` or `INSUFFICIENT_SAMPLE` rather than accuracy.
- Feed reviewed labels only into the existing evaluation/fan-out owners as proposals. Keep canonical taxonomy, `feature_domain`, packet, relationship, cache, and projection writes behind their separate admission and authorization gates. OpenSpec checkboxes remain open until the owning acceptance evidence and independent validation exist.
- LangExtract and the existing `:8095` Python NLP middleware may summarize or extract concepts only as derived observations. Preserve the exact source digest, byte spans, extractor/model revision, and evidence references; summaries are not source text, labels, reviewer decisions, canonical relations, or identity. A human must review domain and feature-role labels independently. The NLP sidecar is an evidence executor, not a GPU/embedding owner or persistence authority.
- When an OpenSpec change proposes a canonical representation-dimension change, require the owning contract to name the lane, dimension, dtype, model/recipe revision, metric, lineage binding, compatibility/readback plan, and migration or rollback boundary. Update canonical dimensions only through that reviewed, versioned contract; proposals, classifier results, LangExtract summaries, SOM/K-means assignments, graph ranks, and experimental 4,096-dimensional hidden states do not change them. The active dense retrieval contract remains `semantic_768`/EmbeddingGemma unless its owner approves and proves a replacement.

## Main repository and package ownership

- The root repository remains the active Parent Atlas implementation and proof surface. Keep repository-level runners, bounded materializers, audits, independent readback/verifiers, and root npm commands under `scripts/atlas/`; the SvelteKit runtime composition stays under `sveltekit-frontend/src/lib/server/atlas/` and existing Python service owners stay under `python/` or `services/`.
- `packages/parent-atlas` and future `packages/atlas*` locations are reusable-contract/pure-logic destinations, not replacements for the current root implementation. Do not delete, move, or hollow out existing root scripts or package work to force this separation.
- Copying or extracting code into `packages/atlas*` is a later, deliberate migration. Before relocation, preserve the root command/API, prove package-to-root parity, retain existing callers, and record the migration in the owning OpenSpec ledger. Until then, work in the current owner and keep root proof runners runnable from the main repository.
- Avoid parallel canonical owners: package code may provide reusable contracts/adapters; root scripts prove repository behavior; the SvelteKit/Python owners compose runtime behavior. PostgreSQL and the existing Atlas identity/revision owners remain authoritative.

- `scripts/atlas/run-openspec-evidence-fabric-v1.mjs` uses a bounded CPU stage pool only for independent readers of the same frozen census. The default is at most two concurrent stages; the hard cap is three. Set `OPENSPEC_EVIDENCE_MAX_CONCURRENT_STAGES=1` to force serial execution or `2`/`3` only when memory headroom is adequate.
- The parser must finish before pooled readers start; receipt binding, reconciliation, cards, workboard projections, final authority, and dependent stages stay serialized in dependency order. Each concurrent stage must have a distinct run-scoped output path and the same `runId`/census checksum.
- Do not add Redis/Valkey caching or GPU work to Markdown/JSON census parsing by default. Consider caching only after profiling demonstrates material repeat cost; cache keys must include workspace revision, exact input checksums, parser/schema revision, and deterministic output checksum. Cache hits are rebuildable intermediates, never proof or canonical state.
- GPU is for measured numerical kernels (for example qualified CSR PageRank or dense feature-matrix operations), not filesystem scanning, Markdown parsing, JSON serialization, or report authority decisions. Preserve CPU-oracle parity and executor receipts before using GPU output.

## Documentation fetch and OCR cost controls

- New scripts must not call hosted Firecrawl implicitly. Require explicit opt-in (for example, `--allow-firecrawl`) and a bounded exact-URL/page limit; report the planned request count before fetching. Do not enable Firecrawl merely because `FIRECRAWL_API_KEY` is present.
- Distinguish Firecrawl's structured JSON extraction format from locally writing a JSON/JSONL manifest or sidecar. Local serialization does not request Firecrawl JSON extraction and does not incur its JSON-format surcharge.
- For hosted Scrape/Crawl calls, consult the current [Firecrawl pricing](https://www.firecrawl.dev/pricing) before running because rates can change. Current pricing states a basic page scrape is 1 credit and JSON, Question, or Highlight formats add 4 credits per page. Budget from page count and selected formats; at those rates JSON extraction is about 5 credits/page. Prefer Markdown/HTML plus the existing local schema/parser when that satisfies the task. Do not request JSON extraction just to obtain machine-readable local artifacts.
- Make the selected fetcher explicit and record the actual successful executor, page URL, response status, fetch time, parser/fetcher revision, and content checksum. Any fallback to a billable remote executor must be visible in the run receipt; do not silently retry a failed local fetch through Firecrawl.
- For Windows OCR, prefer the installed local Tesseract executable when it meets the document/language need; resolve and record its path/version and language-data revision. Bind OCR observations to the exact input-file checksum and page/region coordinates. OCR text is an observation/proposal, not source identity or admitted evidence. Use remote OCR only as an explicit, budgeted exception and preserve the same receipt/provenance rules.
- OCR/Docling output is text extraction, not an embedding. For admitted crawled or scanned documentation, reuse the existing external-document chunk and `SEMANTIC-DOC-01` EmbeddingGemma path (`atlas_external_doc_chunks.content_embedding`); do not mix these vectors with the codebase corpus or create another vector owner.
- Before treating document vectors as retrieval-aligned, bind the exact embedding model artifact/runtime, formatted document input, prompt revision, pooling/normalization recipe, and 768-d output checksum to the batch and prove query/document executor parity. Matching dimension or the mutable tag `embeddinggemma:latest` alone does not establish the same vector space. Keep population dry-run by default and require the existing parity receipt plus explicit authorization for writes.
- Fetch planning, dry-runs, and tests must not make network calls. Keep network acquisition a separate explicit execution step and never start embedding, vector indexing, model synthesis, or datastore writes as an implicit consequence of fetching.

Recent Parent Atlas findings:
- `packet_id` stays the canonical UUID identity.
- `packet_ulid` is now the sortable workflow/order field for packet lineage.
- `packet_key` remains the deterministic duplicate/content guard.
- `title_id` is a derived semantic grouping key, not an identity key.
- `canonical_source_ref` is now populated across the packet ledger to keep source provenance aligned.
- The current backfill left one malformed legacy packet row needing source-side repair rather than generic lineage repair.
- `0.0.0.0:8080` is not a valid browser target; Bitfrost is exposed on host `127.0.0.1:3040` and the container listens on `8080`, so use the host URL for browser checks.

Env discovery rule:
- `.env` and `.env.local` stay gitignored; do not relax ignore rules for real secret files.
- Plain content search against the target env paths works for the main repo and `sveltekit-frontend` env files, even though Git still ignores them.
- For file discovery, use `rg --files -g ".env*"` rather than plain `rg --files`.
- If a path falls outside the usual target files, use an explicit override such as `rg -n --hidden --no-ignore "DATABASE_URL|REDIS_URL|TRACE_MCP_URL" .env .env.local sveltekit-frontend/.env sveltekit-frontend/.env.local`.
- For repeatable presence-only audits, use `npm run env:audit` or pass a custom key set such as `npm run env:audit -- --keys DATABASE_URL,POSTGRES_URL,REDIS_URL,VALKEY_URL,QDRANT_URL,NEO4J_URI,TRACE_MCP_URL`.
- Prefer `.env` as the primary source and `.env.local` as the local override when tracing runtime configuration.

Object storage rule:
- SeaweedFS is the canonical object store. Do not add new MinIO-first architecture, docs, or feature names.
- Legacy names such as `minio_key`, `MINIO_*`, or `minio-client.ts` may remain only where the live schema or compatibility layer still requires them.
- New ingestion paths should describe and generate SeaweedFS or generic S3 object keys, while preserving legacy column names until a deliberate schema rename lands.

## sourceRevision and workspaceRevision (canonical definitions, 2026-10-11)

Use these terms exactly. Agentic workflows must not infer a revision from a filename, mtime, git HEAD alone, or a chunk hash.

| Term | Definition | Owner |
|---|---|---|
| `sourceRevision` | `sha256:<64 lowercase hex>` over the exact UTF-8 bytes of one source file. Empty, non-UTF-8, or unreadable files have no `sourceRevision`. | `identity/code-source-revision-v1.ts` (`deriveCodeSourceRevisionV1`) |
| `workspaceRevision` | `sha256:` over a sorted manifest of `(sourceRef, sourceRevision, contentDigest, byteLength, gitBlobOid)` for the indexed source set. Git commit/tree and `dirty` are provenance only. Non-authoritative. | `identity/workspace-source-binding-v1.ts`, `indexing/workspace-revision-origin-runtime-v1.ts` |

Rules:

- A `sourceRevision` is valid only when the exact bytes were read. Never recompute it from a re-encoded or normalized string.
- `workspaceRevision` is not a substitute for `sourceRevision`. Compare the two only through a recorded binding.
- Known gap: files skipped for size (over 5 MB), encoding, or read error are absent from the digest, so two trees differing only in a skipped file share a `workspaceRevision`. Do not cite a `workspaceRevision` as complete coverage until the `v2` hardening lands (skipped-set, extension-set, and excluded-prefix digests).
- Git blob OIDs (`gitBlobOid`) are provenance anchors, never identity.
- Each revision is a separate namespace from `packet_key`, `chunk_content_hash`, `representation_revision`, and `feature_revision`.

## Binary bytes, SHA-256, and Parent Atlas revision lineage (2026-09-16)

Keep these concepts separate in every future integration:

- A **bit** is 0 or 1. A **byte** is eight bits and represents an unsigned value from 0 through 255 (`0x00` through `0xff`). This is a value domain for binary buffers, control bytes, packed features, and protocol fields.
- **SHA-256 is not a byte value or a packet ordinal.** It hashes an arbitrary byte sequence and produces a 256-bit digest: 32 bytes, normally rendered as 64 lowercase hexadecimal characters. The canonical text form in Parent Atlas is `sha256:<64 lowercase hex characters>`.
- Hash the exact source bytes. Do not hash a decoded/re-encoded string, newline-normalized text, JSON reserialization, or a UTF-16 representation unless that encoding is explicitly the producer contract.
- A whole-source digest and a chunk digest are different grains. `file_content_hash` identifies whole source bytes; `codebase_chunk_index.content_hash` identifies a chunk. Never compare them directly.
- `workspace_revision`, `source_revision`, `representation_revision`, and `feature_revision` are separate namespaces. A SHA-256-shaped value in one namespace must not be copied into another without an explicit producer contract.
- `workspace_revision` identifies a workspace snapshot; it is required at the snapshot/cohort receipt boundary, but it is not automatically required as a duplicated column on every source-local feature row. A row may be bound by exact `source_ref + source_revision` through the authoritative workspace-source binding, while the CandidateOrdinalMap and matrix receipt bind the complete ordered cohort to the admitted workspace snapshot. Require a row-level workspace revision only when the feature's semantics or its storage/join contract depend on that field; never infer it from timestamps, ordinals, or a caller-supplied default.
- Missing row-level `workspace_revision` is not by itself proof that a source-local observation is invalid. Admission still requires independently verified source bytes/revision, feature-definition and producer revision, evidence references/checksum, exact candidate identity, and a snapshot-bound matrix receipt. Workspace-/graph-derived values require their own applicable workspace/graph revision. Missing provenance is unavailable/rejected, not a numeric zero.
- `packet_key` is a deterministic packet identity/projection key. It is not a substitute for the source digest, workspace revision, or canonical candidate ordinal.
- Qdrant point IDs, Redis/BitFrost keys, centroids, GPU pointers, and topology coordinates are derived projections. They cannot promote or replace PostgreSQL source identity.

Canonical source lineage is:

```text
immutable workspace snapshot
  → Graphify execution_id
  → source_ref + source_revision + exact source-byte digest
  → packet_key + binding_checksum
  → packet→chunk lineage
  → representation_revision
  → derived Qdrant/ACE/GPU projections
```

Promotion requires exact readback of every identity field. Upserts must be idempotent only when the existing row has the same identity and digest. Any differing value is an identity collision, revision mismatch, or content mismatch and must fail closed; never coerce a SHA-256 workspace revision into a legacy integer such as `0`.

Do not add or require `workspace_revision` on a feature-row table solely to duplicate the cohort snapshot revision. First prove whether exact source bindings plus the CandidateOrdinalMap/matrix receipt preserve the required lineage losslessly. If they do not, ask the existing schema owner for the smallest reviewed provenance change. A nullable column is not a substitute for an admission contract, and a missing value must not be backfilled by inference.

Reference standards: NIST FIPS 180-4 defines SHA-256 message digests; Python documents bytes as sequences of integers constrained to `0 <= x < 256`.

## UUID version policy for Parent Atlas identity and indexes (2026-09-16)

UUID formats are lifecycle tools, not replacements for canonical packet/source identity:

- **UUIDv4**: random operational IDs for requests, traces, temporary jobs, and ephemeral runs.
  Never use it for replay-stable packet or training-row identity.
- **UUIDv5**: deterministic name-based IDs from a frozen namespace and canonical name. The
  frozen `PACKET_AGGREGATE_NAMESPACE_V1` is used for derived packet-index matching across
  legacy namespaces. It is a lookup key only and does not authorize a packet upsert.
- **UUIDv7**: time-ordered IDs for newly generated durable events or batches where index locality
  matters. It does not identify source bytes or reconcile historical packets.
- **UUIDv8**: custom application-defined layout only after its bit layout, namespace, checksum,
  and replay semantics are explicitly frozen. Do not add it to packet repair casually.

For YAML/JQ/JSONL indexes, preserve the real namespace and type: UUID as UUID, `packet_key` as
text, and `sha256:<64 hex>` revisions/digests as text. A UUIDv5 index match is admissible only
after exact equality of `packet_key`, `source_ref`, `workspace_revision`, `source_revision`, and
whole-source content digest. Same UUIDv5 key with different canonical fields is an identity
collision. Manifests must record `uuidAlgorithm`, `uuidNamespace`, `uuidName`, and
`canonicalIdentity: false` for derived index UUIDs. PostgreSQL remains canonical; YAML/JQ,
DuckDB, Redis/BitFrost, Qdrant, centroids, and GPU identifiers remain projection layers.

RFC 9562 is the reference for UUIDv4, UUIDv5, UUIDv7, and UUIDv8 semantics.

### Qdrant document point IDs

- `deterministicPointId()` remains the legacy integer helper; do not silently change its return type or existing callers.
- New document-index experiments may use `deterministicQdrantDocumentPointIdV1()` with the separately derived, frozen `QDRANT_DOCUMENT_POINT_NAMESPACE_V1` and the length-framed tuple `(packetKey, chunkId, sourceRevision, representationRevision, embeddingModelRevision)`.
- Record `uuidAlgorithm`, `uuidNamespace`, `uuidName`, and `canonicalIdentity: false` in any derived-index manifest. The UUID is a projection key, not packet identity or upsert authorization.
- Do not switch an indexer or migrate persisted IDs until the exact canonical input fields, existing integer-ID compatibility, collection state, and independent readback are reviewed and the migration is explicitly authorized.

## Embedding executor fallback

- For read-only retrieval diagnostics, first health-check the configured approved embedding executors (including strict `:8081` and other configured services). If they are unavailable, retry with Ollama `embeddinggemma:latest` at `:11434` rather than abandoning the diagnostic immediately.
- Label every result with its actual executor/provider and embedding recipe. Ollama fallback is an executor fallback, not proof of representation/recipe parity; equal model name or 768 dimensions alone is insufficient.
- Keep fallback runs read-only: allow lookup-only cache access, disable cache population and all durable writes. Mark the result diagnostic/non-authoritative unless the exact model artifact, tokenizer, input policy, and representation revision are proven equivalent to the canonical recipe.
- Never use Ollama fallback to authorize canonical embedding writes, backfills, Qdrant projection, or a canonical parity pass. If the fallback is used, report the primary-executor outage and keep the strict canonical gate blocked until parity is proven.
- `:8090` is the synthesis endpoint, not an embedding fallback. Ornith 1.5 references are historical unless a live `/props` or `/v1/models` response confirms that model is currently served.

## Agentic validation and review authority

- TRACE MCP tool calls (including `atlas.query` and `miniforge.health`) are read-only diagnostics. Validation output must print retrieval/tool status, NLP sidecar readiness/capabilities when available, and `AGENTIC_REVIEW=ADVISORY_ONLY; HUMAN_APPROVAL=NOT_GRANTED` unless a separately verified approval receipt exists.
- A successful TRACE/MCP call or FastAPI NLP health response does not establish ACP/A2A protocol conformance, Mastra/OpenCode MCP integration, a trusted non-human reviewer, source/module digest parity, evidence admission, or human authorization. Report each as unverified unless its owning protocol and evidence checks pass.
- Model, agent, HMM, or Viterbi review/routing may produce advisory proposals only. Tool invocation remains governed by the existing allowlisted registry, input/output schema validation, permissions, execution policy, and independent readback. Never infer authorization from a score, tool name, or successful health check.
- Ontology tuples must come from grounded typed relations and the existing tuple admission owner; Oaklib term resolution, cosine/centroid similarity, summaries, cache hints, and TaskCard admission do not create relation evidence. ContextManifest synthesis must consume independently admitted evidence and bind its receipt to the exact manifest, model, and prompt revisions.
- Cross-runtime serialization and transport tiers:
  - `simdjson` N-API threshold: use native V8 `JSON.parse()` for $< 1\text{ KB}$; dispatch to native N-API addon (`simd_bridge_rs.node` / `tensorrt_bridge.node`) via `parseNdjsonTypedEvidence` for $\ge 1\text{ KB}$ (NDJSON, bulk batches). Validate via Zod before promoting to `TypedEvidenceEnvelopeV1`.
  - Python OakLib `Tuple[str, str, str, float]` serializes over HTTP JSON as arrays `[s, p, o, conf]`. TypeScript maps them as `RawOaklibTuple = readonly [string, string, string, number?]` and adapts into structured `OntologyLinkedTupleV1`.
  - Tuples must be committed to PostgreSQL `atlas_ontology_linked_tuples` before writing to Valkey cache via `buildOntologyLinkedTupleCachePlan`. Valkey cache plans are partitioned by centroid keys (`atlas:centroid:domain:...`, `atlas:centroid:kmeans:...`, `atlas:centroid:som:...`). Review candidates are derived via `deriveTaxonomyAssignmentCandidatesFromOntologyTuplesV1` fail-open only from verified persisted tuples.
  - Transport Matrix: Browser $\leftrightarrow$ SvelteKit uses `tRPC`; SvelteKit $\leftrightarrow$ Python NLP/OakLib uses `FastAPI` (HTTP/NDJSON); SvelteKit $\leftrightarrow$ Go Retrieval uses `gRPC`; SvelteKit $\leftrightarrow$ Valkey uses `RESP3` (`ioredis` with credentials and error handlers).

## GPU lane switch: WSL2 miniforge/conda work vs the Ornith :8090 server (2026-10-04)

The RTX 3060 Ti (8 GiB) cannot hold the Ornith vision server (~6.4 GiB, plus ~1 GiB of Windows/desktop use) and a WSL2 RAPIDS/cuVS job together. With vision up only ~0.2 GiB is free.

Trigger keywords: `wsl2`, `wsl`, `miniforge`, `conda`, `atlas-rapids-cu13`, `cuvs`, `rapids`, `cugraph`, `cudf`, GPU `kmeans`. CPU-only conda work does not need the stop.

VS Code tasks (Terminal > Run Task; defined in `.vscode/tasks.json`; lifecycle is human/VS Code controlled, MCP stays read-only):

| Step | Task | Effect |
|---|---|---|
| observe | `TurboQuant: Status (:8090 process, vision, VRAM)` | read-only, safe anytime |
| turn it down | `GPU: Prepare cuVS KMeans (frees VRAM, does NOT run KMeans)` or `Free GPU VRAM (unload Ollama + stop :8090)` | `ollama stop` each model, graceful stop of ONLY the llama-server with `--port 8090`, prints running/loaded/used/free, exit 1 if `:8090` survives or free < `KMEANS_MIN_FREE_MIB` (default 1536 = measured `CUVS_KMEANS_MEDIUM` minimum free, up to ~55k rows) |
| run the job | WSL interpreter `/home/james/miniforge3/envs/atlas-rapids-cu13/bin/python` | e.g. `python/atlas_compute/cluster_softmax.py::run_cuvs_soft_kmeans` |
| bring it back | `TurboQuant: Start (vision, CPU projector, :8090)` then Status | expect `vision=True`; never leave `:8090` down silently |

Rules: check `:8090/slots` is idle and ask the operator before stopping; never `taskkill /IM llama-server.exe` (Ollama's embedding runner shares the image name); never force-kill. While `:8090` is down, chat, tool loop, synthesis, captioning and the `:8085` proxy fail (Ollama embeddings, Postgres, Qdrant and the app keep running). Known: `run_cuvs_soft_kmeans` fails on cuvs 26.6.0 until `pairwise_distance` output is wrapped with `cp.asarray` (see the lane-consolidation `tasks.md`, 2026-10-04).

## Parallelism optimization policy (2026-10-21)

- **Measure first.** Time the serial run and record the baseline before adding concurrency. Keep the serial path as the replay mode and the oracle for results.
- **Bounded pools only.** Default concurrency 2–4 with a hard cap; record the concurrency used in the receipt. Do not raise it without checking peak memory and repeat-run stability.
- **Independent work only.** Parallelise independent readers of one frozen input. Keep dependent stages (binding, reconciliation, authority, final writes) ordered. Any failed unit blocks downstream stages.
- **Run-scoped outputs.** Pooled units write unique, run-scoped outputs that share one run and input identity. Never let two units write the same file or key.
- **Stdio MCP servers are expensive.** Each lane call may spawn a process (a cold `npx` start takes about 10 s). Cap concurrent calls per server at 1 for `npx`-spawned servers, and reuse a session where the server supports it.
- **CPU pools for CPU work.** Parsing, chunking, AST, JSON and joins use CPU worker pools. GPU is for measured tensor kernels only, with CPU-oracle parity.
- **Side effects stay serial.** No parallel writes to PostgreSQL, Valkey, Qdrant or Neo4j. Writes follow the existing gates, one owner at a time.
- **Caching is not proof.** A cache hit never substitutes for evidence. Cache only rebuildable intermediates keyed by revision and checksum.

### MCP query-batch profile

- The 50-query golden-breadth runner is currently sequential. Its serial receipt is the baseline; do not claim a speedup until a repeatable comparison exists.
- A future query-level pool may use at most four independent queries, preserving the frozen query-set hash and output order. Keep provider calls as distinct lanes with separate per-server semaphores; start at one in-flight call per MCP server. In particular, serialize Svelte `npx` stdio calls because each currently starts a process and has a costly cold start. Raise a lane cap only after a bounded concurrency/replay test.
- Each query gets an isolated result; one lane failure is recorded, never silently dropped. Merge results and write the single run manifest serially after all workers settle. A partial run is not complete.
- Keep retrieval results marked untrusted candidate evidence. Do not inject raw MCP text into Ornith/ACE, create “gold” relevance labels, or warm Valkey centroid/query keys from unreviewed results. Cache writes remain a separate authorized, revision-qualified step with independent readback.
- CPU parsing, JSON normalization, checksumming, and source enrichment use measured bounded CPU pools. A larger system RAM budget or Node heap flag is not evidence that concurrency is safe; record RSS/heap, latency, timeout, and repeat-run behavior first.
- **GPU batch work is deferred.** Do not use a GPU for JSON, AST parsing, or MCP fanout. A later GPU batch enhancement must use an existing numerical executor/owner, frozen revisioned inputs, bounded batch/memory limits, CPU-oracle parity, operator resource approval, and its own OpenSpec/receipt. Do not stop or replace `:8090` without the existing GPU-window approval path.

The `.okf/indexes/feature-intelligence.yaml` policy defines PostgreSQL authority, logical lanes, rebuildable projections, executor roles, and projection receipts. It does **not** define Valkey/BitFrost cache policy, model KV state, or thread/concurrency limits; use the runtime rules in `AGENTS.md`/`CLAUDE.md` for those concerns.

## Vite 5173 and RabbitMQ startup diagnostics (2026-10-30)

- RabbitMQ startup failures were caused by development environment-file precedence: workspace `.env` supplied `localhost:5672` before the frontend-local `.env.local` setting `127.0.0.1:5673`. The runtime env loader now gives project-local development files the intended later precedence while preserving inherited process values. The operator confirmed RabbitMQ errors are fixed; the host-published broker port is `5673`.
- The `v8js.resource.active` JSON blocks are OpenTelemetry console metric exports, not Vite exceptions. `src/lib/server/observability/opentelemetry.ts` currently installs `ConsoleMetricExporter` whenever telemetry is enabled, with a default 60-second export interval. Do not interpret the metric dump itself as a crash or RabbitMQ failure.
- Current read-only probes returned HTTP 200 for `/`, `/api/health`, and `/demos/courtroom-sim`; the latter two and the root route responded promptly. This confirms those routes are responsive at the time of the probe, not every app feature.
- The pasted `load aborted during dev reload` / `Initialization aborted during dev reload` messages are emitted by `rabbitmq-manager-fixed.ts` when imports or channel/connection access are transiently unavailable during Vite reload; they are not themselves proof of a broker connection failure. The focused guard test initially failed before execution because importing the manager pulled in the required `ROTORQUANT_MODEL_PATH`; mocking the unused LLM provider boundary isolated the test, which now passes 2/2. This validates the logging guard, not live RabbitMQ processing.
- Vite PID 48052 showed 51,591 OS handles and about 1,191 MiB working set, stable across four samples over six seconds. The earlier `FSEventWrap` count near 51,238 indicates high filesystem-watch activity, but these observations do not identify the watched paths or prove a leak. The application source audit found at most two explicit `fs.watch` handles for the offline rewards/ledger pipeline; the separate Obsidian wiki watcher starts only through an authenticated explicit API action, and no such call appeared in the available Vite API log. Vite currently ignores selected model asset paths only. The Vite watcher set remains the leading candidate, not a proven cause.
- Keep the remaining watcher investigation read-only. Inventory the active watcher paths on a controlled Vite restart before changing ignore rules or disabling instrumentation. Do not restart Docker/RabbitMQ to address this issue.

### Current-session confirmation (2026-10-30)

- Read-only probes found Vite responding on `127.0.0.1:5173` (`/` and `/api/health` both HTTP 200), RabbitMQ host port `5673` open, and `5672` not accepting a connection. This is consistent with the corrected frontend-local broker URL; no RabbitMQ initialization error was observed in these probes.
- Vite processes are present, including PID `48052`; no process was restarted. These HTTP/TCP checks establish reachability only, not that every background integration is healthy.
- Treat the pasted OpenTelemetry `v8js.resource.active` blocks as metric export output. The earlier high `FSEventWrap` count remains an unlocalized watcher lead; do not change watcher settings until a bounded watcher-path inventory ties it to a specific source.

## Evidence projection outbox ownership (2026-10-30)

- `vector_outbox` is declared in Drizzle/bootstrap SQL but has no application writer or consumer in the scoped source audit; its `text` vector and generic JSON payload are not an evidence-projection contract.
- `outbox_events` is a shared action/acquisition fanout. Its current Qdrant handler reads the embedding from the event payload, targets `agent_memory_observations`, uses `wait: false`, and does not verify point readback. The worker marks rows published during claim and reopens them on handler errors; it is not suitable for evidence delivery/recovery unchanged.
- `atlas_projection_outbox` carries revision-bound packet/workspace changes, but the scoped audit found writers and proof scripts—not a durable projector consumer or evidence-specific retry/readback semantics.
- Keep PostgreSQL 18 canonical and Qdrant a projection. Do not add DDL or activate a consumer until a dedicated evidence contract is reviewed and proven with disposable PostgreSQL 18 and Qdrant fixtures; do not place float arrays in generic JSONB event payloads.
- The evidence upload route no longer embeds generated summaries directly into Qdrant `legal_documents`. Until a derived-summary PostgreSQL provenance and durable projection contract exists, the summary-vector diagnostic stage must remain `skipped`; this does not affect summary text generation or prove the separate chunk projection is durable.
- Evidence projection implementation draft: `evidence_vector_projection_outbox` is separate from `outbox_events` and `vector_outbox`. The upload persistence helper inserts the canonical vector, validates PostgreSQL readback, and records a reference-only event in one transaction; the worker reads the canonical row, resolves the lane through an injected alias resolver, and marks completion only after exact vector-checksum and identity-payload readback. Retry/backoff and retained dead-letter state are implemented as an unactivated library. The additive migration is registered `planned_sidecar`, was rehearsed on disposable PostgreSQL 18.4, and remains unapplied; no worker is scheduled, and no live row was projected. The PostgreSQL E2E passed 10/10 with stub model/Qdrant, including outage → retained retry → verified completion and populated/empty rollback checks. Production service readback and live activation remain blocked.

## Graph candidate and relation triage boundaries (2026-10-30)

- A relation-ownership triage CSV is an audit artifact comparing catalog relations, Drizzle declarations, migrations, and consumers. It is evidence for review, not proof that a relation is safe to alter or a migration plan.
- Python tuples, dictionaries, lists, or CSR adjacency are transport/computation structures only. Every graph export must retain canonical source identity, source/workspace revision, admitted snapshot identity, and checksums from authoritative records; computed ranks/clusters remain derived features.
- Do not wire live Neo4j exports through 8095 into WSL2 PageRank, spectral clustering, CUDA/CuTe, or ranking until snapshot/source lineage is admitted and a CPU retrieval baseline plus judged evaluation set exist. Scores cannot create identity or extra retrieval votes.
- Read-only PostgreSQL 18 recheck (2026-10-30): only `repo:root` has a row in `atlas_graphify_scope_repository_map_v1` or `atlas_repository_identity`; the six nested membership scopes have no canonical identity rows. Do not derive their `source_authority_repo_id` values or UUIDs from Git paths, remotes, or commits.
- `code_repos` is not a substitute identity authority: live PostgreSQL has one all-zero sentinel row and none of the six submodule names. Its live columns omit the `metadata` column declared by the checked-in manual creation SQL, which also seeds a different `local` sentinel. Do not adopt these rows as Atlas repository identities or repair this unrelated schema drift during Graphify admission.
- The live `atlas_packet_identity_registry_v1` has a `membership_repository_scope = 'repo:root'` constraint. Adding nested scope-map rows alone cannot admit nested packet identities; review the registry contract and migration ownership before proposing any change.
- The live authority table labels `01a1763a-4355-71d7-9b81-2c7a1814a41f` `SELECTED` with an operator receipt and `74d50c86-8194-45ea-8c3d-61aab737ef83` `LEGACY_IMPORTED`, matching the goal's treatment of 74d as historical only. Do not infer authority from recency or the legacy `graphify_executions.canonical_authority` flag. A fresh read-only audit proved 01a is the sole candidate whose 30,105 source bindings/checksums match the admitted workspace snapshot; the old owner preflight was stale and named 74d.
- The selected-owner audit now verifies the `graphify_execution_authority` row, workspace revision, operator, and receipt instead of trusting the legacy boolean; focused tests cover the stale-flag case. This proves execution/source-cohort currentness only. Both persisted graph snapshots remain `SUPERSEDED` with missing revision bindings/checksums; all 67,189 topology rows lack `graph_snapshot_hash`, `pagerank_run_id`, and `pagerank_contract_version`. Keep graph export, Stage 5, and topology promotion blocked.
- Do not add a hardcoded `repo:root` → `deeds-web-app` alias resolver: PacketKeyV2 is a pure key derivation, while repository admission is a separate persisted scope-map/identity check. The root identity and root scope mapping already exist; the six nested scopes lack canonical identities and an approved `source_authority_repo_id` convention. Focused PacketKeyV2/resolver/registry tests passed 25/25 and scope-map/admission planner tests passed 16/16; these prove contracts, not live nested mappings. Do not run the older execution-owner apply proposal: the explicit authority readback already selects 01a with an operator receipt; that does not clear G7/G8 or authorize seeding.

## Production hardening: service-lifecycle gates (2026-11-01)

- Service lifecycle is human-only until `ops.*` auth is real: no MCP/TRACE tool may stop/start/restart `:8090`, Ollama, Docker or any datastore (`requireToken` accepts any non-empty string). Agents may add read-only status tools or write a request record for a human. Embedding seed/backfill scripts must fail closed (no placeholder/hash vectors); normalize `OLLAMA_HOST=0.0.0.0` to `127.0.0.1:11434`. Full rule: `CLAUDE.md` § Production hardening.

## svelte-check upgrade and fast-check lanes (2026-11-03)

- `sveltekit-frontend` `svelte-check` upgraded 4.3.4 → 4.7.8; it now supports `--incremental` (disk cache of svelte2tsx output in `.svelte-kit`/`.svelte-check`) and `--tsgo`. 4.3.4 had neither flag.
- Lanes: `npm run check` stays the authoritative full gate. `npm run check:fast` (`svelte-check --incremental`, ~62 s warm / 344 s cold, covers `.svelte`, 0 errors) is the default smoke lane; `tsgo --noEmit` (`typecheck:native`, ~67 s) is TS/JS only in `scripts/verify/smoke-validation.mjs`; set `SMOKE_FULL_CHECK=1` for the full `svelte-check` (480 s timeout). Receipt lane values: `FAST_CHECK_PASSED` / `FULL_CHECK_PASSED`.
- Benchmark (full tsconfig): `--incremental` cold 344 s / warm 62 s; `--tsgo` 96 s; identical diagnostics. Upgrade surfaced 3 latent errors, fixed: Field.svelte (`Snippet<[{ id }]>`, `$props()` annotation), DetectiveBoard.svelte (installed `svelte-dnd-action`, store import path, replaced `.subscribe` with rune mirror).
- Evidence3DModal.svelte is unified with DepthReliefViewer.svelte (single renderer; displaced-surface raycasting, draggable pins, Orbit/Place/Undo/Clear toolbar, revision-matched depth guards; 20/20 unit tests, 0 svelte-check errors).
- Open items: Playwright E2E (`tests/e2e/evidence-relief-actions-diagnostic.spec.ts`) was blocked by a `localhost:5173` timeout; depth route still lacks byte-level SHA-256 verification against `depth_sha256`; 3D pins are session-local (temporary) and must not be persisted to Postgres/board state until the E2E diagnostic passes. Do not kill backend services (turbo, bifrost, llama-server) when recovering Vite.


## Parent Atlas End-to-End Alignment Update (2026-12-13)

- **EG2 FP32 Backfill & PG18 Canonical Authority (`legal_ai_db:5434`)**:
  - `scripts/atlas/build-eg2-index-batch-v1.mts` (`ON CONFLICT ... DO UPDATE SET embedding_fp32`) uses cosine-distance parity `(codebase_chunk_eg2_embeddings.embedding <=> EXCLUDED.embedding) <= 1e-4` (preserving `embedding` halfvec untouched; 44/44 passed in `build-eg2-index-batch-v1.apply-gate.test.mjs` + `eg2-reembed-batch-v1.test.mjs`).
  - `atlas_workspace_source_bindings` holds `27,120` content-reconciled `repo:root` bindings; `128,727` bound-eligible FP32 recovery rows exist (`4` `embedding_fp32` persisted so far, `135,287` `halfvec` intact); `18,437` `atlas_summary_layers`, `67,189` `atlas_topology_index`, `284,905` `codebase_chunk_index`.
  - `--apply` requires a quiet workspace (no concurrent edits during `readLatestLiveReadbackV1`) so `admSnap === scrSnap` holds. `:18094` GPU lease must be released via `scripts/manage-llama-8090-vram.ps1` when idle.
- **FlashAttention-2, SwiGLU MLP Chunking & Liger Kernel Alignment**:
  - FlashAttention-2 tiles `Q/K/V` in SRAM (`O(N^2)` attention matrix avoided), whereas Qwen2/Qwen4 **SwiGLU** MLPs expand hidden states (~`8/3 d` to `4d`) and spike activation VRAM during prefill and training.
  - **Inference**: use **Chunked Prefill** / bounded microbatching (`n_ubatch`) in `llama-server` / `Strata` to bound SwiGLU intermediate tensors on Colab L4/T4 and the local 8 GB RTX 3060 Ti.
  - **Training**: use **FlashAttention-2 + Liger Kernel** (fused RMSNorm/RoPE/SwiGLU + chunked linear cross-entropy) in the separate Qwen4 Unsloth Colab notebook; keep the GraphSAGE Colab notebook (`Parent_Atlas_EG2_Tree_PPR_MultiHead_Colab_v1.ipynb`) separate from Qwen4 serving/training.
- **cuTile, LoD, Nibble RPC, MRL AVX-512, gRPC & 13D/5D/4D Boundaries**:
  - `python/atlas_compute/cutile_kv_block_swap.py` maps chunked prefill/paged KV to `S2_MMAP_HOST_STAGE` (`LOD_1_5`/`LOD_6_14`/`LOD_15_20`) + `S3_CUTILE_BLOCK_INSERT`; `sveltekit-frontend/src/lib/server/atlas/contracts/gpu-runtime-abi-v1.ts` (`assertGpuRuntimeAbiPromotion`) gates any cuTile kernel on `real_target_execution` + `numerical_parity_passed` (`canonical_authority: false`).
  - `python/atlas_graph_runtime/step1_ast_obo_nibble_rpc_v1.py` packs 4-bit INT4 nibbles + `lsb0` bitmasks (`THV1` / PG18 `get_bit`) + Mode-7 LoD tiers into `ARPC` MsgPack/zlib BYTEA + Arrow IPC (`pg18_arrow_ipc_roundtrip_v1.py`). Outer gRPC/Protobuf (`:50053`) is transport framing only; `BYTEA` MRL (`768/512/256/128`), `ARPC`, and Arrow IPC remain separate versioned codecs.
  - `python/train_latent_autoencoder.py` (`atlas.latent-ae.768-512-256-128.v2`, `AVX512` CPU capability) remains `BLOCKED_FP32_NULL_VALUES` until PG18 `embedding_fp32` backfill completes. Keep the **13D retrieval ABI** unchanged (`FourHead` / `ContextManifest`) and keep Spearman $\rho$ + auxiliary 4D/5D topology coordinates in their own versioned topology envelope.
- **Qwen4 Colab / Distillation Discipline**:
  - Keep `Qwen4-35B-A3B` (Apache 2.0) teacher/challenger separate from `Ornith 1.5 35B` judge and `Gemma 4` student; repair the `resolve_model()` Ornith-only judge alias restriction with an explicit revision-bound registry; target a 300–500 reviewed gold evaluation corpus before SFT/on-policy KD; never insert raw Engram weights into PG18 `JSONB` or bypass `audit-p7-qlora-ppo-export.mjs` / `generate-qlora-data.mjs` gates.
- **Native C-ABI, GPU Residency, DuckDB/Parquet & LangGraph/EG2 Alignment (2026-12-14)**:
  - `packages/atlas-native-core/include/atlas_native_c_abi_v1.h` (`AtlasNativeCAbiV1`) isolates `CPU C11` (`atlas_backend_cpu_topk_v1.c`), `LibTorch cu128` (`atlas_backend_libtorch_v1.cpp`), and standalone `cuBLASLt cu128/cu130` (`atlas_backend_cublaslt_v1.cpp` + `atlas_cublaslt_kernels.cu` `nvcc` GPU L2-norm + canonical `score desc, ordinal asc` Top-K, `CUBLAS_COMPUTE_32F_PEDANTIC`, content-hashed `fnv1a_64` corpus cache). Verified `< 7.5e-8` 4-way parity (`docs/reports/native-cabi-parity-receipt-v1.json`); `CPU C11` wins below crossover (`1x100` `0.061ms`), `cuBLASLt cu130` hits `0.285ms` vs `458.061ms` CPU at `16x16384x768`.
  - `AtlasBufferDescriptorV1` (`atlas-buffer-descriptor-v1.ts`) enforces content-digest/generation/lease-bound GPU buffer lifecycles; `KERNEL_EXECUTOR_REGISTRY_V1` (`atlas-kernel-executor-registry.ts`) forbids silent `semantic_768_eg2_cpu_q8` <-> `semantic_768_eg2_trt_rtx_v1` substitution and keeps RAPIDS (`cuDF`/`cuML`/`cuVS`/`CAGRA`) in WSL2/Linux.
  - LangGraph (`:8091`) stays CPU-only orchestration: `embed_query()` verifies `EG2 :8094` `model_id` and `768`D dict output, and `resolve_persisted_checkpoint_binding` prefers server-side PG18 `langgraph_py` metadata (`AsyncPostgresSaver`).
  - `scripts/atlas/project-openspec-workboard-parquet-v1.py` projects `14,171` OpenSpec tasks to `677.7 KB` Zstd Parquet queried via `DuckDB v1.5.3`; `scripts/atlas/ast-chunk-keyed-map-v1.mjs` binds `--workspace-revision` and `--source-ref`; `LiteRT.js` (`@litertjs/core`) covers browser WebGPU/Wasm/XNNPack, while server CPU/sparse paths pair CSR postings with 128-bit SSE / 256-bit AVX2 / 512-bit AVX-512 alignment.

## Tuple Creation, Bitset/Nibble Synthesis, PyTorch, XGBoost-CUDA & Cosine/Dot Rules (2026-12-20)

- **Tuple creation & promotion (`OntologyLinkedTupleV1`):** KNN proximity, KMeans/E-means clusters, `20x20` SOM BMU collisions, 4D manifold coordinates, and spectral gaps produce **`PROPOSAL_ONLY`** hypotheses (`canonicalAuthority: false`). Promoting a tuple or `TaxonomyAssignmentCandidateV1` requires `labelKind='ontology'`, a resolvable `conceptId`, non-empty verified `evidenceRefs` with exact source/workspace revisions, and the admission gate (`grounded-ontology-linked-tuple-admission-v1.ts` / `taxonomy-candidate-producer-v1.ts`). Leave missing `community`/`graph`/`lexical` scores `null` rather than fabricating them.
- **Array building & `PFB1` bitset / bitmask / byte / nibble / LSB0 synthesis:** Use canonical `PFB1` (`104B` little-endian header, magic `PFB1`, `schema_version=1`, LSB0 bitset packing, 4-bit nibbles, **zeroed unused tail bits** in the final bitset byte, **zeroed high nibble** in the final nibble byte for odd candidate counts, verified SHA-256). Build CSR graph arrays via `fastJsonToCSR` (`simdjson-bridge.ts`, runtime dispatch `icelake` AVX-512 → `haswell` AVX2 → `westmere` SSE4.2 → `fallback` scalar) using **tuple edge arrays `[[u, v, weight?], ...]`** or adjacency lists `[[v1, v2], ...]` (never object-shaped `{src,dst}` edges, which silently yield `numEdges: 0`). Use cross-realm-safe `ArrayBuffer.isView` checks for `Uint32Array`/`Uint8Array` AST spans (`fastJsonValidateAstSpans`).
- **PyTorch, XGBoost-CUDA & cosine vs. dot-product relations:** Never treat raw dot product as cosine similarity — verify explicit unit L2 normalization (or compute exact FP64 cosine in the CPU oracle) before comparing `embedding <=> vector` or edge scores. Keep `FourHeadAtlasRankerV1(13)` as the primary ranking owner and **XGBoost-CUDA** (`atlas_xgboost_grouped_ranking_v1.py`) strictly as an isolated challenger until held-out evaluation proves gain. All PyTorch/CUDA/XGBoost-CUDA runs require an authorized GPU lease (idle `:8090` `/slots` on the 8 GiB card), pinned feature/model revisions, and CPU-vs-GPU numerical parity receipts; keep `cosine` `null` when vectors are unavailable rather than substituting PageRank or heuristic scores.

## Wave 16 Key Findings: OpenSpec Summary Fabric, DSPy/LDA, Identity & Prefill Tournament (2026-12-21)

- **EG2 `v3` & `:8100` restored (`16de695ff81`):** `eg2-cpu-query-compat-receipt-v3.json` (`sha256:201a005b...`) pins `:8094` `ddb23431...`/`7d7a1006...` across all 5 pin surfaces; `v2` (`b231e00c...`) preserved untouched; live `:8100/health` = `READY_EG2`.
- **Live PG18 `public.openspec_task_summary_v1` (`7,989` rows, `canonical_authority=false`):** `EXTRACTIVE: 7,788` (`120` distinct clusters; `emeans`/`som_x`/`topo_x_cosine`/`topo_z_som` populated, `topo_y_graph: 18`, `lsp_language: 789`, `topo_w_authority: NULL`), `ORNITH: 201` (`59` distinct clusters; `0/17` OAK-08 `termId` leaks, `0/201` biology drift after `ATLAS_GLOSSARY_HINT`, `sha256:4f90aa5f...`). `openspec_task_validation_receipt_v1` = `0` rows. Drizzle declarations live in `sveltekit-frontend/src/lib/server/db/schema/openspec-task-summary.ts` (`tsc --strict` clean; pending scratch `drizzle-kit pull`).
- **OAK-08 quarantine gotcha:** `oak08-duplicate-conflicts-review-v1.json` keys conflicts by **`termId`** (not `id`). Always fail closed if `len(conflicted) < conflictCount`.
- **`TASKSUM-IDENTITY-01` verified join (`BEGIN READ ONLY`):** `blockHash` **DOES** match `openspec_task_source_index_v1.task_hash` on **`6,632 / 7,788` (`85.2%`)** (`openspec`: `5,543/6,301`, `sveltekit-frontend/openspec`: `558/596`, `legal/openspec`: `531/830` hash / `0/830` ref, `other`: `0/61`). Normalizing `^legal/openspec/` → `openspec/` lifts `legal/openspec` `source_ref` matches **`0 → 483 / 830`** (`5,885/7,788 = 75.6%` total). `kanban_tasks.source_refs` LIKE matches `3,222 / 7,788` (`41.4%`).
- **DSPy / LDA owner (`python/parent_atlas_dspy_repair.py`, `90/90` pytest):** added `extract_cluster_subthemes_lda_v1()` (`DEFAULT_ATLAS_LDA_STOP_WORDS`: `45` terms), `build_cluster_subtheme_summary_program_v1()`, and `POST /v1/cluster-subthemes` (`<= 2 MB`, fail-closed `422`, `PROPOSAL_ONLY`; live `:8122` not restarted). All `120/120` clusters indexed read-only (`sha256:8125a272...`, `22` with Ornith sub-themes).
- **DAG prefill tournament (`cb447e0d345`, `writes: 0`):** MCP `recommend_kanban_dag_prefill_algorithm` returns `KAHN_STABLE_TOPOLOGICAL_ORDER` on `workboard-feature-utility-fabric` (`31` tasks) and fails closed (`COHORT_LIMIT_EXCEEDED`) on `>=204`-task cohorts. Active `atlas_symbol_registry` (`24,074` names `>=5` chars) hits **`6,682/7,788` (`85.8%`)** `EXTRACTIVE` & **`195/201` (`97.0%`)** `ORNITH`. `DAG_SAFE_FIRST` correlates negatively with lexical (`-0.3185`) and semantic (`-0.2325`) rankers; **`HYBRID_FUSED_RRF`** bridges both (`+0.6142` / `+0.2678`).
- **Symbol/OBO de-skew & compression:** stripping `sveltekit-frontend/` in `build-symbol-obo-domain-crosswalk-v1.py` rescued `8,127` symbols from `ATLASDOM:frontend` (`78.6% → 50.2%`). TF-IDF float32 → unsigned 4-bit nibbles: `703,904 B → 87,988 B` (`8.0×`, `cosine: 0.995976`); Polars ZSTD Parquet on Neo4j GraphRAG: `41.01×`.
- **VRAM gate (unchanged):** RTX 3060 Ti at **`7,681 / 8,192 MiB` used (`344 MiB` free)** while `:8090` is resident — keep QLoRA SFT, ATen CUDA, cuGraph/cuVS, and cuTile SIMT jobs gated behind operator-authorized `:8090` VRAM release or Colab offload.

