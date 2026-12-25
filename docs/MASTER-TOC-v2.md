# Parent Atlas Master TOC (V2)

> Generated projection from `docs/reports/document-governance-registry-v2.json`.
> This file is navigation, not canonical architecture or supersession authority.

Registry checksum: `964a53f74ca4dcc05cee3727e02de24fe7a10f30c0d7f667ea98c0bb0f52ea38`

## Revision definitions (canonical; identity is exact, not inferred)

| Term | Definition | Owner |
| --- | --- | --- |
| `sourceRevision` | `sha256:<64 lowercase hex>` = SHA-256 of the exact UTF-8 bytes of one source file. No decoding, newline normalization, or reserialization. Empty content is rejected. | `sveltekit-frontend/src/lib/server/atlas/identity/code-source-revision-v1.ts` (`deriveCodeSourceRevisionV1`, schema `atlas.code.source-revision.v1`) |
| `contentDigest` | The bare 64-hex digest behind `sourceRevision`, without the `sha256:` prefix. | same as above |
| `byteLength` | UTF-8 byte count of the exact bytes hashed. | same as above |
| `workspaceRevision` | `sha256:` over a sorted manifest of `(sourceRef, sourceRevision, contentDigest, byteLength, gitBlobOid)` for the indexed source set. Git base commit/tree and `dirty` are recorded as provenance, not digested. Non-authoritative (`canonicalAuthority:false`). Known gap: files skipped for size, encoding, or read errors are not digested (see `codex.md`). | `sveltekit-frontend/src/lib/server/atlas/identity/workspace-source-binding-v1.ts` and `.../atlas/indexing/workspace-revision-origin-runtime-v1.ts` |
| Not interchangeable | `sourceRevision` ≠ `workspaceRevision` ≠ `codebase_chunk_index.content_hash` ≠ `packet_key`. Never compare across grains or namespaces. | — |

## Retrieval and indexing glossary

- [Parent Atlas ingestion and agent integrations glossary](.okf/architecture/parent-atlas-ingestion-agent-integrations-glossary-v1.md) — detailed definitions and authority boundaries.

| Term | Definition | Current role / boundary |
| --- | --- | --- |
| `Firecrawl` | Optional web crawl/fetch acquisition; retain provider, URL, time, and content digest. | Acquisition only; not source admission. |
| `BeautifulSoup` | Python HTML/XML tree parser for already acquired markup. | Parsing/extraction only; it does not fetch pages. |
| `n-gram` / `trigram` | N adjacent tokens/characters; `pg_trgm` provides PostgreSQL three-character similarity/pattern operators. | Feature/fuzzy lexical path, distinct from FTS. |
| PostgreSQL FTS | Built-in `tsvector` queries ranked by `ts_rank`/`ts_rank_cd`. | Existing lexical lane; not strict Okapi BM25. |
| `BM25` | Term-frequency/inverse-document-frequency ranking. | The compatibility-named `bm25-search.ts` path uses PostgreSQL FTS (`tsvector` / `ts_rank`); do not infer a separate BM25 index or production `pg_search` owner without caller evidence. |
| `pgvector` (768-D) | PostgreSQL vector types/operators and approximate-neighbor index (`HNSW`) storing 768-D vectors in `codebase_chunk_index.content_embedding_768`. | Canonical dense store. 384-D truncation is deprecated/prohibited. |
| `semantic_768` | The canonical 768-dimensional dense representation in PostgreSQL (`codebase_chunk_eg2_embeddings` for active EG2 FP32; legacy EG1 in `codebase_chunk_index.content_embedding_768`). | Verify live row counts via `produce-semantic-owner-evidence-v1.mjs` (latest readback: `146,572` qualified EG2 FP32 rows / `241,590` chunks; historical EG1 count `219,998` is superseded). 384-D is legacy; `atlas_packets.embedding` is non-canonical. |
| `KMeans 768` | GPU (RAPIDS cuVS) or CPU clustering operating on 768-dimensional dense semantic vectors. | Unsupervised topology over `semantic_768`; centroids and assignments must be 768-D, never 384-D. |
| `EmbeddingGemma` (Ollama) | Canonical 768-D dense embedding provider on port 11434. Approved models: `embeddinggemma:latest` (GPU) & `embeddinggemma-cpu:latest` (CPU, cosine ~0.9999). | ⚠️ **PROHIBITED**: `embeddinggemma2:q8_0` produces an orthogonal vector space (cosine ~0.00) and MUST NOT be used with the existing 768-D corpus. |
| AST / structural search | Abstract syntax tree observations describe parsed program structure and source spans; they are distinct from semantic embeddings. | Use exact source bytes, parser/version, and byte-span evidence; AST matches nominate evidence, not truth or relevance labels. |
| Top cosine similarity | Order normalized vectors by descending cosine similarity (equivalently ascending cosine distance when defined as `1 - similarity`). | A dense-lane candidate score, not calibrated relevance or RRF; exact-rescore only the bounded candidate set when required. |
| Inverse candidate LUT | A derived reverse lookup from an exact identity key or `(packetKey, sourceRef, sourceRevision)` tuple to an ordinal in a verified candidate map. | `buildCandidateReverseIndexV1`; rebuildable and non-authoritative. This is not reciprocal/inverse cosine scoring. |
| Qdrant snapshot / upsert | Snapshot captures collection state; upsert replaces point state for an ID. | Rebuild from qualified canonical rows; verify full payload/vectors and readback before cutover. |
| Hash map / dictionary | In-memory key/value lookup. | Cache/lookup only; not durable identity, uniqueness, or admission. |
| Bag-of-words / n-gram | Sparse term counts / adjacent token-or-character features. | Lexical feature representations with versioned tokenization. |
| Tuple / graph | Typed record / nodes and typed edges. | Graph projections require evidence-bound edge admission; similarity is not ontology. |
| Matrix / tensor / GEMM / cuBLAS | Dense numeric arrays and GPU matrix multiplication. | Numeric execution only; dtype/layout/revision and parity remain explicit. |
| `rg` / `sed` | Ripgrep search / stream editing. | Source-navigation utilities, not parsers or canonical indexers. |
| RAPIDS / cuVS / cuGraph | GPU data processing / vector search / graph analytics libraries. | Optional executors over frozen qualified inputs, never canonical owners. |
| NetworkX | Python graph construction and algorithms, used here as a CPU reference/parity oracle. | Compare against the same frozen, source-qualified graph and stable node/edge mapping; not canonical storage. |
| cuGraph / RAPIDS | RAPIDS cuGraph provides GPU graph algorithms; RAPIDS is the larger GPU data-science library family. | GPU challenger to CPU graph results; require graph-revision binding and numerical/ordering parity before use. |
| cuVS CAGRA | GPU approximate-nearest-neighbor search using a graph-based index. | Optional dense executor/projection; not Neo4j, not graph truth, and not an extra semantic RRF vote. |
| RTX | NVIDIA GPU hardware (workstation target: RTX 3060 Ti, 8 GiB VRAM). | A compute resource, not an algorithm, datastore, or proof that a GPU kernel ran. |
| Latent topology | Derived low-dimensional coordinates, clusters, or neighborhood structure computed from a versioned feature/embedding matrix. | Advisory topology only; cannot create identity, source authority, relevance labels, or canonical graph edges. |
| K-Means | Unsupervised clustering that assigns vectors to centroid-defined groups. | Cluster membership can prefilter or add a feature; it is not a relevance rank, canonical ordinal, or evidence of related source facts. |
| RRF | Reciprocal Rank Fusion combines ranked candidate lists using rank-based contributions (commonly `1 / (k + rank)`). | SearchRuntime owns final fusion; same-logical-lane executors are deduplicated to one vote. |
| MCP search | A model-context-protocol tool call that searches a named evidence source (for example packet, KAG, or compact ACE search). | Tool discovery/invocation is not the same as SearchRuntime fusion; returned candidates still require canonical identity/revision qualification and ACE admission. |
| ACP | This repository's typed agent/tool registry and invocation/control surface. | Carries bounded tool requests/results; it does not grant canonical write authority or establish evidence provenance. |
| A2A | Agent-to-Agent discovery/delegation, exposed in this app through the agent-card and task interfaces. | Orchestration/control projection only; delegated results must return through canonical evidence and authorization gates. |
| Agentic dense search / LUT | Dense candidate retrieval plus identity, revision, evidence, and tool-permission checks. | Advisory routing; one semantic vote, no direct mutation authority. |

## Retrieval and learning distinctions

