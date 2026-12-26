# Design: Parent Atlas Compute / Rank / Cache / Eval / DSPy-GEPA

## Objective & Scope Boundary

Convert the daily Graphify, retrieval, and repair workflow into a revision-qualified incremental computation DAG where expensive AST, embedding, graph, feature, cross-encoder, and program-evaluation outputs are content-addressed and reused until an actual dependency changes.

- **In scope:** Orthogonal identity fields (`canonicalId`, `packetKey`, `sourceRef`, `filePath`, `sourceUrl`, `domain`, `contentHash`, `workspaceRevision`, `sourceRevision`), content-addressed DAG stages, `FeatureRowV1` scalar features, bounded cross-encoder reranking, DSPy repair reasoning programs, and offline GEPA optimization against receipt-derived metrics.
- **Non-goals:** Compound identifiers (`source_ref_domain_class_url`), moving canonical truth into Valkey/BitFrost/ANN indexes/model weights, live self-rewriting prompts/rankers, or promoting QLoRA/Unsloth checkpoints in this change.

## Canonical Owners

- Canonical identity, lineage, and task state: PostgreSQL 18 (`legal_ai_db`).
- Evidence producers: Tree-sitter, ast-grep, LangExtract (`:8095`), lexical lanes.
- Candidate generation (one vote per logical lane): Qdrant / cuVS CAGRA.
- Graph parity & algorithms: Neo4j / NetworkX / cuGraph.
- Cache & hot descriptors: Valkey/BitFrost (never canonical facts).
- Program & prompt optimization: DSPy + offline GEPA (`:8122`), gated by human approval and Kanban projections.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Identity modeling | Orthogonal fields bound to exact content/workspace revisions | Compound concatenated ID strings |
| Caching authority | Content-addressed computed artifacts in Valkey/BitFrost with revision checks | Treating cache hits as canonical truth or skipping authorization |
| Prompt optimization | Offline GEPA against receipt-derived metrics with held-out eval | Online self-modification by live agents |

## Constraints & Risks

- **Approval boundary:** Risky or ambiguous recommendations require human approval before mutation.
- **Staleness:** Any missing or drifted dependency hash invalidates downstream DAG reuse (fail closed).

## Verification

- Verify receipt-derived metrics on held-out sets before promoting any GEPA candidate.
- `openspec validate parent-atlas-compute-rank-cache-eval-dspy-gepa --type change --strict --no-interactive`.
