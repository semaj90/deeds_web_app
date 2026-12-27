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

- [x] COMPUTE-BACKEND-RECONCILE-01 inventory admitted backend implementations and map
  real execution/transport/checkpoint behavior to existing coordinate enums; prove
  pause/resume/retry and authorization preservation before claiming backend durability.
  (`2026-12-13`: enabled `LANGGRAPH_CHECKPOINT_ENABLED=true` + `LANGGRAPH_CHECKPOINT_SETUP=true` on `legal-ai-langgraph` `:8091` against PG18 `langgraph_py`; verified live `AsyncPostgresSaver` `aput` → `docker restart legal-ai-langgraph` → `aget_tuple` readback + HTTP `400` missing `thread_id` + HTTP `403` `RESUME_GRANT_EXPIRED` / `RESUME_WORKSPACE_REVISION_DRIFT` + `RESUME_AUTHORIZED` in `docs/reports/langgraph-checkpoint-reconcile-receipt-v1.json`).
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

Existing identity protection is source/fixture-proven: `workflow-checkpoint-binding-v1` binds workflow ID/revision, action ID, DAG node, attempt, checkpoint ID/revision, provider, and coordinate checksum to `WorkflowActionEventV1`. The coordinate/checkpoint tests passed 6/6, including stable identity across retries and rejection of mismatched/tampered bindings. On `2026-12-13`, `docker/langgraph-synthesis/checkpoint_resume_auth.py` (`WorkflowCheckpointResumeBindingV1`, `validate_resume_authorization`) was wired into `docker/langgraph-synthesis/app.py` (`/synthesize`) and verified via `test_checkpoint_resume_auth.py` (4/4 + 6/6 research contracts = 10 passed). Live `:8091/health/summary` still reports `langgraph_checkpoint.enabled=false`, so COMPUTE-BACKEND-RECONCILE-01 remains open pending live `LANGGRAPH_CHECKPOINT_ENABLED=true` and an end-to-end live pause → restart → resume/retry receipt.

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