| Method / owner | What it does | Boundary and proof requirement |
| --- | --- | --- |
| Candidate generation: lexical, AST, dense KNN | Finds a bounded candidate set from names, text, syntax, or vector similarity. | SearchRuntime normalizes and deduplicates candidates; alternative semantic executors (Qdrant, exact cuVS, CAGRA) remain one logical semantic vote. |
| PCA / truncated SVD | Unsupervised low-rank projection or approximation of a frozen feature/vector matrix. | A representation challenger, not a relevance learner; compare numerical correctness, snapshot identity, and Recall@K against the full-dimensional exact baseline. |
| K-Means / SOM | Unsupervised clustering or topology over qualified numeric features. | Can propose routing or neighborhood features; cluster labels are not ordinal relevance, identity, or additional retrieval votes. |
| Naive Bayes / logistic regression / XGBoost / MLP | Supervised classification or ranking from labeled query-candidate examples. | Requires independently reviewed labels, query-grouped held-out evaluation, leakage controls, and an advisory shadow gate before promotion; no synthetic-label production claims. |
| HMM / query intent | Models sequential or intent state to select tools, budgets, or retrieval lanes. | Routing only; it does not establish candidate relevance or rewrite canonical identity. |
| Did-you-mean / keyword suggestions | Offers lexical alternatives for a query. | Keep suggestions explicit and user-visible; do not silently mutate the original query or evidence identity. |
| Neo4j / NetworkX / cuGraph | Neo4j is a relationship projection; NetworkX can serve as a CPU reference; cuGraph is an optional GPU executor. | Compare the same frozen graph revision and node/edge mapping; preserve typed edge direction. N-ary facts require role-labeled incidence, not arbitrary pair flattening. |
| Trilinear / tricubic interpolation | Interpolates values on a defined regular grid or qualified topology. | Not a generic embedding ranker, Top-K method, or quantum computation; require explicit grid coordinates, boundary rules, and error evaluation. |
| Tang-inspired low-rank sampling | Samples a low-rank approximation under a specified data-access model. | Not drop-in Top-K; qualify l2-sampling assumptions and include preprocessing and query costs before an Atlas challenger. |
| Quaternion / QVM | Quaternion algebra can represent rotations; QVM provides math and interoperability utilities. | Atlas embeddings are not rotations by default; trait interoperability does not prove zero-copy. Defer without a rotation-specific workload. |
| Node-API / native bridge | Stabilizes the Node-facing addon ABI across supported Node versions. | Does not stabilize LibTorch, CUDA, TensorRT, or other C++ ABIs; qualify toolchain, dependencies, device, and buffer lifetime separately. |
| MLP / probability output | A learned model can score a fixed candidate pool. | Sigmoid/softmax scores are not automatically calibrated; use held-out calibration and retain deterministic RRF fallback and evidence admission. |
| AlphaGo / TabFM research analogies | External research can suggest evaluation methods or experiments. | AlphaGo self-play is not Atlas unsupervised learning; evaluate a named TabFM configuration only on a frozen, independently labeled Atlas dataset. |

These methods are separate experiment stages: candidate generation → deterministic fusion → optional feature/reranking challengers → source qualification → ContextManifest admission. A passing fixture or algorithm test does not prove live corpus quality or production integration.

## Repository directory analysis and audit glossary

| Term | Meaning | Owner / safe interpretation |
| --- | --- | --- |
| Physical directory count | Directories present on disk, including untracked and ignored trees, under the stated root and traversal policy. | Do not compare with Git path-prefix counts unless root, depth, symlink behavior, and exclusions match. |
| Tracked directory count | Unique parent-path prefixes derived from `git ls-files` at a stated revision. | Counts versioned paths only; it is not a count of all physical directories. |
| Ignored directory | A path excluded by Git ignore rules; verify an exact path with `git check-ignore -v`. | Ignore status does not mean generated, safe to delete, or unused. Keep ignored/model/dependency bytes separate from source-corpus statistics. |
| Directory inventory | A bounded census of paths, file counts, bytes, extensions, tracked/ignored state, and declared exclusions. | `scripts/atlas/audit-ignored-directories.mjs` emits diagnostic reports and task candidates; it is not a canonical index writer. |
| Directory role map / card | Derived labeling such as `source`, `tests`, `migrations`, `generated_reports`, `build_cache`, or `binary_artifact`, with owner and search policy. | `docs/reports/directory-analysis-report.md` is dated 2026-05-16; treat as historical until regenerated and bound to a current workspace revision. A card is not authority to move/archive content. |
| Directory relevance | Evidence-weighted assessment using tracked source, imports/callers, tests, runtime/deployment references, ownership, and recent activity. | File count or byte size alone cannot establish relevance, production status, or deletion eligibility. |
| Dev / test / production classification | Role inferred from explicit package scripts, service manifests, runtime callers, deployment config, and proof receipts. | A folder name, test fixture, historical checkbox, or successful build alone is insufficient to call a capability production-live. |
| Generated graph / ignored JSON | A derived snapshot or cache with a producer, input revision, digest, freshness, and known consumers. | Keep out of tracked source totals unless separately reported; stale or ignored graphs are not live ownership evidence. |
| Directory LUT | Proposed lookup from directory identity/path to derived directory metadata or candidates. | `atlas_directories` is schema scaffolding in the recorded audit: no qualified producer/reader/population caller was found, and source/workspace revision evidence is missing. Do not treat it as a populated search index. |
| OpenSpec ledger vs. workboard | `tasks.md` records task claims and evidence; the generated workboard summarizes them for navigation. | The workboard is a projection, not a second status authority; a checked box is not production proof without its acceptance evidence. |

Directory audit owners and evidence: `scripts/atlas/audit-ignored-directories.mjs`, `scripts/atlas/audit-hidden-directory-kanban.mjs`, `openspec/changes/parent-atlas-canonical-directory-ingestion-fabric/tasks.md`, and `docs/reports/directory-analysis-report.md`. Do not run an apply-capable refresh or infer archive/delete permission from a directory inventory.

## Canonical source documents

- [.claude/CLAUDE.md](.claude/CLAUDE.md) — CLAUDE_INSTRUCTIONS — `13bc6179f4ad`
- [AGENTS.md](AGENTS.md) — AGENT_INSTRUCTIONS — `4b47f49496cf`
- [claude.md](claude.md) — CLAUDE_INSTRUCTIONS — `ff29143481a8`
- [llm/claude.md](llm/claude.md) — CLAUDE_INSTRUCTIONS — `fdcdba7c73d7`
- [mcp-server-mcp/CLAUDE.md](mcp-server-mcp/CLAUDE.md) — CLAUDE_INSTRUCTIONS — `1707a6375458`
- [mcp-server-mcp/documentation/docs/20-instructions/.generated/agents.md](mcp-server-mcp/documentation/docs/20-instructions/.generated/agents.md) — AGENT_INSTRUCTIONS — `d2a3fb0c935c`
- [mcp-server-mcp/tools/instructions/AGENTS.md](mcp-server-mcp/tools/instructions/AGENTS.md) — AGENT_INSTRUCTIONS — `d2a3fb0c935c`
- [sveltekit-frontend/.github/claude.md](sveltekit-frontend/.github/claude.md) — CLAUDE_INSTRUCTIONS — `95ca700f3ccf`
- [sveltekit-frontend/AGENTS.md](sveltekit-frontend/AGENTS.md) — AGENT_INSTRUCTIONS — `cad0382cca39`
- [sveltekit-frontend/CLAUDE.md](sveltekit-frontend/CLAUDE.md) — CLAUDE_INSTRUCTIONS — `b4f627a19269`
- [sveltekit-frontend/scripts/AGENTS.md](sveltekit-frontend/scripts/AGENTS.md) — AGENT_INSTRUCTIONS — `6dc76921686e`
- [sveltekit-frontend/src/lib/server/graph/AGENTS.md](sveltekit-frontend/src/lib/server/graph/AGENTS.md) — AGENT_INSTRUCTIONS — `1b0dea36f78b`
- [sveltekit-frontend/src/mcp/AGENTS.md](sveltekit-frontend/src/mcp/AGENTS.md) — AGENT_INSTRUCTIONS — `19dcc918a267`

## AGENTS.md by directory scope

> Navigation only. Each file governs its own directory subtree; a deeper instruction file takes precedence for its subtree.

- [./AGENTS.md](AGENTS.md) — `4b47f49496cf`
- [mcp-server-mcp/documentation/docs/20-instructions/.generated/AGENTS.md](mcp-server-mcp/documentation/docs/20-instructions/.generated/agents.md) — `d2a3fb0c935c`
- [mcp-server-mcp/tools/instructions/AGENTS.md](mcp-server-mcp/tools/instructions/AGENTS.md) — `d2a3fb0c935c`
- [sveltekit-frontend/AGENTS.md](sveltekit-frontend/AGENTS.md) — `cad0382cca39`
- [sveltekit-frontend/scripts/AGENTS.md](sveltekit-frontend/scripts/AGENTS.md) — `6dc76921686e`
- [sveltekit-frontend/src/lib/server/graph/AGENTS.md](sveltekit-frontend/src/lib/server/graph/AGENTS.md) — `1b0dea36f78b`
- [sveltekit-frontend/src/mcp/AGENTS.md](sveltekit-frontend/src/mcp/AGENTS.md) — `19dcc918a267`

