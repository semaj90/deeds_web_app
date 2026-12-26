# Design: Parent Atlas GPU Sidecar & Patch Tournament

## Objective & Scope Boundary

Separate the WSL2 RAPIDS/cuVS GPU sidecar (`:8098`, exact-KNN + PageRank parity) from the deterministic Generate-Test-Select Patch Tournament (`TOUR1`–`TOUR20`), keeping both strictly bounded inside the 8 GiB RTX 3060 Ti VRAM envelope.

- **In scope:** Exact-KNN request/response contract with row-level identity (`representationId: 'semantic_768'`), `pageRankScore` property alignment, explicit `ATLAS_GPU_MODE` (`RETRIEVAL | LLM | KERNEL_RESEARCH`), and isolated-worktree manual-approval patch tournament (`GS1.41`).
- **Non-goals:** Enabling `knn.cagra` in production (`CAGRA_PRODUCTION_USE: PROHIBITED`), auto-applying patches (`TOURNAMENT_AUTO_APPLY: DISABLED`), launching QLoRA/preference/RL training (`TOURNAMENT_TRAINING: NOT_STARTED`), or collapsing distinct PageRank scripts before duplication audit.

## Canonical Owners

- RAPIDS sidecar & env: `python/atlas_rapids_sidecar.py` (`:8098`), `scripts/atlas/environments/atlas-rapids-cu13.yml`.
- PageRank readers & writers: `neo4j-gds-client.ts`, `graph-analytics-service.ts`, `promote-neo4j-pagerank-to-postgres.mts`, `cugraph-pagerank.py`.
- Tournament contracts & gates: tracked in `tasks.md` (`TOUR1`–`TOUR20`, `GS1.41` single-error 3-candidate worktree seam).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| GPU mode isolation | Single high-memory lease via `ATLAS_GPU_MODE` | Co-resident LLM inference + RAPIDS/cuVS jobs on 8 GiB VRAM |
| KNN identity | Require explicit identity per corpus row in `ExactKnnRequest` | Anonymous raw vector arrays |
| Program repair | Isolated Git worktree + static/test validation + human approval | One-shot LLM edits or calling discrete repair a "GAN" |
| ANN lane | Keep `knn.cagra` quarantined until separate verification | Promoting CAGRA before exact-KNN HTTP & recall parity pass |

## Constraints & Risks

- **Open parity gaps:** Full-corpus 3-way PageRank parity (NetworkX / Neo4j GDS / cuGraph on 251,613 nodes), lowercase `pagerank` Neo4j property drift, and `POSTGRES_AUTHORITY_LEDGER_REFRESH` remain open.
- **Blocked items:** `QDRANT_CUVS_RECALL_FIXTURE` and `QDRANT_CUVS_RECALL_AT_20`; `RAPIDS_RUNTIME_HTTP_ROUNDTRIP: NOT_PROVEN`.

## Verification

- `curl -fsS http://127.0.0.1:8098/health` and `/v1/capabilities` when sidecar is authorized to run.
- `openspec validate parent-atlas-gpu-sidecar-patch-tournament --type change --strict --no-interactive`.