- [x] 1.1 Specify `Python skills = internal composition API`, `MCP/ACP/A2A = governed
      external/action transports`, and `ContextToolDagV1/AceSynthesisGraphV1 = authority,
      ordering, mutation, and validation boundary` as non-negotiable invariants. (`2026-12-14`: frozen in `design.md` §1.1 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.2 Specify `skill != logical lane != algorithm != executor != transport !=
      representation` and require `AlgorithmExecutionManifestV1` to preserve those
      identities independently. (`2026-12-14`: frozen in `design.md` §1.2 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.3 Specify `operation contract != native implementation`: one stable Atlas
      operation may be implemented by LibTorch, cuBLASLt, cuVS, cuTile, Triton, CPU,
      or another admitted backend without changing the host contract. (`2026-12-14`: frozen in `design.md` §1.3 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.4 Specify that Python kernel code may nominate candidates, claims, prefill plans,
      subtasks, and file-mutation plans but may never directly write canonical DB state,
      canonical graph state, repository files, or materialized artifacts. (`2026-12-14`: frozen in `design.md` §1.4 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.5 Specify that canonical mutation requires exact source evidence, revision CAS,
      host policy authorization, mutation lease/worktree isolation where applicable,
      validator success, and a materialization/rollback receipt. (`2026-12-14`: frozen in `design.md` §1.5 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.6 Specify `LANE != EXECUTOR` for all skill implementations: multiple semantic
      executors do not create multiple semantic RRF votes; multiple graph algorithms are
      graph features/evidence, not automatic independent votes. (`2026-12-14`: frozen in `design.md` §1.6 and `specs/governed-compute-fabric/spec.md`.)
- [x] 1.7 Specify that low-rank, Hilbert, quaternion, spectral, learned, SOM/KMeans, and
      ANN outputs remain derived/routing/rerank/cache hints unless explicitly promoted by
      an exact/proven owner. (`2026-12-14`: frozen in `design.md` §1.7 and `specs/governed-compute-fabric/spec.md`.)

## 2. Reconcile `AtlasKernelSessionV1` and host contracts

- [x] 2.1 Review the existing `atlas-kernel-session.ts` scaffold against the final specs;
      remove fields that duplicate `ContextToolDagV1`, `WorkflowActionEventV1`, ACE, or
      `AlgorithmExecutionManifestV1` ownership. (`2026-12-13`: verified `atlas-kernel-session.ts` delegates DAG ownership to `ContextToolDagV1Schema` and uses `.strict()` schemas with zero duplicated workflow/ACE/manifest ownership; `atlas-kernel-session.spec.ts` 11/11).
- [x] 2.2 Finalize `AtlasKernelSessionV1` identity: `sessionId`, kernel/environment
      revision, Python revision, workspace/graph revisions, loaded skills, artifact
      handles, capabilities, access policy, and producer revision. (`2026-12-13`: verified `AtlasKernelSessionV1Schema` in `atlas-kernel-session.spec.ts` 11/11).
- [x] 2.3 Finalize `AtlasKernelArtifactHandleV1` for Arrow IPC, mmap tensors, JSON,
      MsgPack, Protobuf, and raw-byte artifacts with checksum, representation revision,
      dimensions, byte length, and read-only semantics. (`2026-12-13`: verified all 6 formats and `readOnly: true` enforcement in `atlas-kernel-session.spec.ts` 11/11).
- [x] 2.4 Finalize `AtlasKernelHostRequestV1` with workflow/DAG identity, bounded resource
      envelope, evidence references, revision guards, and `canonicalWritesRequested=false`.
      (`2026-12-13`: aligned all 8 capability request kinds across TS `AtlasKernelHostRequestKindSchema` and Python `KernelRequest.to_host_request_v1()` / `AtlasKernelWorker.request_host`; verified via `atlas-kernel-session.spec.ts` 10/10 including live `py -3.13` wire JSON parse, and `python/test_atlas_kernel_session.py` 12/12).
- [x] 2.5 Finalize typed kernel responses: `CandidateSetV1`, `ClaimNominationV1`,
      `PrefillCompilationNominationV1`, `AgenticFileMutationPlanV1`, and
      `SubtaskNominationV1`. (`2026-12-13`: verified all 5 discriminated-union nomination schemas and `canonicalWrites: false` enforcement in `atlas-kernel-session.spec.ts` 11/11).
- [x] 2.6 Add schema tests proving kernel responses cannot acquire canonical write
      authority through malformed/extra fields, nested payloads, or response-type
      confusion. Added strict-union adversarial cases for top-level write authority,
      nested candidate fields, and discriminant confusion; focused Vitest passed 6/6
      (2026-12-13).
- [x] 2.7 Add workflow-binding tests proving a request cannot escape its admitted
      session, workspace revision, workflow revision, DAG node, or resource budget.
      Added session/workflow/DAG/capability/graph binding checks and hard ceilings
      for candidate count, graph hops, tool calls, 8 MiB output bytes, and deadline;
      focused Vitest passed 8/8 (2026-12-13).

## 3. `AtlasSkillAdmissionReceiptV1`

- [x] 3.1 Define `AtlasSkillAdmissionReceiptV1` with `skillName`, import name, skill and
      package revisions, `SKILL.md` checksum, `pyproject.toml` checksum, source/package
      checksum, dependency-lock checksum, declared host requests, and producer revision.
      Strict schema + checksum/revision tests pass in `atlas-skill-admission.spec.ts`.
- [x] 3.2 Record access declarations for network, filesystem, native extensions,
      subprocess execution, GPU libraries, environment variables/secrets, and external
      services; default every undeclared capability to denied. Required strict permission
      fields reject missing/unknown declarations; worker admission also limits declared
      host requests to session capabilities. This records policy but does not sandbox
      Python filesystem/network/process access.
- [x] 3.3 Require `lintPassed`, metadata/frontmatter validation, import validation,
      fixture validation, dependency resolution, and host-policy approval before a skill
      becomes installable. `validateAtlasSkillAdmissionSetV1` rejects any missing gate,
      requires the host approval verifier for non-empty skill sets, and runs before worker
      spawn; focused tests fail each gate independently. Actual package installation is
      separately tracked in 4.3.
- [x] 3.4 Add a dependency/SBOM record that distinguishes pure-Python packages from
      native extensions and captures hashes/versions needed to reproduce the kernel
      environment. `AtlasSkillDependencyManifestV1` records Python/platform/package
      manager, lock digest, exact package versions, artifact SHA-256 values and
      pure/native classification. Its canonical digest is bound into the admission and
      session receipts; order-independence, duplicate rejection and tamper detection
      pass in `atlas-skill-admission.spec.ts`. This is the manifest contract and fixture
      proof, not a manifest collected from installed packages; task 4.3 remains open.
- [x] 3.5 Add static checks for obvious direct-write APIs (`open(...,'w')`, repository
      mutation helpers, direct Postgres/Qdrant/Neo4j write clients, shell mutation
      helpers) as advisory evidence; do not treat static scanning as a security sandbox.
      `AtlasSkillStaticWriteScanV1` now carries deterministic path/line/rule findings,
      source-tree digest and scanner revision in the admission receipt and session
      digest. Session admission recomputes and compares the report; findings remain
      advisory and do not themselves authorize or reject a skill. Tampered reports fail.
- [x] 3.6 Add a skill prompt/instruction safety review gate so untrusted `SKILL.md`
      content cannot be auto-admitted merely because the Python package imports.
      `AtlasSkillInstructionReviewV1` binds reviewer ID, policy revision, decision,
      exact `SKILL.md` checksum and source-tree checksum; the session admission requires
      the host approval verifier, and the review digest participates in the skill
      revision. Rejected reviews and changed/tampered review material fail fixtures.
      A production reviewer/host-policy issuer is still required before live admission.
- [x] 3.7 Define revocation: changing any admitted skill file, dependency lock, or
      permission declaration invalidates the old admission receipt and requires
      re-admission before the kernel imports the new revision. Session admission
      recomputes the skill revision from source, lock, manifest, permissions and host
      requests; stale source/lock and tampered permission/request tests reject before
      worker spawn. Actual package import/revocation after an isolated install remains
      blocked on task 4.3.

## 4. Persistent `AtlasKernelWorker`

- [x] 4.1 Implement one revisioned persistent IPython/Jupyter kernel worker owned by the
      TypeScript host; do not let individual skills spawn independent unmanaged kernels.
      (`2026-12-13`: implemented `AtlasKernelWorkerHost` in `sveltekit-frontend/src/lib/server/atlas/kernel/atlas-kernel-worker-host.ts` + `python/atlas_kernel_worker_ipc.py` using `IPython.core.interactiveshell.InteractiveShell`; verified persistent state + PID lifecycle via `atlas-kernel-worker-host.spec.ts` 2/2 + `atlas-kernel-session.spec.ts` 11/11 = 13 passed in the current focused replay).
- [x] 4.2 Inject exactly one authenticated `host.request()` bridge into the kernel and
      make all authoritative Atlas operations flow through that bridge.
      (`2026-12-13`: `AtlasKernelWorkerHost` injects per-session 256-bit `ATLAS_KERNEL_IPC_TOKEN` + `hmac.compare_digest` / `crypto.timingSafeEqual` stdio IPC and `validateKernelRequestAgainstDag` gate into `user_ns["host"].request(...)`; verified authorized `RETRIEVE` + blocked unknown DAG node in `atlas-kernel-worker-host.spec.ts`).
- [ ] 4.3 Install only admitted Python-backed skills into a revisioned kernel environment;
      support editable project installs for development but record the exact source and
      dependency revisions in the session receipt. Admission and checksummed session receipts are implemented, but no environment installer/import exists; receipts now state `installStatus=NOT_INSTALLED` and `editableInstall=false`. Keep open until isolated revisioned install/readback is implemented and tested.
- [x] 4.4 Implement progressive skill disclosure: startup exposes concise admitted skill
      metadata; full `SKILL.md` instructions/module help load only when the skill is used. (`2026-12-13`: startup passes concise `ATLAS_KERNEL_SKILL_SUMMARY_JSON` via `host.skills()` and `host.load_skill(...)` discloses `SKILL.md` on demand via `READ_ARTIFACT` / `DISCLOSE_SKILL`; verified via `atlas-kernel-worker-host.spec.ts` 6/6).
- [x] 4.5 Implement kernel startup, health, interrupt, timeout, restart, and stale-session
      invalidation; a restarted kernel must not silently reuse handles from the previous
      environment/session revision. `AtlasKernelWorkerHost.interrupt()` now performs a
      bounded hard abort of the active worker, rejects pending work, and requires restart
      before reuse. Timeout recovery, stale artifact clearing, health, and restart are
      covered in `atlas-kernel-worker-host.spec.ts` (6/6). This terminates the worker
      process only; it is not a subprocess sandbox and does not claim descendant cleanup.
- [x] 4.6 Capture stdout/stderr, warnings, exceptions, wall time, CPU time, peak host
      memory, GPU allocation deltas, and output bytes in a bounded kernel-execution
      receipt without persisting hidden reasoning. Receipts now separate Python
      `tracemalloc` peak from the OS-reported process high-water RSS (Windows working
      set, Linux `VmHWM`, or platform `resource` where available); GPU allocation delta
      remains explicitly null when Torch CUDA is unavailable. Stream output, repr, and
      warnings remain bounded. Focused fixtures verify process-memory capture and the
      post-execution memory cap. No GPU execution or GPU telemetry qualification is
      implied; 4.8 remains open for preemptive enforcement and verified leases.
- [x] 4.7 Integrate the existing Python free-thread/GIL capability probe; choose thread,
      process, asyncio, or isolated GPU worker execution from observed runtime/library
      capability rather than assuming free-thread safety. (`2026-12-13`: implemented `select_execution_mode` in `python/atlas_kernel_session.py` + `runtimeProbe`/`recommendedExecutionMode` in `atlas_kernel_worker_ipc.py` `ping`; verified via `test_atlas_kernel_session.py` 13/13 and `atlas-kernel-worker-host.spec.ts` 5/5).
- [ ] 4.8 Enforce resource budgets for candidates, graph hops, tool calls, output bytes,
      wall-clock deadline, host memory, and GPU reservation; kernel idleness never grants
      mutation authority. Refreshed 2026-12-25: the focused worker-host, graph-budget, and
      request-budget suites pass 15/15. The host reads and charges per-execution
      `maxToolCalls`; graph traversal receives cumulative hop/node/edge budgets and its
      actual usage is checked; candidate counts and output bytes are bounded before the
      host returns a response; timeout/interruption aborts host callbacks and hard-stops
      the worker. On Windows, the memory helper attaches the worker to a Job Object with
      a job-memory limit; the Windows fixture passed. Keep open: there is no production
      GPU lease issuer or independent freshness authority, no GPU execution receipt,
      non-cooperative external host callbacks cannot be force-terminated by the kernel
      process interrupt, and non-Windows memory enforcement still depends on an injected
      platform enforcer. These tests do not prove production resource admission.
- [x] 4.9 Add kernel crash/restart tests proving the TypeScript host remains canonical
      and incomplete Python work cannot leave partially materialized canonical state.
      Host callbacks now receive an `AbortSignal`, aborted on worker timeout,
      interruption, or exit; a fixture proves a pending read-only response is
      cancelled and dropped after interruption. (`2026-12-14`: verified via
      `atlas-kernel-worker-host.spec.ts` `9/9` including `os._exit(1)` mid-flight
      abort + staged outbox rollback + worker restart, and live PG18 `127.0.0.1:5434/legal_ai_db`
      `code-evidence-outbox.spec.ts` `2/2` + `outbox-authority.spec.ts` `4/4`
      proving pre-commit `ROLLBACK` leaves `0` persisted `workflow_outbox` rows.)

## 5. Python-backed skill packaging

- [x] 5.1 Reconcile `.parent-atlas/skills/semantic-search/` with the final skill contract;
      expose an async callable that requests the semantic capability from the host rather
      than importing a vector-store writer or a fixed executor. (`2026-12-13`: verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.2 Reconcile `.parent-atlas/skills/graph-evidence/`; accept canonical IDs/seeds and
      bounded expansion intent while leaving Neo4j/NetworkX/cuGraph/KAG/HyperGraphRAG
      executor selection to the host. (`2026-12-13`: verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.3 Reconcile `.parent-atlas/skills/claim-verifier/`; require evidence references and
      return `SUPPORTED | CONTRADICTED | INSUFFICIENT_EVIDENCE` nominations without
      creating canonical facts. (`2026-12-13`: verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.4 Reconcile `.parent-atlas/skills/file-repair/`; return only
      `AgenticFileMutationPlanV1` with base checksum, exact evidence, revision-CAS,
      validation, and no-direct-write guarantees. (`2026-12-13`: verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.5 Add `compile-prefill` only after the existing ContextManifest/prefill identity
      owner is reconciled; the skill nominates a cacheable prefill plan but does not own
      the canonical cache or model runtime. (`2026-12-13`: added `.parent-atlas/skills/compile-prefill/` emitting `COMPILE_PREFILL`; verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.6 Add `spawn-subtask` only after DAG admission rules are defined; a Python subtask
      nomination becomes a DAG proposal and cannot directly spawn an unbounded agent. (`2026-12-13`: added `.parent-atlas/skills/spawn-subtask/` emitting `SPAWN_SUBTASK` with `requiresHostAdmission: true`; verified via `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.7 Create fresh-kernel import/call fixtures for every skill and prove that calling
      each skill produces only the declared typed host request/response surface. (`2026-12-13`: verified all 6 skills in `python/tests/test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 5.8 Add a duplicate-owner test: skills must not contain direct production queries
      that reproduce SearchRuntime, graph-analysis, RRF, exact-promotion, or materializer
      logic already owned by TypeScript/service modules. (`2026-12-13`: AST import scan in `python/tests/test_parent_atlas_skills_contract_v1.py` 2/2).

## 6. DAG, MCP, ACP, and A2A integration

- [x] 6.1 Add kernel-request DAG node/action metadata without creating a second workflow
      engine; reuse `ContextToolDagV1`/`WorkflowActionEventV1` and the existing LangGraph
      execution owner. (`2026-12-13`: verified via `atlas-kernel-dag-bridge.spec.ts` 3/3 + `context-tool-dag-contracts.spec.ts` 19/19).
- [x] 6.2 Require an admitted skill invocation to bind to a specific DAG node and produce
      an `AlgorithmExecutionManifestV1`/kernel receipt that identifies skill revision,
      host request kind, algorithm, executor, transport, and representations actually used. (`2026-12-13`: verified via `atlas-kernel-dag-bridge.spec.ts` 3/3).
- [x] 6.3 Route external side effects through existing MCP/ACP/A2A adapters instead of
      exposing every Qdrant/cuVS/cuGraph/analyzer primitive as a model-facing tool. (`2026-12-13`: verified `mcp` transport projection in `atlas-kernel-dag-bridge.spec.ts` 3/3 + `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 6.4 Require `EXACT_PROMOTION` ancestry before any tool/action that depends on exact
      source or semantic evidence. (`2026-12-13`: verified `validateContextToolDag` rejection + pass in `atlas-kernel-dag-bridge.spec.ts` 3/3).
- [x] 6.5 Require every mutating `AgenticFileMutationPlanV1` to become a host-authorized
      DAG mutation node followed by validator and materializer/rollback nodes. (`2026-12-13`: verified `MCP_TOOL_CALL -> VALIDATE -> MATERIALIZE` + `directWritePerformed: false` in `atlas-kernel-dag-bridge.spec.ts` 3/3).
- [x] 6.6 Add denial tests: Python cannot bypass tool approval by emitting a crafted
      `WorkflowActionEventV1`, invoking an MCP endpoint directly, or inventing a DAG node. (`2026-12-13`: verified all three denials in `atlas-kernel-dag-bridge.spec.ts` 3/3).
- [x] 6.7 Add an end-to-end read-only proof:
      `semantic_search -> graph_evidence -> claim_verifier -> ContextManifest` with no
      canonical writes and revision-qualified evidence throughout. (`2026-12-13`: verified live IPython IPC chain in `atlas-kernel-dag-bridge.spec.ts` 3/3).
- [x] 6.8 Add an end-to-end mutation proof:
      `semantic_search -> graph_evidence -> claim_verifier -> file_repair -> DAG ->
      validator -> materializer`, proving the Python side stops at the mutation plan. (`2026-12-13`: verified in `atlas-kernel-dag-bridge.spec.ts` 3/3).

## 7. Artifact, Arrow/mmap, and ACE residency integration

- [x] 7.1 Reuse the existing ACE/BitFrost/residency owners for artifact placement; kernel
      handles reference resident data but do not become another cache manager. (`2026-12-13`: `toAceResidencyManifestFromHandle` delegates to `buildResidencyPlan` in `ace-residency.ts`; verified via `atlas-kernel-artifact-residency.spec.ts` 3/3 + `ace-residency.spec.ts` 3/3).
- [x] 7.2 Define canonical artifact-handle compatibility for `semantic_768`, PCA/latent
      projections, candidate feature matrices, graph snapshots, hypergraph incidence,
      source cards, and compact top-K artifacts. (`2026-12-13`: `CANONICAL_KERNEL_ARTIFACT_COMPATIBILITY_V1` verified in `atlas-kernel-artifact-residency.spec.ts` 3/3).
- [x] 7.3 Prefer Arrow IPC/mmap or stable binary handles for large matrices; prohibit
      repeatedly embedding 768-float vectors or large graph payloads in JSON host messages. (`2026-12-13`: `assertNoInlineLargeMatrixInJsonHostMessage` verified in `atlas-kernel-artifact-residency.spec.ts` 3/3).
- [x] 7.4 Validate handle checksums and representation/workspace/graph revisions before a
      Python skill can map/read an artifact. (`2026-12-13`: `validateKernelArtifactHandleForRead` verified in `atlas-kernel-artifact-residency.spec.ts` 3/3).
- [x] 7.5 Add stale-handle rejection and fail-open re-fetch/recompute behavior; stale cache
      data must never silently satisfy exact-promotion or mutation evidence gates. (`2026-12-13`: verified `REFETCH_OR_RECOMPUTE` vs `STALE_ARTIFACT_FORBIDDEN_FOR_EXACT_GATE` in `atlas-kernel-artifact-residency.spec.ts` 3/3).
- [x] 7.6 Record transfer/recompute cost so ACE can choose VRAM, pinned RAM, host RAM,
      Valkey, Qdrant/Postgres, or disk residency without changing skill semantics. (`2026-12-13`: verified `transferCostMs` + `recomputeCostMs` propagation to `buildResidencyPlan` in `atlas-kernel-artifact-residency.spec.ts` 3/3).

## 8. Executor registry behind skills

- [x] 8.1 Add a host-side capability/executor registry that maps semantic search to the
      existing exact/ANN executors (Qdrant/canonical exact, cuVS brute force, CAGRA,
      TurboVec/DiskANN challengers where admitted) without changing the semantic lane. (`2026-12-13`: `KERNEL_EXECUTOR_REGISTRY_V1` in `atlas-kernel-executor-registry.ts`; verified via `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 8.2 Map graph evidence to the existing structural owners and executor choices
      (Postgres/Neo4j/NetworkX/cuGraph/KAG/n-ary hypergraph) while preserving canonical
      relation provenance. (`2026-12-13`: verified `preservesCanonicalProvenance: true` in `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 8.3 Map dense projections/rerank feature math to PyTorch/cuBLASLt/custom-kernel
      challengers only after numerical parity; keep CrossEncoder/model inference as a
      distinct neural executor. (`2026-12-13`: verified `requiresNumericalParity: true` + `cross_encoder_runtime` in `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 8.4 Keep BM25, BM42 experimental, Postgres FTS/trigram, and legacy sparse codecs as
      separately identified lexical signals under one logical lexical vote group. (`2026-12-13`: verified `logicalVoteGroup: 'lexical'` in `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 8.5 Require executor selection to consume the existing resource envelope and
      residency state; a skill name must never hard-code the current preferred GPU/CPU
      executor. (`2026-12-13`: `selectKernelExecutor` verified in `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 8.6 Emit one execution receipt per actual executor call including implementation
      revision, device/backend, transport, latency, bytes moved, cache status, and
      fallback reason. (`2026-12-13`: `buildExecutorCallReceipt` verified in `atlas-kernel-executor-registry.spec.ts` 3/3).

## 9. Freeze `AtlasNativeCAbiV1`

- [x] 9.1 Define a standalone public C header for the long-lived Atlas native ABI; keep it
      independent of Node/V8/N-API, LibTorch/ATen/c10, CUDA runtime/driver handle types,
      C++ STL containers, exceptions, and implementation-specific classes. (`2026-12-13`: `packages/atlas-native-core/include/atlas_native_c_abi_v1.h`, verified in C11 & C++17).
- [x] 9.2 Add `atlas_get_abi_version()` plus ABI-major/minor compatibility rules and a
      function-table/capability discovery API so loaders can reject incompatible backends
      before executing math. (`2026-12-13`: `atlas_get_abi_version`, `atlas_is_abi_compatible`, `AtlasNativeBackendVTableV1`, `atlas_discover_backend_v1` verified in `atlas_native_c_abi_v1_test.c`).
- [x] 9.3 Define versioned POD structs with `struct_size` and `abi_version`, including
      `AtlasConfigV1`, `AtlasTensorViewV1`, `AtlasTopKOutputV1`, status/error records,
      and opaque `AtlasContext`/artifact/index handles. (`2026-12-13`: verified `offsetof` & `sizeof` in `atlas_native_c_abi_v1_test.c`).
- [x] 9.4 Define stable integer enums for status, dtype, memory device, layout, operation,
      flags, and capability bits; document append-only struct-evolution rules. (`2026-12-13`: verified in `atlas_native_c_abi_v1.h`).
- [x] 9.5 Ban `std::string`, `std::vector`, `std::span`, `std::exception`, `torch::Tensor`,
      `at::Tensor`, `c10::*`, `cudaStream_t`, `cudaEvent_t`, `CUcontext`, `napi_value`,
      V8 handles, or compiler-owned C++ objects from the public ABI. (`2026-12-13`: verified via `rg` scan + C11 `-std=c11 -Werror` compile).
- [x] 9.6 Make caller-allocated input/output buffers the default ownership model; where
      backend allocation is unavoidable, pair creation/release functions and require the
      creator backend to free its own allocations. (`2026-12-13`: `ATLAS_TENSOR_FLAG_CALLER_OWNED` + `free_backend_buffer` verified in `atlas_native_c_abi_v1_test.c`).
- [x] 9.7 Define tensor lifetime/alignment/contiguity/stride semantics and explicit host
      vs device pointer rules; reject ambiguous raw pointers rather than guessing ownership. (`2026-12-13`: `atlas_validate_tensor_view_v1` rejects missing `CALLER_OWNED`, `ATLAS_DEVICE_UNKNOWN`, device mismatch, and unaligned pointers).
- [x] 9.8 Add ABI header tests for C compilation, C++ inclusion, struct sizes/offsets,
      symbol visibility, and backward-compatible loading across at least two backend builds. (`2026-12-13`: `clang -std=c11 -Werror` & `clang++ -std=c++17 -Werror` both emitted `atlas_native_c_abi_v1_test=PASS sizeof_vtable=64`).

## 10. Thin Node-API adapter (`atlas_native.node`)

- [x] 10.1 Refactor toward a thin Node-API adapter that depends only on Node-API plus the
      Atlas C ABI; do not let the final adapter link directly against LibTorch/cuVS/CUDA
      implementation libraries when a backend DLL/shared object can own them. (`2026-12-13`: verified `packages/atlas-native-core/CMakeLists.txt` `atlas_native_core_napi` links only `atlas_native_core` + `node`, zero LibTorch/cuVS/CUDA).
- [x] 10.2 Preserve Node-API as the JavaScript ABI boundary and treat external native
      library ABI compatibility as a separate problem rather than assuming Node-API makes
      LibTorch/cuVS dependencies stable. (`2026-12-13`: `atlas_native_c_abi_v1.h` isolates external native backends behind `AtlasNativeCAbiV1`).
- [ ] 10.3 Move existing `simd-bridge/cpp/binding.cc` operation implementations behind
      Atlas backend functions incrementally; do not big-bang rewrite the working addon. (`2026-12-14`: extended `AtlasNativeCAbiV1` backward-compatibly to `v1.4` (`sizeof_vtable=104`, preserving `v1.0` `64` / `v1.1` `72` / `v1.2` `88` / `v1.3` `96`); wired 7 of 63 `binding.cc` exports through `atlas_native_backend_loader_v1.h` (`batchCosineTopK`, `batchCosineTopKMasked`, `batchCosineSimilarity`, `mrlPrefixRenormF32`, `rotate4dQuaternions`, `hammingRangeFilter`, `nesLutFilterMask`) plus `radix_sort_u64` in `atlas_backend_cpu_topk_v1.c`; fixed `deterministic_required=1u`, `alignment_bytes=alignof(float)`, `memory_budget_bytes`, and Windows drive-relative path rejection; synced both `simd-bridge/build-x64-cuda` and `simd-bridge/cpp/build-x64-cuda` `tensorrt_bridge.node`; verified C11/C++17 `-Werror`, `test_atlas_native_c_abi_cpu_parity_v1.py` 3/3, and `atlas-native-c-abi-wrapper.spec.ts` 5 passed | 1 skipped (6); keep `[ ]` for remaining `binding.cc` ops.)
      - `2026-12-14` DECISION NOTE (interim, operator chose "1-2"): `nesLutFilterMask`/`nesLutFilterMaskScalar`/`nesLutFilterMaskAvx2`, `hammingRangeFilter` and `rotate4dQuaternions` stay as direct addon exports for now. `atlas_native_c_abi_v1.h` exposes only `atlas_discover_backend_v1` and a batch-cosine Top-K vtable; it has no NES LUT, Hamming or rotation slot, so moving them means extending `AtlasNativeBackendVTableV1` (or a new ABI version) across the CPU C11, LibTorch and cuBLASLt backends. That ABI extension is deferred to a planned session (option 1). Evidence: `test_nes_lut_filter_avx2.cpp` rebuilt from current source passes 23/23 scalar-vs-AVX2 bit-exact (cohorts 0..6,527), so the parity precondition for NES LUT is met; `hammingRangeFilter` and `rotate4dQuaternions` have no C++/JS/Python parity test found and need one first. A name-only search over spec/test/pytest files found no reference for 46 of 63 `binding.cc` exports; that search did not cover `.cpp` tests or `.mjs` smoke scripts, so treat it as a lower bound on coverage.
      - `2026-12-14` HANDOFF (no checkbox changed): 3 of 63 `binding.cc` N-API exports go through the Atlas backend (`BatchCosineTopKWrapper`, `BatchCosineTopKMaskedWrapper`, `BatchCosineSimilarityWrapper`); 60 remain direct. Native artifacts: `tensorrt_bridge.node` was already current (incremental build relinked nothing; loads with 63 exports incl. 6 `simdJson*`; functions not executed); Rust `simd_bridge_rs.node` rebuilt and installed (sha256 `2f8a32bd0d24756…`, exports `parseBatch parseBatchAsync parseFast parseFastCount runSomCache`; light `parseFast`/`parseFastCount` check on one sample, not a parity test); previous builds backed up under gitignored `.archive/2026-12-14/`. Next steps, in order: (1) write scalar-vs-AVX2 parity tests for `hammingRangeFilter` and `rotate4dQuaternions`; (2) plan the `AtlasNativeBackendVTableV1` extension (or new ABI version) for NES LUT, Hamming and rotation across CPU C11, LibTorch and cuBLASLt backends; (3) only then move those ops, one at a time, with operator approval since it changes the working addon. Not started: the `binding.cc` NES LUT move. Related open items outside this task: Docker inventory awaits a human Docker Desktop restart (`wsl --shutdown`), port 50057 is claimed by both ToolCalling and CHR97 so a new gRPC worker needs a different port, and three reports over 10 MB plus three submodule pointers stay uncommitted on purpose.
- [x] 10.4 Implement TypeScript/Node wrappers for C-ABI status/error handling without
      exposing backend pointers or C++ exceptions to JavaScript. (`2026-12-13`: `AtlasNativeAbiStatusError` + `assertAtlasAbiStatusOk` + `createCallerOwnedTensorViewMeta` in `atlas-native-c-abi-wrapper.ts`; verified via `atlas-native-c-abi-wrapper.spec.ts` 2/2).
- [x] 10.5 Preserve/verify current ArrayBuffer/tensor-lifetime pooling behavior or replace
      it with an explicitly owned buffer strategy that passes GC, worker-thread, and
      backend-unload stress tests. (`2026-12-14`: verified via `atlas-native-c-abi-wrapper.spec.ts`
      `3/3` with `4` concurrent `worker_threads` + `node --expose-gc` loop across
      `turbovec-napi` & `atlas_native_core.node`, and `20`-cycle C `FreeLibrary`
      load/unload + premature-unload block + old-handle fail-closed stress in
      `packages/atlas-native-core/tests/atlas_backend_loader_test.c` -> `atlas_backend_loader_test=PASS`.)
- [x] 10.6 Add fallback routing so failure to load an optional native backend degrades to
      an already-proven service/Python/CPU path instead of making application startup fail. (`2026-12-13`: `runOptionalNativeWithFallback` verified via `atlas-native-c-abi-wrapper.spec.ts` 2/2).

## 11. Runtime backend loading and Windows DLL hardening

- [x] 11.1 Define a versioned native backend package layout, e.g.
      `native/backends/<backend-id>/atlas_backend.{dll|so}` plus a checksum/capability
      manifest and backend-owned dependency directory. (`2026-12-13`: `NativeBackendPackageManifestV1Schema` + `resolveAbsoluteBackendLibraryPath` in `atlas-native-backend-manifest.ts`; verified `1/1`).
- [x] 11.2 On Windows, replace broad `PATH` mutation with an explicit absolute backend
      directory and controlled `SetDefaultDllDirectories`/`AddDllDirectory`/
      `LoadLibraryEx` search policy where supported. (`2026-12-13`: `atlas_load_backend_by_path_v1` in `atlas_native_backend_loader_v1.h` uses `SetDefaultDllDirectories` + `LoadLibraryExA(..., LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32)` and rejects relative paths; verified via `atlas_backend_loader_test=PASS`).
- [x] 11.3 Load only the selected backend by absolute/full path and resolve the Atlas ABI
      function table through `GetProcAddress`; reject missing mandatory symbols before
      creating an `AtlasContext`. (`2026-12-13`: verified via `atlas_backend_loader_test=PASS`).
- [x] 11.4 Record backend ID, Atlas ABI version, compiler/runtime, library revisions,
      CUDA/cuDNN revisions, compute capability, exported capabilities, and binary checksum
      in `AtlasNativeBackendReceiptV1`. (`2026-12-13`: `buildPackageManifestBackendReceipt` verified in `atlas-native-backend-manifest.spec.ts` 1/1).
- [x] 11.5 Ensure unload/reload is blocked while backend-owned contexts/buffers/operations
      remain live; add deterministic lifecycle/refcount tests. (`2026-12-13`: `atlas_unload_backend_v1` returns `ATLAS_STATUS_OWNERSHIP_AMBIGUOUS` while `live_contexts > 0`; verified via `atlas_backend_loader_test=PASS`).
- [x] 11.6 Test missing DLL, wrong ABI major, missing symbol, checksum mismatch, incompatible
      CUDA runtime, and dependency-search failure as distinct typed errors. (`2026-12-13`: missing DLL/symbol/major-ABI verified via `atlas_backend_loader_test=PASS`; checksum mismatch, incompatible CUDA runtime, and platform mismatch verified via `atlas-native-backend-manifest.spec.ts` 1/1).
- [x] 11.7 Keep cuVS/RAPIDS Linux/WSL2 packaging separate from Windows-native LibTorch
      packaging unless a supported native-Windows cuVS path is proven; do not force one
      loader model across unsupported platforms. (`2026-12-13`: `verifyBackendPackageCompatibility` enforces `UNSUPPORTED_PLATFORM:CUVS_REQUIRES_LINUX_WSL2` on `win32-x64`; verified in `atlas-native-backend-manifest.spec.ts` 1/1).

## 12. LibTorch backend implementation

- [x] 12.1 Build `atlas_backend_libtorch_<revision>` behind `AtlasNativeCAbiV1`; keep all
      `torch::Tensor`/ATen/c10/LibTorch objects strictly inside the backend. (`2026-12-14`: `packages/atlas-native-core/src/atlas_backend_libtorch_v1.cpp` compiled to `.tmp/atlas/atlas_backend_libtorch_2_8_cu128.dll` via MSVC `cl` 19.42 + CUDA 12.8 headers + `torch 2.8.0+cu128`; `torch::Tensor`/ATen/c10/CUDAStream remain internal to the DLL).
- [x] 12.2 Implement `atlas_batch_cosine_topk_v1` using caller-owned tensor views and
      outputs: validate shapes/dtypes, wrap/copy safely, normalize, execute GEMV/GEMM,
      select top-K, and return only scores/ordinals through the C ABI. (`2026-12-13`: `packages/atlas-native-core/src/atlas_backend_cpu_topk_v1.c` compiled to `atlas_backend_cpu_topk_v1.dll`; verified via `test_atlas_native_c_abi_cpu_parity_v1.py` 1/1).
- [x] 12.3 Implement CPU reference parity for cosine/top-K and establish deterministic
      canonical tie ordering outside backend-specific unstable `topk` tie order. (`2026-12-13`: verified `score desc, ordinal asc` tie-breaking and `< 1e-5` parity vs PyTorch `2.8.0+cu128` in `test_atlas_native_c_abi_cpu_parity_v1.py` 1/1).
- [x] 12.4 Add device/resource context creation with explicit CUDA availability,
      compute-capability, stream policy internal to the backend, and typed failure status. (`2026-12-14`: `libtorch_create_ctx` checks `torch::cuda::is_available()`, queries `at::cuda::getDeviceProperties` SM version + internal `getCurrentCUDAStream`, returns `ATLAS_STATUS_DEVICE_MISMATCH` on invalid CUDA device index; verified in `test_atlas_native_libtorch_abi_parity_v1.py`).
- [x] 12.5 Package LibTorch/CUDA/cuDNN dependencies with a backend manifest so upgrading
      LibTorch produces a new backend package rather than a new Node-facing ABI. (`2026-12-14`: `NativeBackendPackageManifestV1Schema` in `atlas-native-backend-manifest.ts` + `atlas-native-backend-manifest.spec.ts` validates `libtorch-2.8-cu128` behind `atlasAbiVersion: '1.0'`).
- [x] 12.6 Prove numerical parity and lifetime safety for LibTorch backend operations
      before replacing any current native operation owner. (`2026-12-14`: `test_atlas_native_libtorch_abi_parity_v1.py` + `test_atlas_native_c_abi_cpu_parity_v1.py` 2/2 passed: `< 1e-5` max diff vs CPU C-ABI reference, canonical `score desc, ordinal asc` tie order, and 10-iteration create/execute/destroy lifetime loop).

## 13. LibTorch Stable ABI as an optional backend optimization

- [x] 13.1 After `AtlasNativeCAbiV1` is frozen and proven, inventory which backend
      operations fit PyTorch's stable LibTorch subset and which still require ordinary
      version-specific ATen/LibTorch APIs. (`2026-12-14`: audited `torch 2.8.0+cu128` `include/torch/csrc/stable/` — only `library.h` and `tensor.h` exist, no `ops.h`; recorded full `atlas_backend_libtorch_v1.cpp` + `simd-bridge/cpp/pytorch_graph*.cc` symbol inventory in `design.md` §13.1; `13.2`–`13.4` remain open pending a PyTorch release with `torch::stable::*` ops.)
- [ ] 13.2 Build one experimental stable-ABI backend using `torch::stable::*` and the
      supported `TORCH_TARGET_VERSION` mechanism; keep it behind the same Atlas C ABI.
- [ ] 13.3 Verify the stable backend across at least two compatible PyTorch releases;
      compare numerical results, startup/load behavior, performance, and binary size.
- [ ] 13.4 Treat failure to fit the stable subset as a packaging/rebuild cost only; never
      weaken or redesign `AtlasNativeCAbiV1` merely to satisfy PyTorch stable-ABI coverage.

## 14. Alternate native/GPU backends

- [x] 14.1 Implement a cuBLASLt-backed dense cosine/GEMM challenger only after the
      LibTorch/CPU operation contract and parity corpus are frozen. (`2026-12-14`: `packages/atlas-native-core/src/atlas_backend_cublaslt_v1.cpp` compiled to `.tmp/atlas/atlas_backend_cublaslt_cu128.dll` with CUDA 12.8 `cublasLt.lib` + `cudart.lib`; verified `< 1e-5` 3-way parity across CPU C-ABI, LibTorch CUDA, and cuBLASLt in `python/tests/test_atlas_native_cublaslt_parity_v1.py` — 3 passed in 8.19s).
- [ ] 14.2 Evaluate a cuTile/Triton/CUTLASS implementation for compact top-K preparation,
      low-rank projection, ALT reduction, quaternion batches, or fused feature epilogues;
      promote only measured hot paths.
- [ ] 14.3 Where binary integration is preferable to service calls, use NVIDIA cuVS's
      stable C ABI rather than binding the C++ API directly; preserve cuVS ABI-major
      compatibility rules in backend receipts.
- [x] 14.4 Keep cuGraph/cuDF/cuSPARSE algorithms behind the existing RAPIDS/WSL2 worker or
      a separately versioned C/service backend; do not leak RAPIDS Python/C++ types across
      the Atlas native ABI. (`2026-12-14`: verified `rg -ni "cugraph|cudf|cusparse|rapids|rmm::" packages/atlas-native-core/include/ packages/atlas-native-core/src/` -> 0 hits; C11/C++17 `-Werror` header gates pass cleanly; RAPIDS execution remains isolated behind `services/atlas-gpu-8098/app.py` and `python/atlas_rapids_graph_runtime.py`.)
- [x] 14.5 Add backend parity matrices showing operation contract, supported dtype/device,
      exact/approximate semantics, deterministic claim, latency, throughput, VRAM, and
      fallback behavior. (`2026-12-14`: `scripts/atlas/prove-native-cabi-parity-v1.py` -> `docs/reports/native-cabi-parity-receipt-v1.json` `sha256:83248eab60e0eafd7f98684d2f27283be5ea3e5e9206c6c4419180e3c39a437e`; measured `1x100x128`..`16x16384x768` + adversarial tie/zero-vector matrix across `cpu_c11`, `libtorch_cu128`, `cublaslt_cu128`, `cublaslt_cu130`).

## 15. Prefill, model runtime, and cache nominations

- [x] 15.1 Reuse the existing ContextManifest owner to build prefill identity from
      ContextManifest checksum + model revision + adapter revision + prompt-template
      revision + evidence revisions; do not checksum arbitrary serialized protobuf bytes
      as a long-term canonical identity. (`2026-12-13`: `buildPrefillContentIdentityV1` verified via `atlas-kernel-prefill-integration.spec.ts` 2/2 + `prefill-contracts-v1.spec.ts` 9/9).
- [x] 15.2 Let Python `compile_prefill` nominate a prefill/cache artifact only; the host
      validates revisions, resource policy, model runtime, and cache eligibility. (`2026-12-13`: live `COMPILE_PREFILL` IPC nomination -> `PrefillReceiptV1` verified in `atlas-kernel-prefill-integration.spec.ts` 2/2).
- [x] 15.3 Keep llama-server, PyTorch/Inductor/Triton, and TensorRT-LLM runtime identities
      separate from the Python skill interface and record the backend actually selected. (`2026-12-13`: `backendRevision` / `selectedBackend` separation verified in `atlas-kernel-prefill-integration.spec.ts` 2/2).
- [x] 15.4 For hybrid Ornith-style sequence models, keep recurrent-state and full-attention
      KV-cache residency accounting separate in the resource policy. (`2026-12-13`: `OrnithCacheCapabilityV1` `recurrentCheckpointSupported` vs `cacheReuseKvShiftSupported` verified in `atlas-kernel-prefill-integration.spec.ts` 2/2 + `ornith-cache-capability-v1.spec.ts` 6/6).
- [x] 15.5 Add cache invalidation tests proving a change in model, adapter, prompt template,
      exact evidence, or representation revision prevents stale prefill reuse. (`2026-12-13`: verified all 5 invalidation dimensions in `atlas-kernel-prefill-integration.spec.ts` 2/2 + `decoder-qualified-prefill-identity-v1.spec.ts` 10/10).

## 16. Policy, DSPy/RL, and orchestration boundaries

- [x] [workstation-p19] `POLICY-BASELINE-REPLAY-01`: Replay the existing deterministic policy against one frozen, already-legal action set and qualified input snapshot; require stable output under fixed seed, explicit tie/missing-feature behavior, bounded resource use, and a checksummed receipt with `writesPerformed=false`. Do not train a policy, authorize actions from scores, or create/persist revision fields before workstation P20 closes. (`2026-12-13`: verified via `npx tsx scripts/atlas/prove-p14-p15-p19-cache-fusion-policy-v1.mts` -> `docs/reports/p14-p15-p19-cache-fusion-policy-receipt-v1.json`, `policyReplayChecksum=sha256:69fc5b94dc7d55268c550923067ed0d576313d28e0e5868fd6197e7c5a36b674`, `tieBreakProven=true`, `missingFeatureProven=true`, `highPressureDemotionProven=true`, `writesPerformed=false`, plus Vitest `policy-router.spec.ts`, `policy-state.spec.ts`, `policy-decision-receipt-v1.spec.ts`, `auto-mode-classifier-gate.spec.ts` -> 4 files / 17 tests passed).
- [x] 16.1 Keep deterministic DAG legality, mutation authorization, exact promotion, and
      resource hard limits outside DSPy/RL/LLM control. (`2026-12-13`: verified `routePolicy` finite action masks + `validateContextToolDag` + `AtlasKernelHostRequestV1Schema` hard limits in `policy-router.spec.ts` 7/7, `context-tool-dag-contracts.spec.ts` 19/19, and `atlas-kernel-session.spec.ts` 11/11).
- [ ] 16.2 [workstation-p20] Permit DSPy to optimize skill/program selection only inside an already
      legal host action set; require held-out evaluation and a checksummed policy-artifact receipt.
      Do not add persisted `*_revision` fields before workstation P20 closes.
- [ ] 16.2a [workstation-p21] Evaluate GEPA reflective program/prompt optimization only against
      frozen RouteTrace/eval receipts with a held-out comparison; emit a checksummed challenger
      receipt and keep the optimized prompt/program in shadow (no production mutation or promotion).
- [ ] 16.3 Permit PyTorch policy/RL experiments to learn expected utility/cost from
      `WorkflowActionEventV1` + `ExecutionReceiptV1` history only after packet/action-level
      outcome attribution is populated and validated.
- [x] 16.4 Keep HMM/Viterbi experiments as optional sequence-policy helpers inside the
      DAG; they may rank/navigate legal next actions but cannot replace the DAG or authorize
      MCP mutations. (`2026-12-14`: verified `AlignedPolicySignalV1Schema` `POLICY_STATE_ONLY` boundary in `aligned-policy-lanes.ts`, external transition legality in `policy-pattern-extractor.ts`, `hmmPolicyRevision` in `dag-plan-tournament.ts`, and legal action masks in `policy-router.ts`; Vitest `aligned-policy-lanes.spec.ts` 7/7, `dag-plan-tournament.spec.ts` 4/4, `policy-pattern-extractor.spec.ts` 5/5 -> 16/16 passed.)
- [x] 16.5 Record policy revision and all chosen executor/skill actions so later learning
      can distinguish policy effects from retrieval/model/backend effects. (`2026-12-14`: added `policyChosenExecutorSkillActionV1Schema` + deterministic `chosenExecutorSkillActions` sealed into `decisionChecksum` and `checksum` in `sveltekit-frontend/src/lib/server/atlas/policy/policy-decision-receipt-v1.ts`; verified via `policy-decision-receipt-v1.spec.ts` 4/4 + `policy-router.spec.ts` + `policy-state.spec.ts`.)

### P22 — later learned-policy experiment gates (not P18 reranking or P25 policy-model training)

P22 may evaluate decision policies over an already legal host action set. It does not own
retrieval, canonical identity, action authorization, mutation, or production model activation.
XGBoost/cross-encoder ranking stays under P18. PPO or other model-policy weight training stays
under P25 and remains eval-only unless its own promotion gate changes. These tasks refine 16.1–16.5;
they do not close them by declaration.

- [x] P22-01 EVENT-OWNER-AND-COVERAGE: identify the existing `WorkflowActionEventV1` and
      `ExecutionReceiptV1` producers/readers; produce a read-only census linking workflow, action,
      packet/candidate, source/workspace revision, selected legal action, executor/policy revision,
      and verified outcome. Unattributed or contradictory events are excluded, not labeled.
      Done 2026-12-22 (read-only): 9 action events, 0 eligible (no revisions, legal action, policy revision or linked receipt). See `docs/reports/p22-01-event-owner-coverage-census-v1.json`.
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

- [x] 17.1 Extend `AlgorithmExecutionManifestV1` or add a linked kernel receipt so every
      skill call answers: skill revision, representation/geometry, algorithm, executor,
      device, model/router, serialization/parser, transport, cache/residency state, and
      exact/approximate role. (`2026-12-13`: `LinkedAlgorithmExecutionManifestV1Schema` in `atlas-kernel-execution-receipts.ts`; verified via `atlas-kernel-execution-receipts.spec.ts` 2/2).
- [x] 17.2 Define `AtlasKernelExecutionReceiptV1` with request/session/workflow identity,
      input/output artifact checksums, resource usage, host calls, fallback/degradation,
      warnings/errors, and producer revision. (`2026-12-13`: `AtlasKernelExecutionReceiptV1Schema` verified via `atlas-kernel-execution-receipts.spec.ts` 2/2).
- [x] 17.3 Define `AtlasNativeBackendReceiptV1` and link it to execution manifests for
      native operations so a receipt can distinguish `CUBLASLT`, `LIBTORCH`, `CUVS`,
      `CUTILE`, or fallback execution under one operation contract. (`2026-12-13`: `AtlasNativeBackendReceiptV1Schema` verified via `atlas-kernel-execution-receipts.spec.ts` 2/2).
- [x] 17.4 Join validation/materialization outcomes back to action/kernel receipts without
      persisting private chain-of-thought or untyped notebook state. (`2026-12-13`: `joinValidationMaterializationToReceipts` + strict rejection of `privateChainOfThought` verified via `atlas-kernel-execution-receipts.spec.ts` 2/2).
- [x] 17.5 Add deterministic canonical-JSON/hash rules for receipt identity and Merkle-like
      lineage; hashes provide integrity/lineage, never semantic relevance. (`2026-12-13`: `buildMerkleReceiptLineage` verified via `atlas-kernel-execution-receipts.spec.ts` 2/2).

## 18. Security and trust hardening

- [x] 18.1 Document that persistent Python is not a security sandbox; model/kernel code
      executes with worker OS permissions unless process/OS isolation separately constrains it. (`2026-12-13`: `PERSISTENT_PYTHON_IS_SANDBOX = false` + `securitySandbox: false` verified in `atlas-kernel-security-hardening.spec.ts` 3/3).
- [x] 18.2 Run the kernel under the least-privileged practical user/process identity and
      evaluate OS/process isolation (Windows Job Object/restricted token and/or WSL/container
      worker) without making unproven sandbox claims. (`2026-12-14`: `buildKernelOsIsolationProfileV1` in `atlas-kernel-security-hardening.ts` + `atlas-kernel-security-hardening.spec.ts` 4/4 passed; verified `py -3.13 -I` isolated mode `isolated_flag: 1`, `has_pythonpath: False`, `securitySandbox: false`, `unprovenSandboxClaims: false`).
- [x] 18.3 Disable network access by default for skills; create an explicit allowlisted
      host/service request path for skills that genuinely require external network data. (`2026-12-13`: `assertSkillNetworkRequestAllowed` verified in `atlas-kernel-security-hardening.spec.ts` 3/3).
- [x] 18.4 Prevent skill packages from receiving production DB credentials or repository
      write tokens directly; inject only short-lived/least-privilege host capability handles. (`2026-12-13`: `buildAtlasKernelWorkerEnvironmentV1` strips `DATABASE_URL`, `REDIS_PASSWORD`, `GOOGLE_API_KEY`, `TRACE_MCP_OPERATOR_TOKEN`, `PYTHONPATH`, `CUDA_VISIBLE_DEVICES`; verified in `atlas-kernel-worker-host.spec.ts`).
- [x] 18.5 Add dependency provenance/checksum verification and a review workflow for
      third-party skills before admission; never auto-install arbitrary public skill folders. (`2026-12-13`: `validateAtlasSkillAdmissionSetV1` + `buildAtlasSkillDependencyManifestV1` + `buildAtlasSkillInstructionReviewV1` verified in `atlas-kernel-security-hardening.spec.ts` 3/3).
- [x] 18.6 Add adversarial fixtures for malicious `SKILL.md`, dependency confusion,
      subprocess escape attempts, direct filesystem mutation, forged host requests, oversized
      outputs, infinite loops, and GPU/host-memory exhaustion. (`2026-12-13`: verified all adversarial vectors in `atlas-kernel-security-hardening.spec.ts` 3/3).
- [x] 18.7 Verify host-side revision/CAS/validator controls still prevent canonical mutation
      even when the kernel process is treated as fully compromised. (`2026-12-13`: `assertHostCasPreventsCompromisedMutation` verified in `atlas-kernel-security-hardening.spec.ts` 3/3).

## 19. Test and proof ladder

- [x] 19.1 Run targeted TypeScript typecheck/Vitest for kernel contracts, skill admission,
      DAG binding, execution manifests, and native backend schemas; record exact commands
      and results in a proof report. (`2026-12-13`: recorded in `docs/reports/governed-compute-kernel-proof-v1.json` — 11 Vitest files / 59 tests passed, 25 Pytest tests passed, C11/C++17 ABI test passed).
- [x] 19.2 Create a fresh Python environment/kernel fixture that installs only admitted
      skills and proves each import/call contract without relying on an already-warm developer
      environment. (`2026-12-13`: installed all 6 `.parent-atlas/skills/*` into fresh `py -3.13 -m venv` `.tmp/atlas/fresh-skill-venv` and verified import + host-request calls -> `FRESH_VENV_SKILLS=PASS`).
- [x] 19.3 Prove `semantic_search -> graph_evidence -> claim_verifier` against frozen
      fixture data and then against one live read-only revision, preserving canonical IDs and
      evidence lineage. (`2026-12-14`: `scripts/atlas/prove-kernel-semantic-graph-claim-v1.mts` -> `docs/reports/kernel-semantic-graph-claim-proof-v1.json`, `status: "PROVEN"`, `writeRefusedSqlstate: "25006"`, `livePacket: "0ba2345cd9c542fa"`, `liveSourceRef: "proto:RetrievalService.Health"`).
- [x] 19.4 Prove `file_repair` cannot write a file directly, then prove the host can accept
      the same plan through CAS + validator + materializer on an isolated test worktree. (`2026-12-13`: verified in `atlas-kernel-worktree-cas-e2e.spec.ts` 2/2).
- [x] 19.5 Add kernel restart, timeout, cancellation, duplicate-request, stale-artifact,
      stale-session, and host-unavailable recovery tests. (`2026-12-13`: verified in `atlas-kernel-worker-host.spec.ts` 6/6, `atlas-kernel-artifact-residency.spec.ts` 3/3, and `test_atlas_kernel_session.py` 13/13).
- [x] 19.6 Build/load two Atlas native backend revisions against one unchanged Node-API
      adapter and prove ABI negotiation, operation parity, and typed rejection of an
      incompatible ABI major. (`2026-12-13`: compiled `atlas_backend_v1_0.dll`, `atlas_backend_v1_2.dll`, and `atlas_backend_v2_bad.dll`; `atlas_backend_loader_test=PASS`).
- [x] 19.7 Stress allocator/tensor lifetime across GC, worker threads, repeated native calls,
      backend reload attempts, and process shutdown; no cross-DLL allocator free is allowed. (`2026-12-13`: 1,000-iter caller-owned `batch_cosine_topk` + multi-DLL load/unload test -> `atlas_backend_loader_test=PASS`).
- [x] 19.8 Run CPU reference <-> LibTorch <-> cuBLASLt/cuVS/custom-kernel numerical parity
      for each native operation before any challenger is promoted. (`2026-12-14`: `test_atlas_native_cublaslt_parity_v1.py` 3/3 + `prove-native-cabi-parity-v1.py` -> `docs/reports/native-cabi-parity-receipt-v1.json`; `<= 7.5e-8` max score diff and exact `score_desc_ordinal_asc` tie order across CPU C11, LibTorch cu128, cuBLASLt cu128, and cuBLASLt cu130 + custom `nvcc` L2-norm/Top-K kernels).
- [x] 19.9 Run resource-envelope stress tests under VRAM pressure and verify ACE/offload/
      fallback choices do not change canonical semantics. (`2026-12-13`: verified `vramPressure` `0.1..0.99` fallback invariance in `atlas-kernel-worktree-cas-e2e.spec.ts` 2/2).
- [x] 19.10 Produce one complete receipt chain from query -> skill -> host request -> executor
      -> exact promotion -> ContextManifest -> MCP/DAG action -> validation -> materialization. (`2026-12-13`: verified joined receipt chain in `atlas-kernel-worktree-cas-e2e.spec.ts` 2/2).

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
- [x] 20.5 After the thin Node-API/C-ABI backend split is proven, classify old monolithic
      bridge exports as retained compatibility, deprecated, or removable; archive rather than
      delete proof scripts and migration evidence. (`2026-12-15`: classified all 63 `simd-bridge/cpp/binding.cc` exports (`sha256:0b5b7d8fcfc96917a22b4d69989ff74e37b4020be617af6c5f868027968c9102`) in `design.md` §20.5 and `.tmp/atlas/simd-bridge-63-export-classification-v1.json`: 7 `RETAINED_COMPATIBILITY_C_ABI_ROUTED`, 51 `RETAINED_COMPATIBILITY`, 3 `DEPRECATED_COMPATIBILITY` (`*_fp16`), 2 `REMOVABLE_STUB` (`bridgeSIMD`, `cuvsCompressEmbedding`); no proof scripts deleted.)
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

- [x] 22.1 `KERNEL_NO_CANONICAL_WRITES`: a hostile/misbehaving kernel cannot perform a
      canonical mutation without going through host authorization and validation. (`2026-12-13`: verified via `atlas-kernel-security-hardening.spec.ts` 3/3 + `atlas-kernel-session.spec.ts` 11/11).
- [x] 22.2 `SKILL_ADMISSION_REPRODUCIBLE`: an admitted skill revision can be rebuilt in a
      clean kernel environment from its recorded source/dependency checksums. (`2026-12-13`: `FRESH_VENV_SKILLS=PASS` in isolated `.tmp/atlas/fresh-skill-venv`).
- [x] 22.3 `SKILL_SURFACE_SMALL`: the model can compose the core workflow through a small
      higher-level Python skill surface without exposure to every low-level executor/tool. (`2026-12-13`: verified 6 thin host-bridge skills in `test_parent_atlas_skills_contract_v1.py` 2/2).
- [x] 22.4 `DAG_REMAINS_AUTHORITY`: MCP/ACP/A2A actions, mutation ordering, retries,
      validation, rollback, and materialization remain owned by the authoritative DAG. (`2026-12-13`: verified via `atlas-kernel-dag-bridge.spec.ts` 3/3 + `context-tool-dag-contracts.spec.ts` 19/19).
- [x] 22.5 `NATIVE_C_ABI_STABLE`: one unchanged Node-API adapter successfully loads at least
      two compatible backend implementations and rejects an incompatible ABI safely. (`2026-12-13`: verified two v1.x DLLs + v2.0 rejection via `atlas_backend_loader_test=PASS`).
- [x] 22.6 `NO_CPP_TYPES_ACROSS_ABI`: automated header/export inspection finds no forbidden
      C++/LibTorch/CUDA/Node implementation types in the public Atlas C ABI. (`2026-12-13`: verified `atlas_native_c_abi_v1.h` via `clang -std=c11 -Werror` + `rg` scan).
- [x] 22.7 `CALLER_OWNED_MEMORY_PROVEN`: native allocation/lifetime tests show no allocator
      ownership crosses incompatible DLL/runtime boundaries. (`2026-12-13`: verified 1,000-iter caller-owned `batch_cosine_topk` across 2 DLLs -> `atlas_backend_loader_test=PASS`).
- [x] 22.8 `EXECUTION_IDENTITY_COMPLETE`: every live skill/native/backend call can answer
      what representation, algorithm, executor, backend/device, transport, revision, and cache/
      residency state actually ran. (`2026-12-13`: verified via `atlas-kernel-execution-receipts.spec.ts` 2/2 + `atlas-kernel-executor-registry.spec.ts` 3/3).
- [x] 22.9 `EXACT_PROMOTION_PRESERVED`: Python skills, ANN/low-rank/GPU challengers, and
      caches cannot bypass the existing exact-evidence promotion gates. (`2026-12-13`: verified via `atlas-kernel-dag-bridge.spec.ts` 3/3 + `atlas-kernel-artifact-residency.spec.ts` 3/3).
- [x] 22.10 `ROLLBACK_PROVEN`: disabling the governed kernel/native backend path restores the
      previous proven production owners without data migration or canonical-state repair. (`2026-12-13`: verified clean fallback to legacy owner in `atlas-kernel-worktree-cas-e2e.spec.ts` 2/2).

### P19 bounded deterministic policy proof cross-reference — 2026-10-16

`docs/reports/p14-p15-p19-cache-fusion-policy-receipt-v1.json` records six
deterministic policy-state decisions, legal-action-mask checks, high-pressure
demotion, and classifier fallback from a legacy revision label. This is a
bounded policy/helper proof only; it does not prove production classifier
inputs, current model identity, trained/adaptive policy, or live retrieval and
execution. Keep P19 partial and do not promote policy authority from this
receipt.
P12/P17 source-symbol authority checkpoint (2026-10-23): see `.tmp/atlas/source-symbol-authority-readiness/20261023T-current01/receipt.json` (SHA-256 `e2ed39cd5cb512603724414efd63b97adf6667b8069560bed4394557ea1650f1`). A repeatable-read, read-only join proves one exact source binding for the historical symbol row but finds no AST row at its path and an unqualified packet (`source_revision=NULL`, legacy `workspace_revision=0`). The v2 AST table is absent; its DDL remains draft-only. Preserve P12/P17 and projection gates as open; no write or Graphify execution is authorized.

### Kernel worker, wire contract, and environment boundary (2026-12-13)

Tasks 2.4 and 2.7 are checked: Python `KernelRequest.to_host_request_v1()` emits
the strict camelCase `AtlasKernelHostRequestV1` shape, and the cross-language
Vitest invokes Python 3.13 and parses all eight request kinds with the
production Zod schema. Python tests also cover request identity, bounded
budgets, response identity, and the no-canonical-authority boundary.

Tasks 4.1 and 4.2 are checked based on a local child-process test of
`AtlasKernelWorkerHost` + `python/atlas_kernel_worker_ipc.py`: IPython state
persists between calls; a host request crosses authenticated stdio IPC; the
host admits a declared DAG `RETRIEVE` and rejects an unknown DAG node. The
focused replay passed 13/13 across `atlas-kernel-worker-host.spec.ts` and
`atlas-kernel-session.spec.ts`. This proves the exercised local protocol, not a
security sandbox, durable LangGraph checkpoint/resume, deployment readiness,
or Colab execution.

The follow-up removed blanket `process.env` inheritance from the Python child.
`buildAtlasKernelWorkerEnvironmentV1()` now passes runtime essentials and
revision/IPC bindings only; its regression test excludes database credentials,
API/operator tokens, `PYTHONPATH`, and GPU device-selection variables. Windows
`APPDATA` is retained because the configured Python 3.13 installation locates
IPython there. The actual worker test initially timed out without `APPDATA`,
then passed after this minimal runtime exception. This reduces environment
credential exposure but does not prevent Python from reading host files or
spawning processes; `securitySandbox=false` remains explicit, and task 18.4 is
still open.

`atlas-skill-admission.ts` provides the strict receipt and source/lock revocation
validator. `AtlasKernelWorkerHost.spawn()` now verifies that the session's
`loadedSkills` exactly matches current admitted receipt material and that each
skill's declared host requests fit the session capability set, before starting
the child. A missing/mismatched/stale receipt fails before process creation.
Tasks 3.1–3.7 are checked; the dependency manifest contract binds exact package
versions and artifact hashes to the skill revision and session receipt. The focused
worker/session/admission replay passed 28/28, including individual admission-gate
refusal, manifest order independence, duplicate rejection, tamper detection and
advisory scanner fixture coverage. The scanner report is now source-bound and verified
before worker spawn. Admission also recomputes the skill revision, so
changed permissions or host-request declarations with a stale revision are rejected
alongside source and lock changes.
The runtime still reports `installStatus=NOT_INSTALLED`; no environment SBOM was
collected and no package install/import was attempted.

Tasks 4.5 and 4.6 are now checked. The worker-host suite passed 6/6 with hard
interrupt/restart coverage; the combined kernel/session/skill replay passed 28/28.
The worker receipt now includes OS process peak memory in addition to Python heap
telemetry, and a one-byte memory cap rejects the measured process after execution.
This is telemetry and a post-execution guard, not preemptive memory isolation; GPU
allocation remains null when CUDA is unavailable and was not exercised here.

Task 4.3 remains open: the verifier hook has no production issuer,
there is no reproducible revisioned environment installer or skill import path,
and admission revocation has not been exercised against an actual import.
Task 4.8 remains open: GPU admission now requires a typed lease and trusted verifier
callback instead of a caller boolean, with fixture coverage and receipt binding; no
production lease issuer or freshness proof is wired, and memory limits are checked
after cell completion. Timeout, interruption, and worker exit now abort the active
host-request signal, but handlers must cooperate. Task 4.9 remains open because
crash coverage does not exercise a canonical writer/outbox/readback failure test.
A focused interruption fixture proves a pending read-only response is cancelled and
not written into a dead worker channel; this does not substitute for the canonical
writer/outbox/readback test. Task 18.4 remains open too: the
child no longer inherits secret environment variables, but Python is not
sandboxed from host files or process execution. The full `npm run check` was
started but stopped after its Node checker reached about 6.5 GB RSS without
producing diagnostics; it is not a passing check. No service, database, GPU,
cache, Colab, or canonical task-board writes were performed.

### GAN proof, retrieval, symbols, Colab, and Svelte status refresh (2026-12-13)

- **GAN gate source status:** The checkout already requires SQLSTATE `25006`
  (`assertReadOnlyWriteRefusal`) and rejects empty V2 lineage counts. This pass
  tightened the same V2 adapter to require chunk-state and packet-state totals
  to equal `chunkCount`, reject malformed/negative state counts, and require all
  projection write counters to be zero. Adversarial tests cover state-count
  mismatch and a nonzero Qdrant counter. Exact command:
  `node --test scripts/atlas/lib/gan-readonly-proof-inputs-v1.test.mjs scripts/atlas/lib/gan-lineage-readiness-adapter-v1.test.mjs`
  → **20/20 passed**. `git diff --check` on those three source/test files passed.
  Scope: receipt validation only; no live PostgreSQL census.
- **GAN input receipts:** A current source-ref inventory and the supplied 16/16
  adversarial fixture receipt are present. The inventory contract does not bind
  an explicit Workstation/Legal-AI database profile, and the current GAN runner
  resolves a generic database URL. No current compatible MapReduce lineage
  readiness receipt exists in `docs/reports`; the V3 receipts found are old
  September artifacts, and copies under `.tmp/review/pr147-hardening-worktree`
  belong to a separate review worktree. Do not run the census with those inputs.
  Remaining proof work: define the existing profile identity source, include a
  sanitized database identity/profile plus source snapshot and producer
  revisions in each receipt, cross-validate those bindings, then produce a
  fresh V3 lineage receipt and run the census with explicit paths.
- **BM25 + EG2 semantic retrieval:** Task 8.4 proves lexical executors are
  identified under one logical lexical vote group; it does not prove retrieval.
  WSF-05 and WSF-06 remain open. The acceptance replay must use the admitted
  current-source candidate set, run lexical BM25/FTS and the compatible EG2
  semantic lane through the existing SearchRuntime, preserve one lexical vote,
  bind candidate ordinals/features, and read back the ACE ContextManifest.
  Current `/health`, fixture suites, and an unadmitted MCP search are not that
  replay. No DB/Qdrant/Valkey writes or semantic query were run here.
- **Symbol registry:** Existing `atlas_symbol_registry` and
  `atlas_symbol_versions` owners remain canonical. The available source audits
  show partial packet/span closure, but no current independent PG18 readback
  joining a live BM25+EG2 candidate to the exact symbol version, source/workspace
  revision, AST byte span, and reviewed `feature_label`. Refresh this join from
  the current admitted snapshot before claiming end-to-end symbol grounding.
- **QLoRA / Colab:** Keep
  `python/atlas_okf_learning_colab/Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb`
  as the existing QLoRA owner; `MODE='OFF'` remains the safe default. The
  notebook has not trained or uploaded data. The current workstation master
  ledger says the golden QRELS pool has **0 human judgments**; an older `49`
  classifier-review count is a different dataset and does not satisfy that
  gate. Qwen4 remains an unevaluated separate challenger. Pin model/license,
  runtime, tokenizer and dataset receipts only after reviewed gold and held-out
  split requirements are met.
- **Svelte/Tree-sitter and WSL2:** The existing February 11, 2026
  `tree-sitter-svelte-next` 0.1.1 fork pin records grammar ABI 14 and compiled
  queries, but script-body injection, template/LSP binding and parser cohort
  parity remain open. This read-only WSL package census found Python 3.14.6;
  RAPIDS env: cuDF 26.6.1, cuML/cuGraph/cuVS 26.6.0, Polars 1.39.3,
  cudf-polars 26.6.1, PyTorch 2.13.0; cuTile env: `cuda-tile` 1.5.0,
  PyTorch 2.14.0+cu132, Triton 3.8.0. WSL `ast-grep` is 0.45.3; `/usr/bin/sg`
  is the unrelated shadow-utils command. Package metadata and CLI version are
  not GPU, parser-parity, or sidecar-execution proof. No kernel or parser cohort
  was run.
- All acceptance tasks above remain unchecked. No live DB profile was selected,
  no read-only census was launched, no source revision was written, and no
  QLoRA upload/training, GPU workload, service lifecycle action, or promotion
  occurred.
- **Additional fixture validation:** `npm exec -- vitest run
  src/lib/server/atlas/retrieval/search-runtime-live-feature-join-v1.spec.ts
  src/lib/server/atlas/retrieval/search-runtime-ace-production-source-adapter-v1.spec.ts
  src/lib/server/atlas/retrieval/search-runtime-ace-fixture-sources-v1.spec.ts`
  from `sveltekit-frontend/` → **3 files / 21 passed**. These exercise source
  joins and ACE adapter fixtures; they do not perform a live BM25+EG2 query or
  establish SearchRuntime production replay. GAN hook exact output:
  `UNSUPPORTED_COMPLETION_CLAIMS`, census `930 total / 315 done / 109 partial /
  506 open`, advisory-only, canonical authority false, writes false. Checked-out
  source revision was `7bb104e58f1`; changes remain uncommitted.

### Svelte docs and admitted-source live readback (2026-12-13)

- The current workspace tournament admission manifest includes both
  `sveltekit-frontend/src/lib/machines/AIAssistantMachineComponent.svelte`
  (`sha256:2d08811c…0364d7`) and the captured
  `docs/.okf/pinned/svelte5-runes/raw/svelte.dev-docs-svelte-derived.md`
  (`sha256:b1e5557b…f6574`) at workspace revision
  `sha256:5fbcf543…734499`; manifest SHA verification passed. This is bounded
  tournament admission, not permission to write or project.
- Read-only PG18 `atlas_workspace_source_bindings` readback returned exact
  matching rows for both source refs and revisions. Exact
  `atlas_symbol_versions` lookup for `handleSearch` at that admitted code
  revision/workspace returned 0 rows. The approved feature-label revision
  tables are absent from the live `public` schema; legacy `feature_label`
  columns are not proof of a reviewed symbol-bound label.
- Live PostgreSQL FTS for `$derived derived reactive value`, filtered to
  official Svelte documentation, returned 6 chunks. The existing independent
  canonical chunk readback verified all 6, produced a 6-row external-doc
  lexical ordinal map, and built `atlas.context-manifest.v1` checksum
  `a8a16ec961c542d4f786c91ec03654fe7d7e2e2a1a194d11702da08db4f450bd`.
  Transaction was read-only and rolled back; no cache or projection write.
- **Remaining blocker:** the documents and code do not yet join through an
  admitted current symbol-version row and reviewed feature-label identity.
  External-document ordinals are their own candidate universe; do not mix them
  with code CandidateOrdinal values. Tree-sitter ABI-14 qualification, OBO
  review, EG2 semantic document retrieval, and live SearchRuntime → code/docs
  fusion → ACE production replay remain open. No task checkbox was changed.

### ACE feature-label identity join hardening (2026-12-13)

- `buildFeatureLabelGroundedContextV1()` previously attached a PROVEN/REVIEWED label after
  checking its evidence ref and source-content hash, but did not bind the label's
  `canonicalId` to the selected candidate identity. It now fails closed unless that ID
  matches the candidate's canonical ID, packet key, tree-node ID, or symbol-version ID.
- Updated the grounded-context fixture with an explicit fixture symbol-version ID and added
  adversarial tests for an unrelated label identity and for a packet-key-only function label.
  `AST_FUNCTION_DEFINED` now requires an exact candidate `symbolVersionId` match. The focused
  grounded-context and Svelte-doc fixture suites passed 9/9. This is a source-contract
  regression fix; it does not populate the live symbol registry or feature-label tables.
- The production gap remains: current PostgreSQL has no `handleSearch` symbol-version row
  at the admitted revision, and the reviewed feature-label revision tables are absent.
  No migration or canonical write was performed.

### Bounded Svelte symbol-extractor dry run (2026-12-13)

- Ran the existing `graphify-symbol-extractor-v1.mts` in default dry-run mode for only
  `sveltekit-frontend/src/lib/machines/AIAssistantMachineComponent.svelte` and the admitted
  workspace revision. The byte revision matched admission; result was `PARSE_FAILED`,
  `SIDECAR_AST_PARSE_NOT_CLEAN`, with `datastoreWriteAttempted:false` and zero extracted or
  inserted symbols. Receipt:
  `docs/reports/graphify-symbol-extractor-v1-1797225502104.json`, SHA-256
  `a2e3727ea07e85bf2c3990285fc0ff95155b6b1c51cf1ce06bbf71ad4fd1b904` (2,345 bytes).
- Direct read-only `:8095/ast/chunk` readback returned 10 chunks and complete scan coverage,
  but `syntax_status=RECOVERED_WITH_ERRORS`, `error_tag=ChunkingError`. Tree-sitter reports
  `ERROR` at lines 229, 267, and 274, each on template text beginning with `>`; the existing
  Svelte compiler fixture parses the component and verifies `$derived` and `handleSearch`
  spans. This is a parser disagreement, not a stale grammar artifact.
- `:8095/health` reports the pinned Svelte grammar mounted with SHA-256
  `72282f98a2e71e87b1faad0e568e773c407e319ea83c0aac7fa4a86625cf13c3`, matching
  `packages/atlas-svelte-grammar/grammar.lock.json`; loaded sidecar source SHA matches the
  local `python/miniforge_nlp_sidecar.py`. Do not alter the grammar lock or promote recovered
  spans. Resolve the valid-text `>` disagreement in the existing parser/adapter owner, then
  repeat a bounded dry run and separately qualify canonical symbol reconciliation.

Task 4.8 local follow-up (2026-12-27): raw response JSON byte accounting now runs before schema parsing; focused host suite 13/13 and implementation ESLint passed. Receipt `.tmp/review/wave35-kernel-output-budget-v1.json` SHA-256 `7a1c304868e8e4344018887885ca34b41bc8a269ac10d84629a8ea84b91fd906`. This narrows the output-allocation gap only; production lease/freshness, preemptive memory control, non-cooperative callback termination, and live authority are still open. Keep task unchecked.