## Canonical topics

- No document currently declares an explicit canonical topic owner.

## Architecture index

- [Parent Atlas Architecture TOC V2](architecture/ARCH-TOC-v2.md) — complete navigation, workstation owner map, and explicit temporal snapshot receipts.
- [SvelteKit Frontend TOC](architecture/sveltekit-frontend-toc.md) — routes, server boundaries, Parent Atlas integration, build configuration, and validation entry points.
- [Deferred dense-search session TODO](reports/sessions/MASTER-FEATURE-TODO-2026-05-20-pgvector-embeddinggemma-agentic-dense-search-todo.md) — historical task notes; consult current OpenSpec owners for status.
- [Embedding Dimension Policy (Corrected)](architecture/CORRECTED-embedding-dimension-policy.md) — canonical 768-D policy replacing 384-D truncation assumptions.

## EmbeddingGemma and pgvector 768-D Policy (embeddinggemma_toc)

> [!CAUTION]
> **CRITICAL MODEL & DIMENSION COMPATIBILITY GATEWAY**
>
> - **Canonical Vector Dimension**: `768-D` (`semantic_768`).
>   - Canonical Truth Store: PostgreSQL `codebase_chunk_index.content_embedding_768` (pgvector 768).
>   - Rebuildable ANN Mirror: Qdrant `codebase_chunks_768` (vector size 768, cosine distance).
>   - Prohibited / Deprecated: `384-D` truncation is obsolete. Zero-row 384-D columns are archived. Never insert 384-D vectors or truncate 768-D vectors.
> - **KMeans Clustering**: Must operate on `768-D` dense embeddings (`kmeans768`), using RAPIDS cuVS (GPU) or CPU KMeans over `semantic_768`, never on 384-D.
> - **Approved Ollama Models (`:11434`)**:
>   - `embeddinggemma:latest` — Primary canonical GPU model (768-D, L2-normalized).
>   - `embeddinggemma-cpu:latest` — Approved CPU fallback (768-D, cosine similarity ~0.9999 vs GPU).
> - ⚠️ **STRICT PROHIBITION — EmbeddingGemma 2 (`embeddinggemma2:q8_0`)**:
>   - Testing on `:11434` confirmed that `embeddinggemma2:q8_0` produces vectors in an **orthogonal embedding space** to `embeddinggemma:latest` (cosine similarity $\sim 0.00$).
>   - Querying or indexing with `embeddinggemma2` destroys pgvector/Qdrant cosine retrieval across the existing corpus.
>   - `embeddinggemma2` is strictly forbidden unless an atomic database-wide re-embedding migration is executed.

## Code Capability Knowledge and Agentic DAG Retrieval

- [Code-symbol semantic retrieval](architecture/code-symbol-semantic-retrieval-v1.md) — typed, source-grounded symbol evidence and existing DAG/OaK ownership boundaries.
- [Repo-local capability-card contract](.okf/indexes/code-capability-knowledge-v1.yaml) — design-only `spec.card_kind` projections; canonical identity remains with Parent Atlas.
- [CODE-KNOW-01..18](../openspec/changes/parent-atlas-compiler-semantic-graph-resolution/tasks.md) — open schema, evidence, transport, and admission gates; no datastore writes authorized.

## Historical chunk resolution & revision qualification

- [Historical chunk resolver V2](reports/historical-chunk-resolver-receipt-v2.json) — `sha256:2e3ebc1844278e66b37e2e70517f507bf99fcac35b096a04f688a99c6cd3bef4` — 38 verified current, 0 historical, 11 mismatched. Rebuild cohort: 12.
- Lineage safeguard: stale chunks matching older revisions are strictly prohibited from current repair (`eligibleForCurrentRepair: false`).

## Architecture documents

