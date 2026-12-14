# Tasks — Parent Atlas Governed Compute Fabric

## Memory/agent ownership clarification — 2026-09-05

Persistent IPython/Jupyter work remains in 4.1..4.8. AtlasKernelWorker is a bounded
compute/evaluation worker (word statistics, Recall@K/MRR, vector/graph parity,
KMeans/SOM experiments), not a prime agent, memory store, workflow identity owner,
or canonical writer. Keep the authenticated host.request bridge and skill admission.

Transport roles: ACP editor <-> coding agent; OpenCode subagents internal child
sessions; MCP agent <-> tools/resources; A2A independent agent <-> independent agent.
Mastra/LangGraph are alternative orchestration/checkpoint backends behind existing
WorkflowExecutionCoordinatesV1 and WorkflowActionEventV1, not new authorities.

Current-tree correction: atlas-mastra-adapter.ts contains a local createTool shim,
explicitly not the actual Mastra agent runtime. Root/frontend package manifests do
not declare @mastra/core. Existing Mastra-oriented files do not prove durability.

- [ ] COMPUTE-BACKEND-RECONCILE-01 inventory admitted backend implementations and map
  real execution/transport/checkpoint behavior to existing coordinate enums; prove
  pause/resume/retry and authorization preservation before claiming backend durability.
- [x] COMPUTE-DEEP-AGENTS-DECISION-01 record LANGCHAIN_DEEP_AGENTS = NOT_ADOPTED
  by operator direction: duplicates OpenCode hierarchy, Atlas DAG/workflow identity,
  ContextManifest/ACE, kernel tools and persistence. No framework installation.
- [x] COMPUTE-NESTED-OWNER-01 classify the nested wire-agentic-workflows-e2e-test
  ledger REFERENCE_ONLY. Its proposed direct datastore telemetry and sum-score
  result merging cannot override root mutation/fusion owners. Individual compatible
  test ideas may be reconciled into root tasks, not executed as a parallel queue.

### Backend reconciliation evidence — COMPUTE-BACKEND-RECONCILE-01 (2026-12-13)

| Coordinate / backend | Existing implementation and observed behavior | Durability / authorization status |
|---|---|---|
| `framework=local`, `orchestrationRuntime=in_process`, `checkpointProvider=none` | `sveltekit-frontend/src/lib/server/ai/langgraph-dag.ts` compiles a local graph without a checkpointer; the persistence-disabled negative-control test passed 1/1 and observed zero outcome persistence. | Ephemeral execution only; not resumable. |
| `framework=langgraph_stategraph`, `orchestrationRuntime=langgraph_pregel`, `checkpointProvider=langgraph_postgres` | `sveltekit-frontend/src/lib/server/agent/supervisor.ts` asks `getLangGraphCheckpointer()` for an optional PostgresSaver and passes it to `compile()` only when setup succeeds. The helper returns `null` when disabled and catches initialization errors, so the supervisor can compile without persistence. `docker/langgraph-synthesis/app.py` has an optional `AsyncPostgresSaver`; live `GET :8091/health/summary` reports `enabled:false`, `status:disabled`, `setup_performed:false`, and `internal_auth=development_optional`. The `/synthesize` request falls back to an `ephemeral:<trace>` thread ID when checkpointing is off. | Live synthesis service exists, but durable checkpointing and production-auth proof are absent. The service exposes synthesize/stream/health endpoints; no pause/resume endpoint or recovery replay was found. Do not claim durable LangGraph execution. |
| `framework=mastra`, `orchestrationRuntime=mastra_engine`, `checkpointProvider=mastra_storage` | `atlas-mastra-adapter.ts` implements a local `createTool` shim. Root and frontend manifests do not declare `@mastra/core`; no Mastra engine/storage runtime was found. | `mastra_engine` and `mastra_storage` remain enum/design coordinates, not admitted implementations. |
| `orchestrationRuntime=temporal`, `checkpointProvider=temporal_history` | `sveltekit-frontend/src/lib/server/atlas/temporal/` contains tool execution idempotency/outcome boundaries. No `@temporalio` runtime dependency or Temporal workflow worker was found in the package manifests. | These files do not prove a Temporal workflow runtime or history checkpoint. |
| `transport=grpc`, `actionExecutor=grpc_worker/gpu_worker` | gRPC Go Retrieval (`:8100/:50053`) and GPU executor `:8098` are separate service/executor owners; they are not workflow identity or checkpoint owners. | Transport/service health is separate from workflow pause/resume and does not bind an authorization decision to a resumed checkpoint. |

Existing identity protection is source/fixture-proven: `workflow-checkpoint-binding-v1` binds workflow ID/revision, action ID, DAG node, attempt, checkpoint ID/revision, provider, and coordinate checksum to `WorkflowActionEventV1`. The coordinate/checkpoint tests passed 6/6, including stable identity across retries and rejection of mismatched/tampered bindings. This does not prove the actual backend resumes the same checkpoint or rechecks caller authorization before continuing. Thus COMPUTE-BACKEND-RECONCILE-01 remains open pending a configured checkpoint backend and an end-to-end pause → restart → resume/retry test with authorization revalidation.

Parent Atlas Studio/Hermes-style Kanban and Paperclip-style agent coordination
remain UI/backend design references only. No copied controller, status authority,
framework install or new task ledger is implied by this reconciliation.

This is a long-horizon coordination change for the integration seams between the
TypeScript Parent Atlas host, persistent Python composition, Python-backed skills,
MCP/ACP/A2A actions, revisioned evidence/artifacts, and native GPU backends.

It MUST reuse existing owners. It does not create a second SearchRuntime, RRF owner,
canonical identity system, ContextManifest owner, graph truth owner, vector store,
ACE residency owner, or mutation/materialization path.

OpenSpec `tasks.md` is parsed as a checkbox implementation plan. Source scaffolds that
already exist on draft PR #8 are still left unchecked below until they are reconciled,
type-checked, fixture-tested, and live-proven at the appropriate gate.

## 0. Pre-flight ownership and OpenSpec reconciliation

