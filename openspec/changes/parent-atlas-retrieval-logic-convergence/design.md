# Design: Parent Atlas Retrieval Logic Convergence

## Objective & Scope Boundary

Sequence retrieval convergence after the 2026-09-11 storage/lineage audits so canonical ownership invariants remain frozen before parked search-tool reintegration (`SEARCH-REINTEGRATION-*`, TRACE-MCP expansion, Vibreti-style challenger, query-sidecar expansion) resumes.

- **In scope:** The authoritative 12-step execution order in `tasks.md` covering retrieval profiles, file/directory aggregation, semantic representation, topology features, candidate manifest + ranking, stable pagination, and context handoff.
- **Non-goals:** Adding new identity owners outside PostgreSQL, archiving/deleting immutable temporal addenda (`tasks-20260911-v2.md`..`v6.md`), or reopening parked search-tool integrations out of order.

## Canonical Owners

- Authoritative task ledger: `openspec/changes/parent-atlas-retrieval-logic-convergence/tasks.md`.
- Immutable provenance trail: `tasks-20260911-v2.md`..`v6.md` (append-only temporal addenda; preserve, do not delete).
- Canonical identity owner: PostgreSQL 18 packet/chunk/source/workspace lineage.
- Companion changes: `parent-atlas-neural-prefill-encoder`, `parent-atlas-retrieval-fusion-reachability`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Identity ownership | PostgreSQL lineage only; executors produce evidence only | Letting KNN/KMeans/SOM/PageRank/Qdrant/cuVS own identity |
| Temporal addenda | Preserve `v2`–`v6` task files as immutable provenance | Deleting or rewriting historical ledgers |
| Sequencing | Complete ordered 12-step queue before reintegration | Resuming `SEARCH-REINTEGRATION-*` in parallel |

## Constraints & Risks

- **Evidence producers ≠ identity owners:** Qdrant, pgvector, cuVS, CAGRA, PageRank, ontology, and GraphRAG never mint canonical IDs.

## Verification

- Verify each step in `tasks.md`'s 12-step ordered execution queue before unparking `SEARCH-REINTEGRATION-*`.
- `openspec validate parent-atlas-retrieval-logic-convergence --type change --strict --no-interactive`.