- [_bitfrost_fsm_index](docs/architecture/_bitfrost_fsm_index.md) — UNCLASSIFIED
- [_cuda_rtx_toc](docs/architecture/_cuda_rtx_toc.md) — UNCLASSIFIED
- [_qdrant_ann_pipeline_toc](docs/architecture/_qdrant_ann_pipeline_toc.md) — UNCLASSIFIED
- [_taxonomy_oak_graphrag_index](docs/architecture/_taxonomy_oak_graphrag_index.md) — UNCLASSIFIED
- [_topology_classifier_index](docs/architecture/_topology_classifier_index.md) — UNCLASSIFIED
- [ACP-GEMMA4-MEMORY-HIERARCHY](docs/architecture/ACP-GEMMA4-MEMORY-HIERARCHY.md) — UNCLASSIFIED
- [ACP-TELEMETRY-DAILY-GRAPHIFY-FLOW](docs/architecture/ACP-TELEMETRY-DAILY-GRAPHIFY-FLOW.md) — UNCLASSIFIED
- [AGENTIC-ERROR-FIXING-ARCHITECTURE](docs/architecture/AGENTIC-ERROR-FIXING-ARCHITECTURE.md) — UNCLASSIFIED
- [AGENTIC-ERROR-FIXING-DIMENSIONAL-MODEL](docs/architecture/AGENTIC-ERROR-FIXING-DIMENSIONAL-MODEL.md) — UNCLASSIFIED
- [agentic-error-proposal-flow](docs/architecture/agentic-error-proposal-flow.md) — UNCLASSIFIED
- [agentic-openspec-tasks-error-fixing-playbook](docs/architecture/agentic-openspec-tasks-error-fixing-playbook.md) — UNCLASSIFIED
- [atlas-feature-taxonomy-sveltekit-draft](docs/architecture/atlas-feature-taxonomy-sveltekit-draft.md) — UNCLASSIFIED
- [atlas-hybrid-retrieval-rpc-fabric-v1](docs/architecture/atlas-hybrid-retrieval-rpc-fabric-v1.md) — UNCLASSIFIED
- [atlas-oak-gepa-alignment-v1](docs/architecture/atlas-oak-gepa-alignment-v1.md) — UNCLASSIFIED
- [atlas-python-environment-routing](docs/architecture/atlas-python-environment-routing.md) — UNCLASSIFIED
- [atlas-retrieval-parity-admission-gates-v1](docs/architecture/atlas-retrieval-parity-admission-gates-v1.md) — UNCLASSIFIED
- [atlas-store-ownership-and-derived-representations-v1](docs/architecture/atlas-store-ownership-and-derived-representations-v1.md) — UNCLASSIFIED
- [atlas-topic-identity-read-model-v1](docs/architecture/atlas-topic-identity-read-model-v1.md) — UNCLASSIFIED
- [atlas-work-items-design-v1](docs/architecture/atlas-work-items-design-v1.md) — UNCLASSIFIED
- [README](docs/architecture/autoencoder/README.md) — UNCLASSIFIED
- [bounded-tool-gateway-implementation](docs/architecture/bounded-tool-gateway-implementation.md) — UNCLASSIFIED
- [CANONICAL-PACKET-WIRING-BLUEPRINT](docs/architecture/CANONICAL-PACKET-WIRING-BLUEPRINT.md) — UNCLASSIFIED
- [canonical-tool-catalog](docs/architecture/canonical-tool-catalog.md) — UNCLASSIFIED
- [code-symbol-semantic-retrieval-v1](docs/architecture/code-symbol-semantic-retrieval-v1.md) — ACTIVE_SUPPORTING
- [codebase-memory-mcp-cli-and-atlas-alignment-v1](docs/architecture/codebase-memory-mcp-cli-and-atlas-alignment-v1.md) — UNCLASSIFIED
- [cold-warm-hot-packet-lifecycle](docs/architecture/cold-warm-hot-packet-lifecycle.md) — UNCLASSIFIED
- [compressed-semantic-geometry](docs/architecture/compressed-semantic-geometry.md) — UNCLASSIFIED
- [consolidation-and-schema-alignment](docs/architecture/consolidation-and-schema-alignment.md) — UNCLASSIFIED
- [consolidation-and-schema-migration-checklist](docs/architecture/consolidation-and-schema-migration-checklist.md) — UNCLASSIFIED
- [CORRECTED-embedding-dimension-policy](docs/architecture/CORRECTED-embedding-dimension-policy.md) — UNCLASSIFIED
- [couchdb-mapreduce-atlas-ingestion](docs/architecture/couchdb-mapreduce-atlas-ingestion.md) — UNCLASSIFIED
- [cuda134-simt-container-v1](docs/architecture/cuda134-simt-container-v1.md) — UNCLASSIFIED
- [CUVS-DOCKER-IMPLEMENTATION-CHECKLIST](docs/architecture/CUVS-DOCKER-IMPLEMENTATION-CHECKLIST.md) — UNCLASSIFIED
- [CUVS-INSTALLATION-WINDOWS-RESEARCH](docs/architecture/CUVS-INSTALLATION-WINDOWS-RESEARCH.md) — UNCLASSIFIED
- [CUVS-QUICK-REFERENCE](docs/architecture/CUVS-QUICK-REFERENCE.md) — UNCLASSIFIED
- [CUVS-RESEARCH-SUMMARY](docs/architecture/CUVS-RESEARCH-SUMMARY.md) — UNCLASSIFIED
- [DAG-ACP-OPEN-MEMORY-WIRING](docs/architecture/DAG-ACP-OPEN-MEMORY-WIRING.md) — UNCLASSIFIED
- [deepseek-engram-architecture-search](docs/architecture/deepseek-engram-architecture-search.md) — UNCLASSIFIED
- [DOMAIN-CLASSIFICATION-TAXONOMY](docs/architecture/DOMAIN-CLASSIFICATION-TAXONOMY.md) — UNCLASSIFIED
- [domain-registry-contract-v1](docs/architecture/domain-registry-contract-v1.md) — UNCLASSIFIED
- [DRIZZLE-TOC](docs/architecture/DRIZZLE-TOC.md) — UNCLASSIFIED
- [dual-lane-hot-brain-cold-queue](docs/architecture/dual-lane-hot-brain-cold-queue.md) — UNCLASSIFIED
- [engram-plugin-memory-support](docs/architecture/engram-plugin-memory-support.md) — UNCLASSIFIED
- [feature-consolidation-review-queue](docs/architecture/feature-consolidation-review-queue.md) — UNCLASSIFIED
- [feature-to-source-next-gates-v1](docs/architecture/feature-to-source-next-gates-v1.md) — UNCLASSIFIED
- [gemma4-bounded-tool-system-prompt](docs/architecture/gemma4-bounded-tool-system-prompt.md) — UNCLASSIFIED
- [gemma4-retrieval-loop-hook](docs/architecture/gemma4-retrieval-loop-hook.md) — UNCLASSIFIED
- [GPU-CUDA-NAPI-MEMORY-LAYOUT](docs/architecture/GPU-CUDA-NAPI-MEMORY-LAYOUT.md) — UNCLASSIFIED
- [gpu-resource-observations-and-cache-boundary-v1](docs/architecture/gpu-resource-observations-and-cache-boundary-v1.md) — UNCLASSIFIED
- [graphify-daily-discovery-helpers-v1](docs/architecture/graphify-daily-discovery-helpers-v1.md) — UNCLASSIFIED
- [grpc-binary-memory-registry-master-todo](docs/architecture/grpc-binary-memory-registry-master-todo.md) — UNCLASSIFIED
- [grpc-binary-memory-registry-plan](docs/architecture/grpc-binary-memory-registry-plan.md) — UNCLASSIFIED
- [HEADROOM-COMPRESSION-CRYPTO-PROVENANCE-ALIGNMENT](docs/architecture/HEADROOM-COMPRESSION-CRYPTO-PROVENANCE-ALIGNMENT.md) — UNCLASSIFIED
- [kanban-parent-atlas-alignment](docs/architecture/kanban-parent-atlas-alignment.md) — UNCLASSIFIED
- [langextract-atlas-integrations](docs/architecture/langextract-atlas-integrations.md) — UNCLASSIFIED
- [legal-ai-parent-atlas-product-integration](docs/architecture/legal-ai-parent-atlas-product-integration.md) — UNCLASSIFIED
- [llama-runtime-mcp-controls](docs/architecture/llama-runtime-mcp-controls.md) — UNCLASSIFIED
- [llm-synthesis-memory-policy](docs/architecture/llm-synthesis-memory-policy.md) — UNCLASSIFIED
- [local-deep-research-boundary](docs/architecture/local-deep-research-boundary.md) — UNCLASSIFIED
- [MASTER-TOC-handwritten](docs/architecture/MASTER-TOC-handwritten.md) — UNCLASSIFIED
- [MCP-TOOL-AUDIT-AND-ACE-PACKET-FLOW](docs/architecture/MCP-TOOL-AUDIT-AND-ACE-PACKET-FLOW.md) — UNCLASSIFIED
- [neo4j-graphrag-parent-atlas](docs/architecture/neo4j-graphrag-parent-atlas.md) — UNCLASSIFIED
- [NES-CHROM97-GLYPH-BITENCODING-ALIGNED](docs/architecture/NES-CHROM97-GLYPH-BITENCODING-ALIGNED.md) — UNCLASSIFIED
- [oaklib-external-ontology-adapter-v1](docs/architecture/oaklib-external-ontology-adapter-v1.md) — UNCLASSIFIED
- [observation-feature-row-lineage-proposal-v1](docs/architecture/observation-feature-row-lineage-proposal-v1.md) — UNCLASSIFIED
- [offline-synthesis-parent-atlas](docs/architecture/offline-synthesis-parent-atlas.md) — UNCLASSIFIED
- [okf-v02-validation-profile-v1](docs/architecture/okf-v02-validation-profile-v1.md) — UNCLASSIFIED
- [opencode-claude-mem-bridge](docs/architecture/opencode-claude-mem-bridge.md) — UNCLASSIFIED
- [orf-domain-nlp-oak-topology-alignment-v1](docs/architecture/orf-domain-nlp-oak-topology-alignment-v1.md) — UNCLASSIFIED
- [PACKET-COMPILER-STAGES](docs/architecture/PACKET-COMPILER-STAGES.md) — UNCLASSIFIED
- [packet-telemetry-existing-writer-v1](docs/architecture/packet-telemetry-existing-writer-v1.md) — UNCLASSIFIED
- [packet-truth-flow-canonical-pattern](docs/architecture/packet-truth-flow-canonical-pattern.md) — UNCLASSIFIED
- [PARENT_ATLAS_INSTRUCTION_AUTHORITY](docs/architecture/PARENT_ATLAS_INSTRUCTION_AUTHORITY.md) — UNCLASSIFIED
- [PARENT_ATLAS_PACKAGE_BOUNDARIES](docs/architecture/PARENT_ATLAS_PACKAGE_BOUNDARIES.md) — UNCLASSIFIED
- [PARENT_ATLAS_RECOMMENDATION_AND_RETRIEVAL_POLICY](docs/architecture/PARENT_ATLAS_RECOMMENDATION_AND_RETRIEVAL_POLICY.md) — UNCLASSIFIED
- [parent-atlas-batch-execution-gates-v1](docs/architecture/parent-atlas-batch-execution-gates-v1.md) — UNCLASSIFIED
- [parent-atlas-event-driven-bulk-data-flow-v1](docs/architecture/parent-atlas-event-driven-bulk-data-flow-v1.md) — UNCLASSIFIED
- [parent-atlas-function-topology-search-index](docs/architecture/parent-atlas-function-topology-search-index.md) — UNCLASSIFIED
- [parent-atlas-karpathy-pipeline](docs/architecture/parent-atlas-karpathy-pipeline.md) — UNCLASSIFIED
- [parent-atlas-native-dawn-viewer-contract-v1](docs/architecture/parent-atlas-native-dawn-viewer-contract-v1.md) — UNCLASSIFIED
- [parent-atlas-policy-routing](docs/architecture/parent-atlas-policy-routing.md) — UNCLASSIFIED
- [parent-atlas-query-intelligence-owner-map-v1](docs/architecture/parent-atlas-query-intelligence-owner-map-v1.md) — UNCLASSIFIED
- [parent-atlas-representation-structural-contract](docs/architecture/parent-atlas-representation-structural-contract.md) — UNCLASSIFIED
- [parent-atlas-selection-receipt-and-model-boundaries-v1](docs/architecture/parent-atlas-selection-receipt-and-model-boundaries-v1.md) — UNCLASSIFIED
- [PARENT-ATLAS-STUDIO-AWARENESS-TOURNAMENT](docs/architecture/PARENT-ATLAS-STUDIO-AWARENESS-TOURNAMENT.md) — UNCLASSIFIED
- [parent-atlas-unreal-client-contract-v1](docs/architecture/parent-atlas-unreal-client-contract-v1.md) — UNCLASSIFIED
- [parent-atlas-workstation-compute-fabric](docs/architecture/parent-atlas-workstation-compute-fabric.md) — UNCLASSIFIED
- [pathway-cards-spec](docs/architecture/pathway-cards-spec.md) — UNCLASSIFIED
- [phase-101-completion-plan](docs/architecture/phase-101-completion-plan.md) — UNCLASSIFIED
- [phase-17g-gpu-json-tensor-mapping](docs/architecture/phase-17g-gpu-json-tensor-mapping.md) — UNCLASSIFIED
- [phase-3-gpu-graph-adaptive-architecture](docs/architecture/phase-3-gpu-graph-adaptive-architecture.md) — UNCLASSIFIED
- [phase-3d-telemetry-instrumentation](docs/architecture/phase-3d-telemetry-instrumentation.md) — UNCLASSIFIED
- [PHASE-85-ARTIFACT-REGISTRY-SPEC](docs/architecture/PHASE-85-ARTIFACT-REGISTRY-SPEC.md) — UNCLASSIFIED
- [PHASE-C-OPTION-B-ARCHITECTURE-DECISION](docs/architecture/PHASE-C-OPTION-B-ARCHITECTURE-DECISION.md) — UNCLASSIFIED
- [phase17-feature-extractor-upgrade-v2](docs/architecture/phase17-feature-extractor-upgrade-v2.md) — UNCLASSIFIED
- [phase8-query-optimization-taxonomy](docs/architecture/phase8-query-optimization-taxonomy.md) — UNCLASSIFIED
- [POSTGRESQL-TOC](docs/architecture/POSTGRESQL-TOC.md) — UNCLASSIFIED
- [product-feature-decomposition-integration-v1](docs/architecture/product-feature-decomposition-integration-v1.md) — UNCLASSIFIED
- [product-feature-decomposition-tasks-v1](docs/architecture/product-feature-decomposition-tasks-v1.md) — UNCLASSIFIED
- [qdrant-search-contract](docs/architecture/qdrant-search-contract.md) — UNCLASSIFIED
- [rabbitmq-workflow-fabric](docs/architecture/rabbitmq-workflow-fabric.md) — UNCLASSIFIED
- [residency-scheduler-boundary-v1](docs/architecture/residency-scheduler-boundary-v1.md) — UNCLASSIFIED
- [retrieval-architecture](docs/architecture/retrieval-architecture.md) — UNCLASSIFIED
- [retrieval-boundary-and-langgraph](docs/architecture/retrieval-boundary-and-langgraph.md) — UNCLASSIFIED
- [retrieval-layer-separation](docs/architecture/retrieval-layer-separation.md) — UNCLASSIFIED
- [retrieval-transport-codec-telemetry-v1](docs/architecture/retrieval-transport-codec-telemetry-v1.md) — UNCLASSIFIED
- [rtx-visual-enhancement-boundary-v1](docs/architecture/rtx-visual-enhancement-boundary-v1.md) — UNCLASSIFIED
- [runtime-owner-deduplication](docs/architecture/runtime-owner-deduplication.md) — UNCLASSIFIED
- [RUST-BACKEND-DECISION-TREE](docs/architecture/RUST-BACKEND-DECISION-TREE.md) — UNCLASSIFIED
- [scheduler-gpu-bridge-roadmap](docs/architecture/scheduler-gpu-bridge-roadmap.md) — UNCLASSIFIED
- [SESSION-84-MISSING-LAYERS-ANALYSIS](docs/architecture/SESSION-84-MISSING-LAYERS-ANALYSIS.md) — UNCLASSIFIED
- [simdjson-tensor-array-analysis-v1](docs/architecture/simdjson-tensor-array-analysis-v1.md) — UNCLASSIFIED
- [storage-tier-schema](docs/architecture/storage-tier-schema.md) — UNCLASSIFIED
- [subgraph-instruction-programming-kag-ace-topology](docs/architecture/subgraph-instruction-programming-kag-ace-topology.md) — UNCLASSIFIED
- [sveltekit-frontend-toc](docs/architecture/sveltekit-frontend-toc.md) — UNCLASSIFIED
- [trace-kag-web-development-guide](docs/architecture/trace-kag-web-development-guide.md) — UNCLASSIFIED
- [trace-runtime-split](docs/architecture/trace-runtime-split.md) — UNCLASSIFIED
- [TRANSPORT-WORKER-CHROM97-ALIGNMENT](docs/architecture/TRANSPORT-WORKER-CHROM97-ALIGNMENT.md) — UNCLASSIFIED
- [unified-ace-engram-pipeline](docs/architecture/unified-ace-engram-pipeline.md) — UNCLASSIFIED
- [UNIFIED-ID-HIERARCHY-AND-RETRIEVAL](docs/architecture/UNIFIED-ID-HIERARCHY-AND-RETRIEVAL.md) — UNCLASSIFIED
- [UNIFIED-RETRIEVAL-HMM-POLICY-ARCHITECTURE](docs/architecture/UNIFIED-RETRIEVAL-HMM-POLICY-ARCHITECTURE.md) — UNCLASSIFIED
- [valkey-ace-context-input-derivation-v1](docs/architecture/valkey-ace-context-input-derivation-v1.md) — UNCLASSIFIED
- [vram-hygiene-policy](docs/architecture/vram-hygiene-policy.md) — UNCLASSIFIED