- [x] 0.1 Compared this change with the ACE/RLM/BitFrost, agentic repair, GPU graph/vector, tensor residency, semantic-768, graph analysis, and graph retrieval owners; ownership matrix follows. No new production owner introduced (2026-12-13).
- [x] 0.2 Inventoried the PR #8 kernel/skill/runtime scaffolds and classified their current proof state below (2026-12-13). PR #8 is merged (`979a235a8bc67ff8521c1cb58c88fdd52f6d49df`, 100 files), not a draft. No scaffold qualifies as `LIVE_PROVEN`; no `WIRED_SHADOW`, `SUPERSEDED`, or `ORPHAN` classification is asserted without a current invocation/retirement receipt.
- [x] 0.3 Audited `sveltekit-frontend/python/parent_atlas_policy` (6 modules: `build_policy_sft_dataset.py`, `dspy_policy_program.py`, `ppo_policy_env.py`, `geometry_diagnostics.py`, `som_torch.py`, `train_policy_router.py`) and `sveltekit-frontend/python/parent_atlas_tensor` (23 modules + 6 test suites). Shared-skill dependencies to reuse rather than duplicate: `arrow_ipc.py` (`fixed_f32`, `feature_batch`, `semantic_batch`, `sha256_file`), `exact_space_partition.py` (`quaternion_angular_distances`), `gpu_memory_probe.py` / `unified_residency_provider.py`, `geometry_diagnostics.py` (`directional_stretch`, `cosine`), and `nary_incidence.py` (`2026-12-13`).
- [x] 0.4 Audited `simd-bridge/cpp/binding.cc` (67 `registerFn` N-API exports in `NAPI_MODULE`), `cuvs_bridge.cc` (`extern "C" RegisterCuvsCompress` -> `cuvsCompressEmbedding`), and `CMakeLists.txt` (`cuda_kernels`, `atlas_core`, `${NODE_LIB}`, `${TORCH_LIBRARIES}`, `CUDA::cublas`, `CUDA::cublasLt`, `CUDA::cudnn`, `${TENSORRT_NVINFER_LIBRARY}`, `${CUVS_LIB}`, `${RAFT_LIB}`, `CUDA::cudart`) (`2026-12-13`). The current uncommitted `cuvs_bridge.cc` now fails closed with `ERR_CUVS_NOT_IMPLEMENTED` instead of reporting success; build and addon parity remain unverified.
- [x] 0.5 Audited Windows DLL discovery: `CMakePresets.json` (5 presets) hardcodes `LIBTORCH_ROOT: C:/libtorch-win-shared-with-deps-2.9.0+cu130/libtorch`; `simd-bridge/README.md` relies on ambient `PATH`; `rust-simdjson/build.rs` reads `CUDA_PATH`; 0 `AddDllDirectory`/`SetDllDirectory`/`os.add_dll_directory` calls in audited JS/TS/Py/C++ sources; `compute-worker.mjs:27-28` has a hardcoded `C:/Users/james/...` `.node` fallback (`2026-12-13`).
- [x] 0.6 Audited the WSL2 RAPIDS and `:8098` execution boundary (2026-12-13). `wsl --list --verbose` reports Ubuntu stopped; Docker `atlas-gpu-8098` is healthy with one NVIDIA device request and a read-only repo bind mount. Live `/health` reports CUDA available on RTX 3060 Ti, `torchAvailable:false`, and no Postgres/Qdrant/Valkey writes. `cudf`, `cuvs`, `cugraph`, `cupy`, `pylibcudf`, and `nx-cugraph` are importable at 26.8.0 (CuPy 14.1.1). `/v1/graph/capabilities` reports `cugraph.pagerank` 26.08.00; `/v1/graph/resident` is null. The live source-attestation reports `gpuExecutionProof:false`, `canonicalAuthority:false`, and `writesPerformed:false`; all six attested module hashes match local files (`app.py`, graph runtime, semantic512 runtime, KNN contract, shared residency, sparse ranker). Existing execution owners: `services/atlas-gpu-8098/app.py` provides `/v1/graph/*` and guarded `/v1/tile-artifact/cuvs-exact-scan`; `scripts/atlas/export-neo4j-to-8098-pagerank-cheirank-v1.py` uses the versioned graph API; `python/atlas_compute/ann_compare.py` compares cuVS exact with CAGRA against the same frozen FP32 snapshot. No live cuVS/CAGRA scan, cuGraph traversal parity, lease-gated request, or WSL conda environment readback was run. Caller mismatch found: legacy `scripts/atlas/atlas_async_rag_pipeline_v1.py` posts to `/pagerank` with an older `{edges,num_nodes}` shape, while current sidecar exposes `/v1/graph/pagerank`; keep this caller unqualified until its request contract is reconciled. Preserve WSL2/Linux RAPIDS as the GPU path; no native Windows cuVS integration or runtime mutation is justified by health/import evidence alone.
- [x] 0.7 Verified the existing `proposal.md`, `design.md`, and `specs/governed-compute-fabric/spec.md` with `openspec status --change parent-atlas-governed-compute-fabric --json`; all planning artifacts report `done`, and the current spec preserves host mutation authority and backend boundaries. No unresolved authority/process-isolation/ABI/mutation decision was introduced in this inventory (2026-12-13).

### Existing ownership matrix (0.1; source/design comparison, 2026-12-13)

| Capability | Existing owner | Boundary / unresolved implementation gap |
|---|---|---|
| Canonical source, packet, chunk, and embedding identity | PostgreSQL 18 canonical tables and current source-admission owners; `codebase_chunk_index.content_embedding_768` owns `semantic_768` | Qdrant point IDs, file paths, historical vectors, and GPU ordinals cannot replace admitted identity or revisions. |
| Retrieval execution and fusion | Go Retrieval is a read-only executor; `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts` owns lane normalization, deduplication, and fusion | One logical lane gets one vote; stale `atlas_async_rag_pipeline_v1.py` still calls the old `:8098/pagerank` shape and is unqualified. |
| Candidate feature snapshot and scoring | Existing `CandidateOrdinalMapV1` / feature compiler and `canonical-rerank-executor.ts`; FourHead retains its 13D ABI | Columnar candidate snapshots are not automatically the 13D ABI. Topology and learned challengers remain auxiliary until qualified evaluation. |
| Graph evidence and traversal | Neo4j is a read-only projection; NetworkX is the CPU oracle; `services/atlas-gpu-8098/app.py` plus `python/atlas_rapids_graph_runtime.py` is the execution-only RAPIDS lane | Graph ranks/coordinates are derived evidence, not identity, ontology admission, extra retrieval votes, or canonical writes. |
| Semantic ANN | PostgreSQL `semantic_768` is canonical; Qdrant `content` and cuVS/CAGRA are rebuildable/search challengers | cuVS/CAGRA live scan and parity were not run in this audit; no native Windows cuVS replacement is justified. |
| ACE, RLM, and cache | Existing SearchRuntime-to-ACE composition, ContextManifest/admission, bounded RLM SearchRuntime adapter, and revision-addressed BitFrost/Valkey cache | ACE does not query stores directly; fixture contracts do not prove current admitted source retrieval, cache write/readback, or production replay. |
| Tensor/residency artifacts | `parent-atlas-tensor-residency-integration` and Python tensor/residency helpers own derived numeric artifacts and bounded residency descriptors | No source identity, retrieval fusion, hidden state, or durable canonical task state; GPU lease/execution receipts remain separate gates. |
| Agentic repair and task completion | Existing batch task E2E orchestrator, task proof-line, host mutation/admission queue, and independent verifier | Recommendations and LangGraph nodes cannot directly write canonical stores or mark tasks complete; host authorization and independent readback remain required. |

This comparison establishes code/design ownership only. The live `:8098` health/import/source-attestation evidence recorded under 0.6 does not establish a semantic retrieval replay, a lease-authorized graph computation, or production ACE/task completion.

### PR #8 scaffold inventory (0.2; 2026-12-13)

