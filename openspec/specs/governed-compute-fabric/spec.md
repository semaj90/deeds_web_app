# governed-compute-fabric Specification

## Purpose
TBD - synced from change parent-atlas-governed-compute-fabric. Keeps kernel, backend and native compute work subordinate to Atlas identity, ownership and mutation authority.

## Requirements

### Requirement: Kernel and orchestration backends preserve Atlas authority

AtlasKernelWorker MUST be a budgeted computation/evaluation worker using admitted
skills and the authenticated host bridge, not an agent-memory or canonical mutation owner.
Orchestration/checkpoint backends MUST use existing workflow coordinates and action identity.

#### Scenario: A backend stores a checkpoint
- **WHEN** a Mastra or LangGraph backend suspends execution
- **THEN** its checkpoint is backend state referenced through Atlas contracts, not new run identity

#### Scenario: A kernel skill requests durable mutation
- **WHEN** a computation proposes an action affecting canonical stores
- **THEN** the host's existing schema, lineage and authorization gates apply

#### Scenario: Legacy nested tests are considered
- **WHEN** a historical E2E task proposes direct writes or independent score fusion
- **THEN** root mutation/fusion owners govern adaptation and the nested task grants no authority


### Requirement: Governed Compute Fabric stays evidence-bound and non-destructive
The system MUST keep governed compute fabric actions identity-qualified, non-destructive, and traceable to real evidence rather than assumed or fabricated state.

#### Scenario: An action under this proposal is planned or executed
- **WHEN** a component covered by this proposal runs
- **THEN** it records real evidence (source, revision, or receipt) for what it did, and never silently promotes unproven state to canonical/production status.

#### Scenario: Evidence is missing or unproven
- **WHEN** the required upstream evidence, gate, or dependency is absent or not yet proven
- **THEN** the component fails closed (skips, blocks, or flags) rather than fabricating a result.

### Requirement: Execution identities, native backends, and logical lanes remain strictly separated
The fabric MUST enforce `Python skills = internal composition API`, `MCP/ACP/A2A = governed external/action transports`, `ContextToolDagV1/AceSynthesisGraphV1 = authority, ordering, mutation, and validation boundary`, `skill != logical lane != algorithm != executor != transport != representation` in `AlgorithmExecutionManifestV1`, `operation contract != native implementation` behind `AtlasNativeCAbiV1`, and `LANE != EXECUTOR` across all retrieval and graph skills.

#### Scenario: Multiple native backends implement one Atlas operation
- **WHEN** `batch_cosine_topk` is dispatched to CPU C11, LibTorch, cuBLASLt, cuVS, or another admitted backend
- **THEN** the host contract (`AtlasNativeCAbiV1`) remains unchanged and `AlgorithmExecutionManifestV1` records skill, logical lane, algorithm, executor, transport, and representation independently.

#### Scenario: Multiple semantic or graph executors execute in one request
- **WHEN** more than one semantic executor or graph algorithm produces scores or candidate nominations
- **THEN** semantic executors share at most one logical semantic RRF vote and graph algorithms attach as advisory features/evidence rather than independent retrieval votes.

### Requirement: Kernel nominations, canonical mutations, and derived representations stay fail-closed
Python kernel code MUST only nominate candidates, claims, prefill plans, subtasks, and file-mutation plans and MUST NEVER write canonical DB, graph, repository, or artifact state directly. Canonical mutation MUST require exact source evidence, revision CAS, host policy authorization, mutation lease/worktree isolation where applicable, validator success, and a materialization/rollback receipt. Low-rank, Hilbert, quaternion, spectral, learned, SOM/KMeans, and ANN outputs MUST remain derived/routing/rerank/cache hints unless explicitly promoted by an exact/proven owner.

#### Scenario: A Python kernel skill proposes a canonical update
- **WHEN** kernel execution finishes with a proposed mutation plan
- **THEN** the host validates source evidence, revision CAS, policy grant, lease/worktree isolation, and validators before emitting a materialization/rollback receipt.

#### Scenario: Derived coordinates or cluster outputs are attached to candidates
- **WHEN** SOM/KMeans, Hilbert, quaternion, spectral, low-rank, learned, or ANN outputs are produced
- **THEN** they are tagged as derived/advisory hints and cannot mint canonical packet identity, overwrite missing retrieval scores, or trigger unapproved promotion.