## Active OpenSpec task progress

- [agent-branch-review-fanout-ace-centroid-aug22](openspec/changes/agent-branch-review-fanout-ace-centroid-aug22) — 17/20 tasks (85%)
- [atlas-directory-first-analysis-v1](openspec/changes/atlas-directory-first-analysis-v1) — 12/59 tasks (20%)
- [atlas-feature-intelligence](openspec/changes/atlas-feature-intelligence) — 27/82 tasks (33%)
- [deep-audit-code-gates-aug22](openspec/changes/deep-audit-code-gates-aug22) — 16/28 tasks (57%)
- [e2e-error-intelligence-kanban](openspec/changes/e2e-error-intelligence-kanban) — 47/137 tasks (34%)
- [feature-label-semantic-derivation](openspec/changes/feature-label-semantic-derivation) — 10/30 tasks (33%)
- [frontend-component-palette-analyzer](openspec/changes/frontend-component-palette-analyzer) — 0/23 tasks (0%)
- [local-llm-offload-ownership](openspec/changes/local-llm-offload-ownership) — 54/86 tasks (63%)
- [manual-migration-reconciliation](openspec/changes/manual-migration-reconciliation) — 98/132 tasks (74%)
- [parent-atlas-ace-bitfrost-cache-correctness](openspec/changes/parent-atlas-ace-bitfrost-cache-correctness) — 57/110 tasks (52%)
- [parent-atlas-ace-rlm-bitfrost-integration](openspec/changes/parent-atlas-ace-rlm-bitfrost-integration) — 1063/1696 tasks (63%)
- [parent-atlas-adaptive-backprop-hll-monitoring](openspec/changes/parent-atlas-adaptive-backprop-hll-monitoring) — 10/64 tasks (16%)
- [parent-atlas-adaptive-dag-fabric](openspec/changes/parent-atlas-adaptive-dag-fabric) — 12/13 tasks (92%)
- [parent-atlas-agent-framework-integration-hardening](openspec/changes/parent-atlas-agent-framework-integration-hardening) — 17/106 tasks (16%)
- [parent-atlas-agentic-completion](openspec/changes/parent-atlas-agentic-completion) — 11/19 tasks (58%)
- [parent-atlas-agentic-file-compiler](openspec/changes/parent-atlas-agentic-file-compiler) — 70/163 tasks (43%)
- [parent-atlas-agentic-repair-bundle-integration](openspec/changes/parent-atlas-agentic-repair-bundle-integration) — 29/96 tasks (30%)
- [parent-atlas-agentic-repair-fabric](openspec/changes/parent-atlas-agentic-repair-fabric) — 55/62 tasks (89%)
- [parent-atlas-analysis-pass-ornith-adapter](openspec/changes/parent-atlas-analysis-pass-ornith-adapter) — 24/25 tasks (96%)
- [parent-atlas-ast-summary-lineage-pipeline](openspec/changes/parent-atlas-ast-summary-lineage-pipeline) — 2/43 tasks (5%)
- [parent-atlas-best-fit-score-fabric](openspec/changes/parent-atlas-best-fit-score-fabric) — 422/714 tasks (59%)
- [parent-atlas-branch-merge-consolidation-aug20](openspec/changes/parent-atlas-branch-merge-consolidation-aug20) — 18/35 tasks (51%)
- [parent-atlas-candidate-feature-execution-fabric](openspec/changes/parent-atlas-candidate-feature-execution-fabric) — 311/471 tasks (66%)
- [parent-atlas-canonical-directory-ingestion-fabric](openspec/changes/parent-atlas-canonical-directory-ingestion-fabric) — 27/86 tasks (31%)
- [parent-atlas-chunk-index-whole-file-hash](openspec/changes/parent-atlas-chunk-index-whole-file-hash) — 25/29 tasks (86%)
- [parent-atlas-code-ingestion-pipeline](openspec/changes/parent-atlas-code-ingestion-pipeline) — 26/35 tasks (74%)
- [parent-atlas-code-intel-e2e](openspec/changes/parent-atlas-code-intel-e2e) — 2/28 tasks (7%)
- [parent-atlas-compiler-semantic-graph-resolution](openspec/changes/parent-atlas-compiler-semantic-graph-resolution) — 40/89 tasks (45%)
- [parent-atlas-compute-rank-cache-eval-dspy-gepa](openspec/changes/parent-atlas-compute-rank-cache-eval-dspy-gepa) — 79/164 tasks (48%)
- [parent-atlas-contextual-chat-prefill-routing](openspec/changes/parent-atlas-contextual-chat-prefill-routing) — 3/68 tasks (4%)
- [parent-atlas-deep-research-ingestion](openspec/changes/parent-atlas-deep-research-ingestion) — 6/7 tasks (86%)
- [parent-atlas-document-governance-master-index](openspec/changes/parent-atlas-document-governance-master-index) — 76/127 tasks (60%)
- [parent-atlas-eg2-mrl-symbol-reranker-pipeline](openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline) — 44/238 tasks (18%)
- [parent-atlas-eg2-turbo8-projection-reuse](openspec/changes/parent-atlas-eg2-turbo8-projection-reuse) — 9/18 tasks (50%)
- [parent-atlas-error-embedding-768-migration](openspec/changes/parent-atlas-error-embedding-768-migration) — 12/26 tasks (46%)
- [parent-atlas-gate2-chunk-lineage-convergence](openspec/changes/parent-atlas-gate2-chunk-lineage-convergence) — 7/20 tasks (35%)
- [parent-atlas-governed-compute-fabric](openspec/changes/parent-atlas-governed-compute-fabric) — 139/180 tasks (77%)
- [parent-atlas-gpu-graph-vector-substrate](openspec/changes/parent-atlas-gpu-graph-vector-substrate) — 5/57 tasks (9%)
- [parent-atlas-gpu-prellm-recommendation-v1](openspec/changes/parent-atlas-gpu-prellm-recommendation-v1) — 39/62 tasks (63%)
- [parent-atlas-gpu-runtime-abi-alignment](openspec/changes/parent-atlas-gpu-runtime-abi-alignment) — 17/22 tasks (77%)
- [parent-atlas-gpu-sidecar-patch-tournament](openspec/changes/parent-atlas-gpu-sidecar-patch-tournament) — 20/130 tasks (15%)
- [parent-atlas-graph-analysis-contract](openspec/changes/parent-atlas-graph-analysis-contract) — 68/128 tasks (53%)
- [parent-atlas-graph-pagerank-okf-fanout-hardening](openspec/changes/parent-atlas-graph-pagerank-okf-fanout-hardening) — 8/10 tasks (80%)
- [parent-atlas-graph-retrieval-proof](openspec/changes/parent-atlas-graph-retrieval-proof) — 165/293 tasks (56%)
- [parent-atlas-graph-runtime-enhancement](openspec/changes/parent-atlas-graph-runtime-enhancement) — 4/10 tasks (40%)
- [parent-atlas-graph-runtime-python-consolidation](openspec/changes/parent-atlas-graph-runtime-python-consolidation) — 20/30 tasks (67%)
- [parent-atlas-graph-validation-fabric](openspec/changes/parent-atlas-graph-validation-fabric) — 61/94 tasks (65%)
- [parent-atlas-graphify-recovery-proof-ladder](openspec/changes/parent-atlas-graphify-recovery-proof-ladder) — 18/64 tasks (28%)
- [parent-atlas-grounded-knowledge-fabric](openspec/changes/parent-atlas-grounded-knowledge-fabric) — 14/25 tasks (56%)
- [parent-atlas-gru-task-policy-integration](openspec/changes/parent-atlas-gru-task-policy-integration) — 10/41 tasks (24%)
- [parent-atlas-kafka-projection-initiative](openspec/changes/parent-atlas-kafka-projection-initiative) — 38/71 tasks (54%)
- [parent-atlas-kv-cache-adaptation-research](openspec/changes/parent-atlas-kv-cache-adaptation-research) — 25/123 tasks (20%)
- [parent-atlas-memory-architecture-freeze](openspec/changes/parent-atlas-memory-architecture-freeze) — 44/57 tasks (77%)
- [parent-atlas-ml-graph-retrieval-convergence](openspec/changes/parent-atlas-ml-graph-retrieval-convergence) — 98/392 tasks (25%)
- [parent-atlas-multi-agent-wave-plan](openspec/changes/parent-atlas-multi-agent-wave-plan) — 21/36 tasks (58%)
- [parent-atlas-native-acceleration-cabi](openspec/changes/parent-atlas-native-acceleration-cabi) — 39/63 tasks (62%)
- [parent-atlas-nes-lut-single-owner](openspec/changes/parent-atlas-nes-lut-single-owner) — 20/22 tasks (91%)
- [parent-atlas-neural-prefill-encoder](openspec/changes/parent-atlas-neural-prefill-encoder) — 1555/2256 tasks (69%)
- [parent-atlas-nlp-sidecar-feature-compiler](openspec/changes/parent-atlas-nlp-sidecar-feature-compiler) — 133/216 tasks (62%)
- [parent-atlas-nlp-sidecar-okf-alignment](openspec/changes/parent-atlas-nlp-sidecar-okf-alignment) — 8/16 tasks (50%)
- [parent-atlas-observation-routing-fabric](openspec/changes/parent-atlas-observation-routing-fabric) — 19/26 tasks (73%)
- [parent-atlas-okf-knowledge-layers](openspec/changes/parent-atlas-okf-knowledge-layers) — 39/63 tasks (62%)
- [parent-atlas-onnx-webgpu-embedding-promotion](openspec/changes/parent-atlas-onnx-webgpu-embedding-promotion) — 23/87 tasks (26%)
- [parent-atlas-ontology-kernel](openspec/changes/parent-atlas-ontology-kernel) — 250/410 tasks (61%)
- [parent-atlas-ontology-oaklib-fanout-bitmap](openspec/changes/parent-atlas-ontology-oaklib-fanout-bitmap) — 45/86 tasks (52%)
- [parent-atlas-opencode-replay-proof](openspec/changes/parent-atlas-opencode-replay-proof) — 21/58 tasks (36%)
- [parent-atlas-openspec-ledger-reconciliation](openspec/changes/parent-atlas-openspec-ledger-reconciliation) — 0/13 tasks (0%)
- [parent-atlas-openspec-task-triage-pipeline](openspec/changes/parent-atlas-openspec-task-triage-pipeline) — 12/54 tasks (22%)
- [parent-atlas-openspec-tasks-audit-fabric](openspec/changes/parent-atlas-openspec-tasks-audit-fabric) — 16/18 tasks (89%)
- [parent-atlas-pass-fabric](openspec/changes/parent-atlas-pass-fabric) — 36/185 tasks (19%)
- [parent-atlas-pca-svd-representation-baseline](openspec/changes/parent-atlas-pca-svd-representation-baseline) — 7/20 tasks (35%)
- [parent-atlas-policy-routing-integration](openspec/changes/parent-atlas-policy-routing-integration) — 36/40 tasks (90%)
- [parent-atlas-prefill-routing-residency-convergence](openspec/changes/parent-atlas-prefill-routing-residency-convergence) — 125/171 tasks (73%)
- [parent-atlas-projection-admission-gate-split](openspec/changes/parent-atlas-projection-admission-gate-split) — 12/15 tasks (80%)
- [parent-atlas-qdrant-structural-payload-enrichment](openspec/changes/parent-atlas-qdrant-structural-payload-enrichment) — 17/23 tasks (74%)
- [parent-atlas-query-adaptive-synthesis](openspec/changes/parent-atlas-query-adaptive-synthesis) — 0/47 tasks (0%)
- [parent-atlas-query-routing-classifier](openspec/changes/parent-atlas-query-routing-classifier) — 50/114 tasks (44%)
- [parent-atlas-repair-candidate-feature-matrix](openspec/changes/parent-atlas-repair-candidate-feature-matrix) — 150/202 tasks (74%)
- [parent-atlas-resource-ledger-procedure-registry](openspec/changes/parent-atlas-resource-ledger-procedure-registry) — 0/28 tasks (0%)
- [parent-atlas-retire-384-lane](openspec/changes/parent-atlas-retire-384-lane) — 17/31 tasks (55%)
- [parent-atlas-retrieval-demand-token-budgeting](openspec/changes/parent-atlas-retrieval-demand-token-budgeting) — 0/14 tasks (0%)
- [parent-atlas-retrieval-executor-compatibility-convergence](openspec/changes/parent-atlas-retrieval-executor-compatibility-convergence) — 39/48 tasks (81%)
- [parent-atlas-retrieval-fusion-reachability](openspec/changes/parent-atlas-retrieval-fusion-reachability) — 167/377 tasks (44%)
- [parent-atlas-retrieval-lineage-dag-convergence](openspec/changes/parent-atlas-retrieval-lineage-dag-convergence) — 866/1190 tasks (73%)
- [parent-atlas-retrieval-lod-algorithm-taxonomy](openspec/changes/parent-atlas-retrieval-lod-algorithm-taxonomy) — 63/202 tasks (31%)
- [parent-atlas-retrieval-logic-convergence](openspec/changes/parent-atlas-retrieval-logic-convergence) — 32/74 tasks (43%)
- [parent-atlas-rpc-packet-registry-fabric](openspec/changes/parent-atlas-rpc-packet-registry-fabric) — 30/41 tasks (73%)
- [parent-atlas-rrf-fusion-consolidation](openspec/changes/parent-atlas-rrf-fusion-consolidation) — 6/7 tasks (86%)
- [parent-atlas-runtime-log-remediation](openspec/changes/parent-atlas-runtime-log-remediation) — 2/18 tasks (11%)
- [parent-atlas-search-classifier-sidecar](openspec/changes/parent-atlas-search-classifier-sidecar) — 79/106 tasks (75%)
- [parent-atlas-semantic-512-canonicalization](openspec/changes/parent-atlas-semantic-512-canonicalization) — 23/31 tasks (74%)
- [parent-atlas-semantic-768-canonical-contract](openspec/changes/parent-atlas-semantic-768-canonical-contract) — 71/116 tasks (61%)
- [parent-atlas-source-qualified-corpus-admission](openspec/changes/parent-atlas-source-qualified-corpus-admission) — 21/94 tasks (22%)
- [parent-atlas-task-validation-agentic-repair](openspec/changes/parent-atlas-task-validation-agentic-repair) — 0/14 tasks (0%)
- [parent-atlas-telemetry-lowrank-recommendation-okf-integration](openspec/changes/parent-atlas-telemetry-lowrank-recommendation-okf-integration) — 17/55 tasks (31%)
- [parent-atlas-tensor-residency-integration](openspec/changes/parent-atlas-tensor-residency-integration) — 180/340 tasks (53%)
- [parent-atlas-topology-representation-admission](openspec/changes/parent-atlas-topology-representation-admission) — 37/58 tasks (64%)
- [parent-atlas-transport-memory-boundaries](openspec/changes/parent-atlas-transport-memory-boundaries) — 44/106 tasks (42%)
- [parent-atlas-unordered-execution-contract](openspec/changes/parent-atlas-unordered-execution-contract) — 7/26 tasks (27%)
- [parent-atlas-versioned-doc-intelligence](openspec/changes/parent-atlas-versioned-doc-intelligence) — 58/131 tasks (44%)
- [parent-atlas-workboard-feature-utility-fabric](openspec/changes/parent-atlas-workboard-feature-utility-fabric) — 45/150 tasks (30%)
- [parent-atlas-workspace-snapshot-runtime](openspec/changes/parent-atlas-workspace-snapshot-runtime) — 8/51 tasks (16%)
- [parent-atlas-workstation-domain-classifier](openspec/changes/parent-atlas-workstation-domain-classifier) — 148/234 tasks (63%)
- [parent-atlas-xgboost-cuda-runtime-proof](openspec/changes/parent-atlas-xgboost-cuda-runtime-proof) — 12/30 tasks (40%)
- [route-import-infra-isolation](openspec/changes/route-import-infra-isolation) — 16/17 tasks (94%)
- [svelte-a11y-warning-remediation](openspec/changes/svelte-a11y-warning-remediation) — 16/25 tasks (64%)
- [sveltekit2-docs-corpus-analysis](openspec/changes/sveltekit2-docs-corpus-analysis) — 9/19 tasks (47%)

