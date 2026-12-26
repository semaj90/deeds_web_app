# Design: Parent Atlas Graph Analysis Contract

## Objective & Scope Boundary

Define the canonical run and promotion contract for graph analytics (`GraphAlgorithm`, `GraphAnalysisRun`, `GraphMetricResult`, `CommunityAssignment`, `CommunityTaxonomyRecord`, `FeatureRowV1`) and `GraphProjectionManifest` backed by Drizzle-persisted PostgreSQL tables.

- **In scope:** Audit existing graph contracts (`graph-contract.ts`, `pagerank-authority-contract.ts`, `pagerank-promotion-gate.ts`), standardize Drizzle schemas (`graph_analysis_runs`, `graph_node_metrics`, `graph_community_assignments`, `graph_communities`), and bind graph metric outputs to exact snapshot revisions.
- **Non-goals:** Resolving the pre-existing duplicate `PageRankRunSchema` definition inside GA0/Patch-B, or letting graph topology scores create packet identity or additional retrieval votes.

## Canonical Owners

- Existing contracts audited by GA0: `graph-contract.ts`, `pagerank-authority-contract.ts`, `pagerank-promotion-gate.ts`.
- Persistent tables (canonical PG18): `graph_analysis_runs`, `graph_node_metrics`, `graph_community_assignments`, `graph_communities`.
- Task sequence: `openspec/changes/parent-atlas-graph-analysis-contract/tasks.md` (`GA0`/Patch-B and downstream gates).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Contract reuse | Audit and extend existing graph contracts before adding new types | Creating parallel competing schemas |
| Persistence | Canonical run/metric/community tables in PostgreSQL 18 | Treating Neo4j or cuGraph outputs as canonical without run receipts |
| Schema drift | Document duplicate `PageRankRunSchema` as out-of-scope follow-up | Silent breaking refactor inside GA0 |

## Constraints & Risks

- **Known duplication:** `PageRankRunSchema` is defined twice with differing shapes across two existing files; callers must verify which owner they import until reconciled.
- **Non-promotional metrics:** PageRank/community scores never substitute for missing cosine similarity or canonical identity.

## Verification

- Verify Drizzle ↔ PG18 alignment and contract schema unit tests for `GraphAnalysisRun` and `GraphProjectionManifest`.
- `openspec validate parent-atlas-graph-analysis-contract --type change --strict --no-interactive`.