| Scaffold | Classification | Evidence and remaining proof |
|---|---|---|
| `.parent-atlas/skills/{semantic-search,graph-evidence,claim-verifier,file-repair}` (four package wrappers, `SKILL.md`, `pyproject.toml`) | `EXISTS_UNPROVEN` | The wrappers declare typed host-bridge calls and proposal-only behavior. No clean revisioned environment install, source-tree admission receipt, or fresh-kernel import/call replay has run. |
| `atlas-kernel-session.ts`, `atlas-skill-admission.ts`, `governed-compute-progress.ts` and their specs | `EXISTS_UNPROVEN` | **15/15 Vitest tests passed** across the three focused suites. This proves host-side schemas and validation only; it does not prove a persistent worker or authenticated bridge. |
| Current-checkout supplement (not part of PR #8): `python/atlas_kernel_session.py` and `python/test_atlas_kernel_session.py` | `EXISTS_UNPROVEN` | **7/7 pytest tests passed** for the Python seam. The module is usable as an in-process test object; no persistent IPython/Jupyter worker, authenticated IPC, or restart/timeout proof was found. |
| `python/atlas_cuvs_resident_registry.py`, `python/atlas_cuvs_resident_sidecar.py`, `python/test_atlas_cuvs_resident_registry.py` | `EXISTS_UNPROVEN` | CPU fixture registry tests passed **11/11**. The sidecar source says its client previously had zero call sites; current live `:8098` is `services/atlas-gpu-8098/app.py`, so these fixtures do not prove the resident sidecar is deployed or wired. |
| `python/parent_atlas_runtime_probe.py` | `EXISTS_UNPROVEN` | Its documented role is observational; it does not create or own a kernel runtime. No live worker lifecycle proof is associated with it. |
| `python/parent_atlas_spectral_multihop.py`, `python/parent_atlas_context_fanout.py`, `python/parent_atlas_code_graph_gpu.py` | `EXISTS_UNPROVEN` | Existing graph-runtime consolidation notes classify these as derived experiments/dead uncalled helpers. They are not governed skill invocations or a replacement for the `:8098` owner. |

No scaffold was upgraded to a live or shadow-integrated status based solely on unit tests. The PR #8 inventory does not establish code deployment, clean skill installation, Python worker isolation, end-to-end DAG dispatch, or production retrieval-to-ACE execution.

## 1. Freeze architectural invariants

- [ ] 1.1 Specify `Python skills = internal composition API`, `MCP/ACP/A2A = governed
      external/action transports`, and `ContextToolDagV1/AceSynthesisGraphV1 = authority,
      ordering, mutation, and validation boundary` as non-negotiable invariants.
- [ ] 1.2 Specify `skill != logical lane != algorithm != executor != transport !=
      representation` and require `AlgorithmExecutionManifestV1` to preserve those
      identities independently.
- [ ] 1.3 Specify `operation contract != native implementation`: one stable Atlas
      operation may be implemented by LibTorch, cuBLASLt, cuVS, cuTile, Triton, CPU,
      or another admitted backend without changing the host contract.
- [ ] 1.4 Specify that Python kernel code may nominate candidates, claims, prefill plans,
      subtasks, and file-mutation plans but may never directly write canonical DB state,
      canonical graph state, repository files, or materialized artifacts.
- [ ] 1.5 Specify that canonical mutation requires exact source evidence, revision CAS,
      host policy authorization, mutation lease/worktree isolation where applicable,
      validator success, and a materialization/rollback receipt.
- [ ] 1.6 Specify `LANE != EXECUTOR` for all skill implementations: multiple semantic
      executors do not create multiple semantic RRF votes; multiple graph algorithms are
      graph features/evidence, not automatic independent votes.
- [ ] 1.7 Specify that low-rank, Hilbert, quaternion, spectral, learned, SOM/KMeans, and
      ANN outputs remain derived/routing/rerank/cache hints unless explicitly promoted by
      an exact/proven owner.

## 2. Reconcile `AtlasKernelSessionV1` and host contracts

- [ ] 2.1 Review the existing `atlas-kernel-session.ts` scaffold against the final specs;
      remove fields that duplicate `ContextToolDagV1`, `WorkflowActionEventV1`, ACE, or
      `AlgorithmExecutionManifestV1` ownership.
- [ ] 2.2 Finalize `AtlasKernelSessionV1` identity: `sessionId`, kernel/environment
      revision, Python revision, workspace/graph revisions, loaded skills, artifact
      handles, capabilities, access policy, and producer revision.
- [ ] 2.3 Finalize `AtlasKernelArtifactHandleV1` for Arrow IPC, mmap tensors, JSON,
      MsgPack, Protobuf, and raw-byte artifacts with checksum, representation revision,
      dimensions, byte length, and read-only semantics.
- [ ] 2.4 Finalize `AtlasKernelHostRequestV1` with workflow/DAG identity, bounded resource
      envelope, evidence references, revision guards, and `canonicalWritesRequested=false`.
- [ ] 2.5 Finalize typed kernel responses: `CandidateSetV1`, `ClaimNominationV1`,
      `PrefillCompilationNominationV1`, `AgenticFileMutationPlanV1`, and
      `SubtaskNominationV1`.
- [x] 2.6 Add schema tests proving kernel responses cannot acquire canonical write
      authority through malformed/extra fields, nested payloads, or response-type
      confusion. Added strict-union adversarial cases for top-level write authority,
      nested candidate fields, and discriminant confusion; focused Vitest passed 6/6
      (2026-12-13).
- [ ] 2.7 Add workflow-binding tests proving a request cannot escape its admitted
      session, workspace revision, workflow revision, DAG node, or resource budget.

## 3. `AtlasSkillAdmissionReceiptV1`

- [ ] 3.1 Define `AtlasSkillAdmissionReceiptV1` with `skillName`, import name, skill and
      package revisions, `SKILL.md` checksum, `pyproject.toml` checksum, source/package
      checksum, dependency-lock checksum, declared host requests, and producer revision.
- [ ] 3.2 Record access declarations for network, filesystem, native extensions,
      subprocess execution, GPU libraries, environment variables/secrets, and external
      services; default every undeclared capability to denied.
- [ ] 3.3 Require `lintPassed`, metadata/frontmatter validation, import validation,
      fixture validation, dependency resolution, and host-policy approval before a skill
      becomes installable.
- [ ] 3.4 Add a dependency/SBOM record that distinguishes pure-Python packages from
      native extensions and captures hashes/versions needed to reproduce the kernel
      environment.
- [ ] 3.5 Add static checks for obvious direct-write APIs (`open(...,'w')`, repository
      mutation helpers, direct Postgres/Qdrant/Neo4j write clients, shell mutation
      helpers) as advisory evidence; do not treat static scanning as a security sandbox.
- [ ] 3.6 Add a skill prompt/instruction safety review gate so untrusted `SKILL.md`
      content cannot be auto-admitted merely because the Python package imports.
- [ ] 3.7 Define revocation: changing any admitted skill file, dependency lock, or
      permission declaration invalidates the old admission receipt and requires
      re-admission before the kernel imports the new revision.

## 4. Persistent `AtlasKernelWorker`

- [ ] 4.1 Implement one revisioned persistent IPython/Jupyter kernel worker owned by the
      TypeScript host; do not let individual skills spawn independent unmanaged kernels.
- [ ] 4.2 Inject exactly one authenticated `host.request()` bridge into the kernel and
      make all authoritative Atlas operations flow through that bridge.
- [ ] 4.3 Install only admitted Python-backed skills into a revisioned kernel environment;
      support editable project installs for development but record the exact source and
      dependency revisions in the session receipt.
- [ ] 4.4 Implement progressive skill disclosure: startup exposes concise admitted skill
      metadata; full `SKILL.md` instructions/module help load only when the skill is used.
- [ ] 4.5 Implement kernel startup, health, interrupt, timeout, restart, and stale-session
      invalidation; a restarted kernel must not silently reuse handles from the previous
      environment/session revision.
- [ ] 4.6 Capture stdout/stderr, warnings, exceptions, wall time, CPU time, peak host
      memory, GPU allocation deltas, and output bytes in a bounded kernel-execution
      receipt without persisting hidden reasoning.
- [ ] 4.7 Integrate the existing Python free-thread/GIL capability probe; choose thread,
      process, asyncio, or isolated GPU worker execution from observed runtime/library
      capability rather than assuming free-thread safety.
- [ ] 4.8 Enforce resource budgets for candidates, graph hops, tool calls, output bytes,
      wall-clock deadline, host memory, and GPU reservation; kernel idleness never grants
      mutation authority.
- [ ] 4.9 Add kernel crash/restart tests proving the TypeScript host remains canonical
      and incomplete Python work cannot leave partially materialized canonical state.

## 5. Python-backed skill packaging

- [ ] 5.1 Reconcile `.parent-atlas/skills/semantic-search/` with the final skill contract;
      expose an async callable that requests the semantic capability from the host rather
      than importing a vector-store writer or a fixed executor.
- [ ] 5.2 Reconcile `.parent-atlas/skills/graph-evidence/`; accept canonical IDs/seeds and
      bounded expansion intent while leaving Neo4j/NetworkX/cuGraph/KAG/HyperGraphRAG
      executor selection to the host.
- [ ] 5.3 Reconcile `.parent-atlas/skills/claim-verifier/`; require evidence references and
      return `SUPPORTED | CONTRADICTED | INSUFFICIENT_EVIDENCE` nominations without
      creating canonical facts.
- [ ] 5.4 Reconcile `.parent-atlas/skills/file-repair/`; return only
      `AgenticFileMutationPlanV1` with base checksum, exact evidence, revision-CAS,
      validation, and no-direct-write guarantees.
- [ ] 5.5 Add `compile-prefill` only after the existing ContextManifest/prefill identity
      owner is reconciled; the skill nominates a cacheable prefill plan but does not own
      the canonical cache or model runtime.
- [ ] 5.6 Add `spawn-subtask` only after DAG admission rules are defined; a Python subtask
      nomination becomes a DAG proposal and cannot directly spawn an unbounded agent.
- [ ] 5.7 Create fresh-kernel import/call fixtures for every skill and prove that calling
      each skill produces only the declared typed host request/response surface.
- [ ] 5.8 Add a duplicate-owner test: skills must not contain direct production queries
      that reproduce SearchRuntime, graph-analysis, RRF, exact-promotion, or materializer
      logic already owned by TypeScript/service modules.

## 6. DAG, MCP, ACP, and A2A integration

- [ ] 6.1 Add kernel-request DAG node/action metadata without creating a second workflow
      engine; reuse `ContextToolDagV1`/`WorkflowActionEventV1` and the existing LangGraph
      execution owner.
- [ ] 6.2 Require an admitted skill invocation to bind to a specific DAG node and produce
      an `AlgorithmExecutionManifestV1`/kernel receipt that identifies skill revision,
      host request kind, algorithm, executor, transport, and representations actually used.
- [ ] 6.3 Route external side effects through existing MCP/ACP/A2A adapters instead of
      exposing every Qdrant/cuVS/cuGraph/analyzer primitive as a model-facing tool.
- [ ] 6.4 Require `EXACT_PROMOTION` ancestry before any tool/action that depends on exact
      source or semantic evidence.
- [ ] 6.5 Require every mutating `AgenticFileMutationPlanV1` to become a host-authorized
      DAG mutation node followed by validator and materializer/rollback nodes.
- [ ] 6.6 Add denial tests: Python cannot bypass tool approval by emitting a crafted
      `WorkflowActionEventV1`, invoking an MCP endpoint directly, or inventing a DAG node.
- [ ] 6.7 Add an end-to-end read-only proof:
      `semantic_search -> graph_evidence -> claim_verifier -> ContextManifest` with no
      canonical writes and revision-qualified evidence throughout.
- [ ] 6.8 Add an end-to-end mutation proof:
      `semantic_search -> graph_evidence -> claim_verifier -> file_repair -> DAG ->
      validator -> materializer`, proving the Python side stops at the mutation plan.

## 7. Artifact, Arrow/mmap, and ACE residency integration

- [ ] 7.1 Reuse the existing ACE/BitFrost/residency owners for artifact placement; kernel
      handles reference resident data but do not become another cache manager.
- [ ] 7.2 Define canonical artifact-handle compatibility for `semantic_768`, PCA/latent
      projections, candidate feature matrices, graph snapshots, hypergraph incidence,
      source cards, and compact top-K artifacts.
- [ ] 7.3 Prefer Arrow IPC/mmap or stable binary handles for large matrices; prohibit
      repeatedly embedding 768-float vectors or large graph payloads in JSON host messages.
- [ ] 7.4 Validate handle checksums and representation/workspace/graph revisions before a
      Python skill can map/read an artifact.
- [ ] 7.5 Add stale-handle rejection and fail-open re-fetch/recompute behavior; stale cache
      data must never silently satisfy exact-promotion or mutation evidence gates.
- [ ] 7.6 Record transfer/recompute cost so ACE can choose VRAM, pinned RAM, host RAM,
      Valkey, Qdrant/Postgres, or disk residency without changing skill semantics.

## 8. Executor registry behind skills

- [ ] 8.1 Add a host-side capability/executor registry that maps semantic search to the
      existing exact/ANN executors (Qdrant/canonical exact, cuVS brute force, CAGRA,
      TurboVec/DiskANN challengers where admitted) without changing the semantic lane.
- [ ] 8.2 Map graph evidence to the existing structural owners and executor choices
      (Postgres/Neo4j/NetworkX/cuGraph/KAG/n-ary hypergraph) while preserving canonical
      relation provenance.
- [ ] 8.3 Map dense projections/rerank feature math to PyTorch/cuBLASLt/custom-kernel
      challengers only after numerical parity; keep CrossEncoder/model inference as a
      distinct neural executor.
- [ ] 8.4 Keep BM25, BM42 experimental, Postgres FTS/trigram, and legacy sparse codecs as
      separately identified lexical signals under one logical lexical vote group.
- [ ] 8.5 Require executor selection to consume the existing resource envelope and
      residency state; a skill name must never hard-code the current preferred GPU/CPU
      executor.
- [ ] 8.6 Emit one execution receipt per actual executor call including implementation
      revision, device/backend, transport, latency, bytes moved, cache status, and
      fallback reason.

## 9. Freeze `AtlasNativeCAbiV1`

- [ ] 9.1 Define a standalone public C header for the long-lived Atlas native ABI; keep it
      independent of Node/V8/N-API, LibTorch/ATen/c10, CUDA runtime/driver handle types,
      C++ STL containers, exceptions, and implementation-specific classes.
- [ ] 9.2 Add `atlas_get_abi_version()` plus ABI-major/minor compatibility rules and a
      function-table/capability discovery API so loaders can reject incompatible backends
      before executing math.
- [ ] 9.3 Define versioned POD structs with `struct_size` and `abi_version`, including
      `AtlasConfigV1`, `AtlasTensorViewV1`, `AtlasTopKOutputV1`, status/error records,
      and opaque `AtlasContext`/artifact/index handles.
- [ ] 9.4 Define stable integer enums for status, dtype, memory device, layout, operation,
      flags, and capability bits; document append-only struct-evolution rules.
- [ ] 9.5 Ban `std::string`, `std::vector`, `std::span`, `std::exception`, `torch::Tensor`,
      `at::Tensor`, `c10::*`, `cudaStream_t`, `cudaEvent_t`, `CUcontext`, `napi_value`,
      V8 handles, or compiler-owned C++ objects from the public ABI.
- [ ] 9.6 Make caller-allocated input/output buffers the default ownership model; where
      backend allocation is unavoidable, pair creation/release functions and require the
      creator backend to free its own allocations.
- [ ] 9.7 Define tensor lifetime/alignment/contiguity/stride semantics and explicit host
      vs device pointer rules; reject ambiguous raw pointers rather than guessing ownership.
- [ ] 9.8 Add ABI header tests for C compilation, C++ inclusion, struct sizes/offsets,
      symbol visibility, and backward-compatible loading across at least two backend builds.

## 10. Thin Node-API adapter (`atlas_native.node`)

- [ ] 10.1 Refactor toward a thin Node-API adapter that depends only on Node-API plus the
      Atlas C ABI; do not let the final adapter link directly against LibTorch/cuVS/CUDA
      implementation libraries when a backend DLL/shared object can own them.
- [ ] 10.2 Preserve Node-API as the JavaScript ABI boundary and treat external native
      library ABI compatibility as a separate problem rather than assuming Node-API makes
      LibTorch/cuVS dependencies stable.
- [ ] 10.3 Move existing `simd-bridge/cpp/binding.cc` operation implementations behind
      Atlas backend functions incrementally; do not big-bang rewrite the working addon.
- [ ] 10.4 Implement TypeScript/Node wrappers for C-ABI status/error handling without
      exposing backend pointers or C++ exceptions to JavaScript.
- [ ] 10.5 Preserve/verify current ArrayBuffer/tensor-lifetime pooling behavior or replace
      it with an explicitly owned buffer strategy that passes GC, worker-thread, and
      backend-unload stress tests.
- [ ] 10.6 Add fallback routing so failure to load an optional native backend degrades to
      an already-proven service/Python/CPU path instead of making application startup fail.

## 11. Runtime backend loading and Windows DLL hardening

- [ ] 11.1 Define a versioned native backend package layout, e.g.
      `native/backends/<backend-id>/atlas_backend.{dll|so}` plus a checksum/capability
      manifest and backend-owned dependency directory.
- [ ] 11.2 On Windows, replace broad `PATH` mutation with an explicit absolute backend
      directory and controlled `SetDefaultDllDirectories`/`AddDllDirectory`/
      `LoadLibraryEx` search policy where supported.
- [ ] 11.3 Load only the selected backend by absolute/full path and resolve the Atlas ABI
      function table through `GetProcAddress`; reject missing mandatory symbols before
      creating an `AtlasContext`.
- [ ] 11.4 Record backend ID, Atlas ABI version, compiler/runtime, library revisions,
      CUDA/cuDNN revisions, compute capability, exported capabilities, and binary checksum
      in `AtlasNativeBackendReceiptV1`.
- [ ] 11.5 Ensure unload/reload is blocked while backend-owned contexts/buffers/operations
      remain live; add deterministic lifecycle/refcount tests.
- [ ] 11.6 Test missing DLL, wrong ABI major, missing symbol, checksum mismatch, incompatible
      CUDA runtime, and dependency-search failure as distinct typed errors.
- [ ] 11.7 Keep cuVS/RAPIDS Linux/WSL2 packaging separate from Windows-native LibTorch
      packaging unless a supported native-Windows cuVS path is proven; do not force one
      loader model across unsupported platforms.

## 12. LibTorch backend implementation

- [ ] 12.1 Build `atlas_backend_libtorch_<revision>` behind `AtlasNativeCAbiV1`; keep all
      `torch::Tensor`/ATen/c10/LibTorch objects strictly inside the backend.
- [ ] 12.2 Implement `atlas_batch_cosine_topk_v1` using caller-owned tensor views and
      outputs: validate shapes/dtypes, wrap/copy safely, normalize, execute GEMV/GEMM,
      select top-K, and return only scores/ordinals through the C ABI.
- [ ] 12.3 Implement CPU reference parity for cosine/top-K and establish deterministic
      canonical tie ordering outside backend-specific unstable `topk` tie order.
- [ ] 12.4 Add device/resource context creation with explicit CUDA availability,
      compute-capability, stream policy internal to the backend, and typed failure status.
- [ ] 12.5 Package LibTorch/CUDA/cuDNN dependencies with a backend manifest so upgrading
      LibTorch produces a new backend package rather than a new Node-facing ABI.
- [ ] 12.6 Prove numerical parity and lifetime safety for LibTorch backend operations
      before replacing any current native operation owner.

## 13. LibTorch Stable ABI as an optional backend optimization

- [ ] 13.1 After `AtlasNativeCAbiV1` is frozen and proven, inventory which backend
      operations fit PyTorch's stable LibTorch subset and which still require ordinary
      version-specific ATen/LibTorch APIs.
- [ ] 13.2 Build one experimental stable-ABI backend using `torch::stable::*` and the
      supported `TORCH_TARGET_VERSION` mechanism; keep it behind the same Atlas C ABI.
- [ ] 13.3 Verify the stable backend across at least two compatible PyTorch releases;
      compare numerical results, startup/load behavior, performance, and binary size.
- [ ] 13.4 Treat failure to fit the stable subset as a packaging/rebuild cost only; never
      weaken or redesign `AtlasNativeCAbiV1` merely to satisfy PyTorch stable-ABI coverage.

## 14. Alternate native/GPU backends

- [ ] 14.1 Implement a cuBLASLt-backed dense cosine/GEMM challenger only after the
      LibTorch/CPU operation contract and parity corpus are frozen.
- [ ] 14.2 Evaluate a cuTile/Triton/CUTLASS implementation for compact top-K preparation,
      low-rank projection, ALT reduction, quaternion batches, or fused feature epilogues;
      promote only measured hot paths.
- [ ] 14.3 Where binary integration is preferable to service calls, use NVIDIA cuVS's
      stable C ABI rather than binding the C++ API directly; preserve cuVS ABI-major
      compatibility rules in backend receipts.
- [ ] 14.4 Keep cuGraph/cuDF/cuSPARSE algorithms behind the existing RAPIDS/WSL2 worker or
      a separately versioned C/service backend; do not leak RAPIDS Python/C++ types across
      the Atlas native ABI.
- [ ] 14.5 Add backend parity matrices showing operation contract, supported dtype/device,
      exact/approximate semantics, deterministic claim, latency, throughput, VRAM, and
      fallback behavior.

## 15. Prefill, model runtime, and cache nominations

- [ ] 15.1 Reuse the existing ContextManifest owner to build prefill identity from
      ContextManifest checksum + model revision + adapter revision + prompt-template
      revision + evidence revisions; do not checksum arbitrary serialized protobuf bytes
      as a long-term canonical identity.
- [ ] 15.2 Let Python `compile_prefill` nominate a prefill/cache artifact only; the host
      validates revisions, resource policy, model runtime, and cache eligibility.
- [ ] 15.3 Keep llama-server, PyTorch/Inductor/Triton, and TensorRT-LLM runtime identities
      separate from the Python skill interface and record the backend actually selected.
- [ ] 15.4 For hybrid Ornith-style sequence models, keep recurrent-state and full-attention
      KV-cache residency accounting separate in the resource policy.
- [ ] 15.5 Add cache invalidation tests proving a change in model, adapter, prompt template,
      exact evidence, or representation revision prevents stale prefill reuse.

## 16. Policy, DSPy/RL, and orchestration boundaries

- [ ] [workstation-p19] `POLICY-BASELINE-REPLAY-01`: Replay the existing deterministic policy against one frozen, already-legal action set and qualified input snapshot; require stable output under fixed seed, explicit tie/missing-feature behavior, bounded resource use, and a checksummed receipt with `writesPerformed=false`. Do not train a policy, authorize actions from scores, or create/persist revision fields before workstation P20 closes.
- [ ] 16.1 Keep deterministic DAG legality, mutation authorization, exact promotion, and
      resource hard limits outside DSPy/RL/LLM control.
- [ ] 16.2 [workstation-p20] Permit DSPy to optimize skill/program selection only inside an already
      legal host action set; require held-out evaluation and a checksummed policy-artifact receipt.
      Do not add persisted `*_revision` fields before workstation P20 closes.
- [ ] 16.2a [workstation-p21] Evaluate GEPA reflective program/prompt optimization only against
      frozen RouteTrace/eval receipts with a held-out comparison; emit a checksummed challenger
      receipt and keep the optimized prompt/program in shadow (no production mutation or promotion).
- [ ] 16.3 Permit PyTorch policy/RL experiments to learn expected utility/cost from
      `WorkflowActionEventV1` + `ExecutionReceiptV1` history only after packet/action-level
      outcome attribution is populated and validated.
- [ ] 16.4 Keep HMM/Viterbi experiments as optional sequence-policy helpers inside the
      DAG; they may rank/navigate legal next actions but cannot replace the DAG or authorize
      MCP mutations.
- [ ] 16.5 Record policy revision and all chosen executor/skill actions so later learning
      can distinguish policy effects from retrieval/model/backend effects.

### P22 — later learned-policy experiment gates (not P18 reranking or P25 policy-model training)

P22 may evaluate decision policies over an already legal host action set. It does not own
retrieval, canonical identity, action authorization, mutation, or production model activation.
XGBoost/cross-encoder ranking stays under P18. PPO or other model-policy weight training stays
under P25 and remains eval-only unless its own promotion gate changes. These tasks refine 16.1–16.5;
they do not close them by declaration.

- [ ] P22-01 EVENT-OWNER-AND-COVERAGE: identify the existing `WorkflowActionEventV1` and
      `ExecutionReceiptV1` producers/readers; produce a read-only census linking workflow, action,
      packet/candidate, source/workspace revision, selected legal action, executor/policy revision,
      and verified outcome. Unattributed or contradictory events are excluded, not labeled.
- [ ] P22-02 OUTCOME-ATTRIBUTION: define outcome eligibility from independently verified execution,
      validation, and human review events. Do not synthesize reward labels from model confidence,
      retrieval scores, recommendation acceptance alone, or a model's own generated claims.
- [ ] P22-03 FROZEN-EVAL-CORPUS: materialize a checksum-sealed, revision-qualified evaluation
      manifest from the eligible event cohort with deterministic workflow/time/source-grouped
      train/validation/held-out splits. Prove duplicate and temporal leakage checks; no corpus
      manifest may be rebuilt from a moving `LIMIT` query during evaluation.
- [ ] P22-04 OBJECTIVE-AND-HARD-CONSTRAINTS: predeclare measurable utility/cost terms, missing-data
      policy, safety penalties, and evaluator version. The host retains deterministic DAG legality,
      authorization, exact evidence promotion, budget caps, and resource hard limits outside any
      learned score.
- [ ] P22-05 DETERMINISTIC-BASELINE-REPLAY: replay the frozen held-out tasks against the current
      deterministic policy and one candidate policy using the same legal action sets and evidence
      snapshots. Record utility/cost, task success, regressions, unsafe proposals, latency, and
      resource use with reproducible seeds/configuration.
- [ ] P22-06 CANDIDATE-EVALUATION: compare a learned expected-utility/cost policy against the
      deterministic baseline on untouched held-out workflows; require predeclared acceptance
      thresholds, uncertainty/calibration reporting, and subgroup/regression analysis. A better
      aggregate score cannot excuse a safety-constraint violation.
- [ ] P22-07 ISOLATED-ARTIFACT: only after P22-01 through P22-06 pass, optionally create a
      non-production policy artifact in an isolated evaluation environment. Bind it to the frozen
      corpus checksum, feature/schema revision, objective/evaluator revision, code/config revision,
      and artifact digest. This is not permission for PPO, QLoRA, live scoring, or canonical writes.
- [ ] P22-08 SHADOW-AND-ROLLBACK: if separately approved, run bounded shadow comparison that emits
      proposals/receipts only; host action selection remains deterministic and authoritative. Define
      stop thresholds, rollback to the deterministic policy, and proof that no candidate proposal
      bypasses authorization or mutates stores.
- [ ] P22-09 PROMOTION-DECISION: record explicit human-reviewed retain/reject decision and
      revisioned policy receipt. Until that receipt exists, status remains `EXPERIMENTAL_ONLY`; no
      P22 result changes OpenSpec task status, ranking ownership, or production defaults.

### Parent Atlas workstation end-to-end phase crosswalk (2026-09-30)

This is a coordination checklist for the canonical P11–P30 phase index in
`parent-atlas-workstation-todo.md`, not a replacement owner or a second implementation plan.
The linked OpenSpec change owns each detailed task and evidence receipt. Keep each item open
until its owning change records the required proof; do not infer completion from a child
change's aggregate checkbox count or a fixture-only test. Refresh live baselines before
execution because counts and service state can drift.

- [ ] WSF-01 SOURCE-AND-INDEX-BASELINE (P12/P13/P17): resume the frozen, exact-byte Graphify
      manifest through deterministic, bounded shards using the existing extractor and writer;
      reconcile per-file commits, source/workspace revision bindings, digest checks, parser
      provenance, and terminal readback outcomes. Keep drifted, missing-revision, and parse-failed
      rows separately classified. Owners: `parent-atlas-ace-rlm-bitfrost-integration` and
      `parent-atlas-retrieval-lineage-dag-convergence`.
- [ ] WSF-02 SOURCE-CAPABILITY-REGISTRY (P13/P16/P17): define the Pokédex-style capability view
      over existing canonical source, symbol, AST, feature, and evidence owners; link domain
      classes and stable feature IDs to revision-qualified `source_ref`/`packet_key` records.
      Keep taxonomy descriptive, and keep ast-grep, LSP, NLP, and graph observations as separately
      revisioned enrichments. Owners: `parent-atlas-workstation-domain-classifier` and
      `parent-atlas-candidate-feature-execution-fabric`.
- [ ] WSF-03 SEMANTIC-AND-LATENT-LINEAGE (P17): identify one canonical EmbeddingGemma writer for
      `semantic_768`; establish immutable model/tokenizer/producer revisions and per-row input,
      representation, and vector digests with canonical readback. Freeze the exact training
      cohort before training the declared `768 → 512 → 256 → 128` model; derive `latent_64` only
      from `latent_128`, and treat `topology_4d` as a separate projection. Do not run the retired
      384-wide trainer or train from an unbound corpus. Owners: `parent-atlas-ace-rlm-bitfrost-
      integration`, `parent-atlas-semantic-768-canonical-contract`, and
      `parent-atlas-topology-representation-admission`.
- [ ] WSF-04 ORDINAL-AND-PROJECTION-CLOSURE (P12/P17): refresh the admitted-cohort census; resolve
      missing physical chunks and duplicate canonical identity only through their established
      owners; regenerate the full ordinal artifact from current qualified authority; prove exact
      identity/revision coverage, uniqueness, and deterministic replay. Then bind projection
      inputs and readbacks to the sealed cohort. Do not patch an old artifact, synthesize ordinals,
      or widen eligibility. Owner: `parent-atlas-ace-rlm-bitfrost-integration`.
- [ ] WSF-05 RETRIEVAL-AND-GRAPH-PARITY (P15/P16/P27–P30): close SearchRuntime's lane
      normalization, deduplication, and single fusion vote; then validate bounded graph/ontology/
      hypergraph expansions against the CPU oracle and their existing GPU/graph executors. Graph,
      KMeans, SOM, manifold, RFF, and topology outputs remain derived ranking evidence, never
      identity authority or extra lane votes. Owners: `parent-atlas-retrieval-fusion-reachability`,
      `parent-atlas-retrieval-lineage-dag-convergence`, and
      `parent-atlas-retrieval-lod-algorithm-taxonomy`.
- [ ] WSF-06 ACE-AND-CACHE-PRODUCTION-PROOF (P11/P14): wire live retrieval through the canonical
      admitted resolver → `AcePacketV3` → `ContextManifest` path and prove grounded readback. Only
      after that, prove deterministic identity/revision/checksum-bound BitFrost key derivation and
      bounded cache write/readback through the existing cache owner. Do not treat legacy
      `ace_context_sources`, Redis/Valkey TTL, or semantic similarity as authority. Owners:
      `parent-atlas-ace-rlm-bitfrost-integration` and
      `parent-atlas-ace-bitfrost-cache-correctness`.
- [ ] WSF-07 OFFICIAL-DOCUMENTATION-CORPUS: resolve selected dependencies from an explicit repo
      directory and manifest/lock files; capture version-qualified official docs using the
      existing BeautifulSoup/Firecrawl pipeline; validate immutable run/page/chunk receipts and
      the existing Postgres 18/Drizzle owner before indexing docs for bounded MCP retrieval.
      Preserve package/version skew as an audit result; do not bulk-upgrade dependencies or add a
      parallel docs table/crawler. Owner: `parent-atlas-ace-rlm-bitfrost-integration` LIBDOC gates.
- [ ] WSF-08 RERANKING-AND-POLICY-EVALUATION (P18–P22): evaluate reranker challengers on a frozen,
      leakage-checked corpus against the dedicated baseline; separately complete deterministic
      policy, DSPy/GEPA workflow, and P22 learned-policy gates in their owner changes. No candidate
      becomes production default or mutation authority from model score, user acceptance, or
      fixture evidence alone. Owners: `parent-atlas-best-fit-score-fabric` and this change.
- [ ] WSF-09 TRANSPORT-AND-GPU-EXECUTION-PROOFS (P23/P24): validate each claimed MCP/ACP/A2A/gRPC
      transport and CPU/GPU executor against its live runtime boundary, bounded request/response
      schema, identity/revision metadata, CPU oracle parity, resource envelope, and rollback.
      Keep native Windows, WSL2, and Docker capabilities distinct until each has its own receipt.
      Owners: `parent-atlas-transport-memory-boundaries`,
      `parent-atlas-gpu-graph-vector-substrate`, and
      `parent-atlas-gpu-runtime-abi-alignment`.
- [ ] WSF-10 LONG-CONTEXT-AND-MODEL-POLICY-CHALLENGERS (P11/P25): keep YaRN, KV quantization,
      TurboQuant/RotorQuant, QLoRA/PPO, and TensorRT-RTX in isolated, receipt-backed evaluation
      lanes. Prove exact model/build/configuration, full-token acceptance, quality, memory,
      latency, and rollback before any profile promotion; do not persist model KV/tensors or
      hidden reasoning in canonical stores or BitFrost. Owners: `parent-atlas-ace-rlm-bitfrost-
      integration`, `parent-atlas-best-fit-score-fabric`, and the runtime/GPU owner changes.
- [ ] WSF-11 ADMISSION-AND-END-TO-END-READBACK: rerun the canonical projection admission audit
      only after upstream owners have current receipts; verify each predicate from producer
      evidence and independent readback. Report PASS/PARTIAL/NOT_PROVEN per predicate and keep
      projection apply fail-closed unless every required admission predicate passes.

The canonical execution dependency remains P12 → P13 → P15 → P16 → P17 → P18 → P14 → P20/P21
→ P11/P25, with P22, P23, P24, and P27–P30 kept as explicitly separate evaluation/transport/
execution lanes. This crosswalk does not authorize database migrations, corpus writes, cache
population, model training, dependency upgrades, service restarts, or projection promotion.

## 17. Execution identity and receipts

- [ ] 17.1 Extend `AlgorithmExecutionManifestV1` or add a linked kernel receipt so every
      skill call answers: skill revision, representation/geometry, algorithm, executor,
      device, model/router, serialization/parser, transport, cache/residency state, and
      exact/approximate role.
- [ ] 17.2 Define `AtlasKernelExecutionReceiptV1` with request/session/workflow identity,
      input/output artifact checksums, resource usage, host calls, fallback/degradation,
      warnings/errors, and producer revision.
- [ ] 17.3 Define `AtlasNativeBackendReceiptV1` and link it to execution manifests for
      native operations so a receipt can distinguish `CUBLASLT`, `LIBTORCH`, `CUVS`,
      `CUTILE`, or fallback execution under one operation contract.
- [ ] 17.4 Join validation/materialization outcomes back to action/kernel receipts without
      persisting private chain-of-thought or untyped notebook state.
- [ ] 17.5 Add deterministic canonical-JSON/hash rules for receipt identity and Merkle-like
      lineage; hashes provide integrity/lineage, never semantic relevance.

## 18. Security and trust hardening

- [ ] 18.1 Document that persistent Python is not a security sandbox; model/kernel code
      executes with worker OS permissions unless process/OS isolation separately constrains it.
- [ ] 18.2 Run the kernel under the least-privileged practical user/process identity and
      evaluate OS/process isolation (Windows Job Object/restricted token and/or WSL/container
      worker) without making unproven sandbox claims.
- [ ] 18.3 Disable network access by default for skills; create an explicit allowlisted
      host/service request path for skills that genuinely require external network data.
- [ ] 18.4 Prevent skill packages from receiving production DB credentials or repository
      write tokens directly; inject only short-lived/least-privilege host capability handles.
- [ ] 18.5 Add dependency provenance/checksum verification and a review workflow for
      third-party skills before admission; never auto-install arbitrary public skill folders.
- [ ] 18.6 Add adversarial fixtures for malicious `SKILL.md`, dependency confusion,
      subprocess escape attempts, direct filesystem mutation, forged host requests, oversized
      outputs, infinite loops, and GPU/host-memory exhaustion.
- [ ] 18.7 Verify host-side revision/CAS/validator controls still prevent canonical mutation
      even when the kernel process is treated as fully compromised.

## 19. Test and proof ladder

- [ ] 19.1 Run targeted TypeScript typecheck/Vitest for kernel contracts, skill admission,
      DAG binding, execution manifests, and native backend schemas; record exact commands
      and results in a proof report.
- [ ] 19.2 Create a fresh Python environment/kernel fixture that installs only admitted
      skills and proves each import/call contract without relying on an already-warm developer
      environment.
- [ ] 19.3 Prove `semantic_search -> graph_evidence -> claim_verifier` against frozen
      fixture data and then against one live read-only revision, preserving canonical IDs and
      evidence lineage.
- [ ] 19.4 Prove `file_repair` cannot write a file directly, then prove the host can accept
      the same plan through CAS + validator + materializer on an isolated test worktree.
- [ ] 19.5 Add kernel restart, timeout, cancellation, duplicate-request, stale-artifact,
      stale-session, and host-unavailable recovery tests.
- [ ] 19.6 Build/load two Atlas native backend revisions against one unchanged Node-API
      adapter and prove ABI negotiation, operation parity, and typed rejection of an
      incompatible ABI major.
- [ ] 19.7 Stress allocator/tensor lifetime across GC, worker threads, repeated native calls,
      backend reload attempts, and process shutdown; no cross-DLL allocator free is allowed.
- [ ] 19.8 Run CPU reference <-> LibTorch <-> cuBLASLt/cuVS/custom-kernel numerical parity
      for each native operation before any challenger is promoted.
- [ ] 19.9 Run resource-envelope stress tests under VRAM pressure and verify ACE/offload/
      fallback choices do not change canonical semantics.
- [ ] 19.10 Produce one complete receipt chain from query -> skill -> host request -> executor
      -> exact promotion -> ContextManifest -> MCP/DAG action -> validation -> materialization.

## 20. Rollout and ownership migration

- [ ] 20.1 Stage kernel/skills as read-only shadow capability first; existing production
      SearchRuntime/DAG/MCP/native owners remain authoritative during comparison.
- [ ] 20.2 Require a frozen replay corpus and two-run determinism/lineage proof before
      promoting any skill path to an active model-facing capability.
- [ ] 20.3 Promote one capability at a time (`semantic_search`, then graph evidence, then
      claim verification, then mutation-plan nomination) and keep a feature flag/rollback path.
- [ ] 20.4 Do not remove low-level MCP/tools or current Node native exports until usage
      traces prove the higher-level skill/ABI path covers their required behavior and a rollback
      release exists.
- [ ] 20.5 After the thin Node-API/C-ABI backend split is proven, classify old monolithic
      bridge exports as retained compatibility, deprecated, or removable; archive rather than
      delete proof scripts and migration evidence.
- [ ] 20.6 Only after all authority and proof gates pass, update architecture docs/OpenSpec
      specs to declare the governed kernel and Atlas C ABI as live owners.

## 21. Long-term experiments — explicitly blocked on core proof

- [ ] 21.1 Evaluate persistent free-threaded Python only after imported scientific/GPU
      extensions are verified not to silently re-enable the GIL or introduce unsafe concurrency.
- [ ] 21.2 Evaluate skill-generation/refinement from successful trajectories only through
      the same admission/review pipeline; self-authored skills do not receive automatic trust.
- [ ] 21.3 Evaluate CUDA Graph capture/replay for repeatedly selected fixed-shape native
      operation sequences after execution identity and tensor lifetimes are stable.
- [ ] 21.4 Evaluate a stable-ABI cuVS/native in-process path versus the existing WSL2 service
      path only when deployment/latency measurements justify the added lifecycle complexity.
- [ ] 21.5 Evaluate Rust/C++ sidecars for CPU-bound or isolation-sensitive operations only
      behind the same host contracts; implementation language must not change model-facing skills.
- [ ] 21.6 Evaluate automatic backend autotuning and hardware-response surfaces only with
      target-hardware receipts; never promote Blackwell-tuned launch parameters as 3060-Ti
      execution policy without target-GPU measurement.

## 22. Final acceptance gates

- [ ] 22.1 `KERNEL_NO_CANONICAL_WRITES`: a hostile/misbehaving kernel cannot perform a
      canonical mutation without going through host authorization and validation.
- [ ] 22.2 `SKILL_ADMISSION_REPRODUCIBLE`: an admitted skill revision can be rebuilt in a
      clean kernel environment from its recorded source/dependency checksums.
- [ ] 22.3 `SKILL_SURFACE_SMALL`: the model can compose the core workflow through a small
      higher-level Python skill surface without exposure to every low-level executor/tool.
- [ ] 22.4 `DAG_REMAINS_AUTHORITY`: MCP/ACP/A2A actions, mutation ordering, retries,
      validation, rollback, and materialization remain owned by the authoritative DAG.
- [ ] 22.5 `NATIVE_C_ABI_STABLE`: one unchanged Node-API adapter successfully loads at least
      two compatible backend implementations and rejects an incompatible ABI safely.
- [ ] 22.6 `NO_CPP_TYPES_ACROSS_ABI`: automated header/export inspection finds no forbidden
      C++/LibTorch/CUDA/Node implementation types in the public Atlas C ABI.
- [ ] 22.7 `CALLER_OWNED_MEMORY_PROVEN`: native allocation/lifetime tests show no allocator
      ownership crosses incompatible DLL/runtime boundaries.
- [ ] 22.8 `EXECUTION_IDENTITY_COMPLETE`: every live skill/native/backend call can answer
      what representation, algorithm, executor, backend/device, transport, revision, and cache/
      residency state actually ran.
- [ ] 22.9 `EXACT_PROMOTION_PRESERVED`: Python skills, ANN/low-rank/GPU challengers, and
      caches cannot bypass the existing exact-evidence promotion gates.
- [ ] 22.10 `ROLLBACK_PROVEN`: disabling the governed kernel/native backend path restores the
      previous proven production owners without data migration or canonical-state repair.

### P19 bounded deterministic policy proof cross-reference — 2026-10-16

`docs/reports/p14-p15-p19-cache-fusion-policy-receipt-v1.json` records six
deterministic policy-state decisions, legal-action-mask checks, high-pressure
demotion, and classifier fallback from a legacy revision label. This is a
bounded policy/helper proof only; it does not prove production classifier
inputs, current model identity, trained/adaptive policy, or live retrieval and
execution. Keep P19 partial and do not promote policy authority from this
receipt.
P12/P17 source-symbol authority checkpoint (2026-10-23): see `.tmp/atlas/source-symbol-authority-readiness/20261023T-current01/receipt.json` (SHA-256 `e2ed39cd5cb512603724414efd63b97adf6667b8069560bed4394557ea1650f1`). A repeatable-read, read-only join proves one exact source binding for the historical symbol row but finds no AST row at its path and an unqualified packet (`source_revision=NULL`, legacy `workspace_revision=0`). The v2 AST table is absent; its DDL remains draft-only. Preserve P12/P17 and projection gates as open; no write or Graphify execution is authorized.

### Kernel host-bridge scaffold handoff (2026-12-13)

Task 2.6 is now complete: the frontend nomination union rejects top-level
canonical-write claims, unexpected nested candidate fields, and response
discriminant confusion. `npm exec -- vitest run
src/lib/server/atlas/kernel/atlas-kernel-session.spec.ts` passed 6/6. OpenSpec
progress is now 10/180; kernel transport/lifecycle tasks remain open.

Added a bounded Python-side seam in `python/atlas_kernel_session.py`:
`install_authenticated_host_request_bridge()` accepts one host-owned callback,
and `request_host()` checks session/workspace/source revisions, known artifact
IDs, serialized request byte budget, response schema/identity, and the
`canonical_authority=false` boundary before returning a response. The seam
does not hold credentials or claim to authenticate its callback; the future
TypeScript process adapter must establish the authenticated session-scoped
channel before injecting it. This is not a persistent IPython/Jupyter worker,
IPC transport, or security sandbox.

Focused validation: `py -3.13 -m pytest python/test_atlas_kernel_session.py -q`
passed 11/11. The added cases cover missing/duplicate bridge installation,
stale-session rejection before forwarding, host response identity/authority
drift, and request-byte-budget rejection. Existing 4.1 and 4.2 task boxes stay
unchecked: the Python protocol uses snake_case fields while the frontend
contract in `sveltekit-frontend/src/lib/server/atlas/kernel/atlas-kernel-session.ts`
uses a distinct host request shape, and no live authenticated transport or
persistent worker lifecycle is implemented.

Next workflow: reconcile the frontend and Python envelope schemas in one
versioned adapter; implement the host-owned IPC/session binding and persistent
kernel supervisor; then test fresh startup, one bridge request, unauthorized
and stale-session refusal, timeout/interrupt, crash/restart invalidation, and
host-side canonical-state preservation. Do not enable Python-backed skills or
mark 4.1/4.2 complete until those integration receipts exist. No service,
database, GPU, cache, or task-board writes were performed.