## Ordered workboard

- [OpenSpec workboard](OPENSPEC-WORKBOARD.md) — priority-ordered open tasks with evidence-based ETA fields.

## Superseded and archive candidates

- No documents are classified SUPERSEDED.
- No documents are archive-ready.
- Original files remain in place until an explicit supersession and archive receipt exists.

## Experiments and challengers

- [TANG_INSPIRED_LOW_RANK_SHORTLIST](docs/reports/atlas-candidate-shortlist-receipt-v1.json) — EXECUTED_UNPROVEN; 512→96, rank 8; Recall@10 30%, Recall@24 33%, Top24 overlap 33%, oracle NDCG@24 50%; receipt dated 2026-08-27. Canonical authority is false; promotion remains gated by [NE-23E exact-rerank/quality evaluation](../openspec/changes/parent-atlas-neural-prefill-encoder/tasks.md).

## Conflicts

- No governance conflicts are recorded.

## Runtime ETA

- ETA unavailable: no validated workflow event with `progress.etaMs` is present in the registry.

## Latest verified retrieval findings

- [Latent256 exact/Qdrant parity](reports/latent256-ann-exact-parity-bounded-v2.json) — atlas.latent256-ann-exact-parity.v1 — sample 15, k=10, mean overlap 1.
- [Qdrant semantic identity canary](reports/lineage-qdrant-semantic-canary-v1.json) — CANARY_QDRANT_IDENTITY_BLOCKED — 30 points for 15 candidates; duplicates 15.
- [Qdrant projection targets](reports/lineage-qdrant-projection-targets-v1.json) — QDRANT_PROJECTION_TARGETS_CENSUSED — same-collection duplicates 15, missing 0.
- Rebuild safety warning: the existing Qdrant backfill tool reads canonical vectors but still requires packet/workspace lineage reconciliation before apply; it is not a promotion-ready blue/green rebuild.
- Promotion note: Qdrant remains a rebuildable projection; duplicate ownership must be reconciled before cutover or deletion.

