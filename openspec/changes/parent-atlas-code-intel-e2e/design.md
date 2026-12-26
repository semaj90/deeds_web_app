# Design: Parent Atlas Code Intelligence E2E (`PA-CODE-INTEL-E2E-01`)

## Objective & Scope Boundary

Define the target end-to-end code-intelligence spine (`PA-CODE-INTEL-E2E-01`): given a symbol in the current workspace, return definition, references, callers, callees, dependencies, semantic neighbors, and blast radius — revision-qualified — through one existing MCP operation.

- **In scope:** Recording the five ordered prerequisite gates (`tasks.md`), evaluating Clang/libclang/clangd as a C/C++ evidence challenger, and running isolated disposable-worktree comparisons of challenger UX benchmarks (Graft, Understand Anything, SocratiCode, CodeGraph).
- **Non-goals:** Deploying multiple challenger indexes in production, creating a second canonical graph/vector store/MCP server, rewriting shared agent configs, or treating parser/LSP output as canonical identity.

## Canonical Owners

- Existing MCP owner: TRACE / `atlas-tools`.
- Identity & revision authority: PostgreSQL 18 (Parent Atlas Frozen Identity Contract).
- Task ledger: `openspec/changes/parent-atlas-code-intel-e2e/tasks.md`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Challenger integration | Select at most one capability after frozen-query benchmark; adapt via Atlas owners | Deploying Graft + Understand Anything + SocratiCode + CodeGraph together |
| Evaluation isolation | Disposable worktree/container with pinned commits | Indexing production data or mutating shared MCP config |

## Constraints & Risks

- **Planning artifact:** Tracks target contract and five gates; no runtime implementation is claimed here.
- **Provenance:** External fork ancestry (e.g. `Understand-Anything`) must be pinned before comparison.

## Verification

- Confirm challenger benchmarks run against frozen queries with exact revision pins.
- `openspec validate parent-atlas-code-intel-e2e --type change --strict --no-interactive`.