## Test suite and ACP/A2A lookups (operator reference, verified 2026-10-14)

- Targeted vitest (run from `sveltekit-frontend/`): `npx vitest run <spec paths>`. Parity, PageRank-contract, ACE-cache, and admin-page specs pass this way.
- Full suite is not a usable gate yet: the default and serial pools crash with `ERR_IPC_CHANNEL_CLOSED`. Run shards instead: `npx vitest run --shard=N/4 --reporter=dot --exclude tests/runtime-cache-promotion.spec.ts` for N=1..4, one shard at a time. `npm run test:run` does not exist.
- Container-dependent spec: `tests/runtime-cache-promotion.spec.ts` needs `legal-ai-postgres` and `legal-ai-valkey` running (`docker start` them; the test passes 26/26 with them up). Do not start GPU containers for tests.
- Type and a11y gate: `cd sveltekit-frontend && npx svelte-check --tsconfig ./tsconfig.json --output machine`. Last run 2026-10-14: 0 errors, 181 warnings.
- ACP tool list (read): `GET /api/acp/tools` — route `sveltekit-frontend/src/routes/api/acp/tools/+server.ts`.
- ACP execute: `POST /api/acp/execute` — route `sveltekit-frontend/src/routes/api/acp/execute/+server.ts`; tool registry `sveltekit-frontend/src/lib/server/services/knowledge-search/ACPToolRegistry.ts`.
- A2A agent card (discovery): `GET /.well-known/agent.json` — route `sveltekit-frontend/src/routes/.well-known/agent.json/+server.ts`.
- Regenerate this TOC: `npm run atlas:docs:toc:v2` (rewrites the registry v2, `docs/MASTER-TOC-v2.md`, and `docs/architecture/ARCH-TOC-v2.md`). Check only: `npm run atlas:docs:toc:v2 -- --check`. Edit this section in `scripts/atlas/build-master-toc-v2.mjs`, not the generated markdown.

## Neural decoder and GPU runtime separation

- [Neural decoder separation](reports/neural-decoder-runtime-separation-v1.json) — PROVEN_LIVE_BOUNDED — host PyTorch 2.8.0+cu128 is reference-only; decoder 2.13.0+cu132 on http://127.0.0.1:8121 owns learned projection only.
- Decoder contract: `semantic_768` → physical `latent_256` → derived `latent_128`/`latent_64`; `canonicalAuthority=false`, `textSynthesis=false`, and `writesPerformed=false`.
- Ornith remains the synthesis/tool-use owner; PostgreSQL remains canonical storage/lineage authority; Qdrant and GPU residency remain rebuildable execution/projection layers.
- Open GPU gates: FEAT-04 envelope, owner-process residency reuse, decoder replay, cuTile parity, CUDA SIMT parity, and RMM allocator evaluation.

<!-- @atlas-master-toc:pinned
  schema_version: okf-master-toc-v1
  canonical_authority: false
  promotion_state: stage-4-of-7 (zero-db-writes-on-toc-build, p12-revision-writes-deferred)
  env_ref_rapids: /home/james/miniforge3/envs/atlas-rapids-cu13
  runtime_pins:
    cuvs: 26.6.0
    pylibraft: 26.6.0
    cuml: 26.6.0
    cugraph: 26.6.0
    cudf: 26.6.1
    polars: 1.39.3
    torch_rapids: 2.13.0
    postgresql: "18.4" (pgvector 0.8.3, pg_search 0.25.1, pg_trgm 1.6)
    qdrant: "v1.20.2" (ports :6333/:6334 — NOT :8094)
    eg2_cpu_onnx: ":8094" (onnx-community/embeddinggemma2-q8, ORT 1.27.0)
    eg2_trt_rtx: ":18094" (google/embeddinggemma-2 FP32, operator-started)
    nlp_oak: ":8095" (Python 3.13.15, oaklib 0.7.4, tree-sitter-language-pack 0.9.0)
  taxonomy_pins:
    obo_curie: ATLASFEAT:gpu.cuvs.raft
    parent_curie: ATLASDOM:gpu
    taxonomy_file: .okf/ontologies/proposals/feature-label-obo-taxonomy-v1.yaml (23 terms, 163 keywords)
    proposal_file: .okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo
    pfb1_bitmask_hex: "0x0000000000200000" (uint64 LSB0, disjoint from uint16 13D rank presence mask)
  workboard_pin: .okf/corpora/corpus-wiki-workboard-v1.md (13/26 @ Stage 4/7, 13 @ Stage 1)
  sidecars:
    - id: okf_doc_kv_nary
      status: MATERIALIZED
      path: docs/.okf/cuvs/cuvs-raft-overview-v1.md
      builder: scripts/atlas/build-okf-doc-corpus-kv-nary-v1.py
      receipt: .tmp/review/okf-corpus-nvidia-cuvs-raft-v1/api-kv-receipt-v1.json
    - id: kag_multigraph_dag_quarantine_and_uuidv8
      status: MATERIALIZED
      path: scripts/atlas/audit-kag-multigraph-vs-dag-v1.py
      payload: "nx.MultiDiGraph + validated nx.DiGraph DAG (rdfs:subClassOf + BFO:0000050) + cycle-edge quarantine + deterministic RFC 9562 UUIDv8 sidecar synthesis"
    - id: linked_list_kv_sidecar
      status: PROPOSAL_SPEC_NOT_MATERIALIZED
      path: okf-ast-cst-lexical-ll-v1.okf.json
    - id: vector_index_sidecar
      status: PROPOSAL_SPEC_NOT_MATERIALIZED
      path: cuvs-cagra-bf-turbovec-manifest-v1.json
      payload: "CAGRA ANN + brute-force exact + TurboVec KV + Qdrant :6333/:6334 (codebase_chunks_eg2_768_turbo8)"
    - id: dag_orchestrator_sidecar
      status: PROPOSAL_SPEC_NOT_MATERIALIZED
      path: atlas-8098-dag-routing-v1.json
      endpoint: ":8098"
    - id: packet_codec_sidecar
      status: PROPOSAL_SPEC_NOT_MATERIALIZED
      path: ace-simdjson-aligned-schema-v1.json
      payload: "64-byte aligned ACE JSON envelopes + deterministic RFC 9562 UUIDv8 nibble-byte projection IDs (non-canonical)"
-->
## Version-Pinned Master Sidecar & Binary/Schema Alignment TOC (2026-12-25)

Source registry: `.okf/corpora/master-sidecar-toc-v1.yaml` | Handwritten permanent index (never overwritten): [MASTER-SIDECAR-ARCHITECTURE-INDEX.md](MASTER-SIDECAR-ARCHITECTURE-INDEX.md) | Live version verifier: `scripts/atlas/verify-master-sidecar-toc-versions-v1.py` | Corpus workboard: `.okf/corpora/corpus-wiki-workboard-v1.md` (13/26 specs at Stage 4/7).

| Sidecar / Store | Port | Version Pinned (Verified 2026-12-25) | Role & Schema Alignment |
|---|---|---|---|
| **PostgreSQL 18 (Canonical)** | `:5434` | `PostgreSQL 18.4`, `pgvector 0.8.3`, `pg_search 0.25.1`, `pg_trgm 1.6` | Canonical UUIDs (`source_id`, `page_id`, `stable_symbol_id`), EG2 `embedding_fp32`, FTS/ParadeDB, N-ary hyperedges |
| **Qdrant Turbo8** | `:6333/:6334` | `Qdrant v1.20.2` (`23065a0b`) | Rebuildable EG2 `768_turbo8` + `mrl512_turbo8` projections + lexical/AST/symbol payload fanout |
| **EG2 CPU ONNX** | `:8094` | `onnx-community/embeddinggemma2-q8`, `ORT 1.27.0` | DEV query embeddings (`768/512/256/128`, max 512 tokens; separate from RTX FP32) |
| **EG2 TRT-RTX GPU** | `:18094` | `google/embeddinggemma-2` FP32 TRT-RTX | Canonical FP32 document/code embeddings (operator-started, GPU lease required) |
| **NLP / OAK Sidecar** | `:8095` | `Python 3.13.15`, `oaklib 0.7.4`, `tree-sitter-language-pack 0.9.0` | CPU-only AST/CST (incl. Svelte 5), AST-grep, OBO CURIE/DAG, `/step1/pack-pfb1` |
| **GPU RAPIDS / cuVS / cuGraph** | `:8098` | Live `:8098`: `cudaAvailable=true`, `torchAvailable=false`, `executionOnly=true`. Separate WSL2 `atlas-rapids-cu13`: `cuvs/pylibraft/cuml/cugraph 26.6.0`, `cudf 26.6.1`, `polars 1.39.3`, `torch 2.13.0` | Derived GPU compute lane — CAGRA, IVF-PQ, brute-force k-NN, GPU KMeans, `nx-cugraph` PageRank/PPR (CPU NetworkX = oracle) |
| **Neo4j / GDS** | `:7474/:7687` | Neo4j Bolt/HTTP | Derived GraphRAG / GDS / DAG / N-ary hyperedge traversal projection |
| **Go Retrieval** | `:8100/:50053` | `Go 1.25.0` (`go.mod 1.26.0`), `qdrant/go-client v1.20.2` | Read-only hybrid executor feeding `SearchRuntime` (sole RRF fusion owner) |
| **TurboVec** | `:8791` | `py-3.13` INT4 challenger | Optional 128D INT4 ANN challenger (operator-started; Recall@10/P95 gated) |
| **TRACE MCP / ACP / A2A** | `:8788` | `TRACE MCP v1.0.0` | Authenticated tool broker + ACE JSON envelope validation |
| **Ornith 1.5 9B (`llama-server`)** | `:8090` | `ornith-1.5-9b` (verify live via `/v1/models` & `/props`) | Local synthesis, summaries, and tool calls (never canonical embedding owner) |

- **Binary & ACE JSON alignment:** `PFB1` (`104B` header + LSB0 `uint64` taxonomy bitmask + 4+4 nibble packing, `packed_feature_block_v1.py`), strictly separate `uint16` 13D ranking feature-presence mask (`audit-feature-abi-and-hmm-crosswalk-v1.py`), canonical UUID + FP32/INT4 key-value/CSR adjacency lists, Apache Arrow IPC (`arrow_tile_stream.py`), MsgPack/ARPC (`SHA-256`, no Base64), and bounded `ACE ContextManifest` JSON packets (`query-kag-dag-e2e-alignment-v1.py`).
- **Tracks B–E Read-Only Reconciliation (P12 deferral preserved):** 8D (`FEATURE_NAMES_V1`) → 13D (`ATLAS_RANK_FEATURE_NAMES_V1`) zero-fabrication crosswalk + 6-state → 8-state HMM deterministic replay (`scripts/atlas/audit-feature-abi-and-hmm-crosswalk-v1.py`), Golden QRELS (`0` human-reviewed groups in `reviewed-task-eval-set-v1.jsonl`, kept separate from the `49` historical classifier rows), Ewin-Tang ε-768D low-rank challenger (`sparse_feature_svd_recommender_v1.py`), and `coord4d_v2` normalized Skilling 4D Hilbert + Hamming + 768D cosine probe (`adaptive_hmm_quaternion_hilbert_v1.py`, addressing `TOPO4D-FORMULA-01`). All 26 OKF corpus specs remain `production_admitted: false` with explicit `null` authority hashes until P20 + GPU sidecar tournament closure.
