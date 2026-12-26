# Design: Parent Atlas Compiler-Semantic Graph Resolution

## Objective & Scope Boundary

Add a reusable cross-file compiler-semantic/LSP symbol resolver (`CSGR-1`) downstream of the single-file `:8095 /ast/chunk` Tree-sitter sidecar to resolve cross-file `REFERENCES`, `CALLS`, `IMPORTS`, and `EXPORTS` edges into `CompilerSemanticGraphRevisionV1`.

- **In scope:** Reusable TypeScript/Svelte LSP resolver generalizing existing read-only probes (`prove-typescript-lsp-readonly.mjs`, `prove-svelte-language-server-readonly.mjs`), distinguishing external `syntax_only` imports from unresolved in-repo targets (`unresolved_target`), and emitting revision-bound `CompilerSemanticGraphRevisionV1` artifacts.
- **Non-goals:** Expanding `byNativeId` map scope inside `plan-current-structural-edge-artifact-v2.mjs` (falsified — `0/10,506` unresolved edges had `resolved === true` from `:8095`), or auto-promoting unresolved syntax-only edges to canonical graph edges.

## Canonical Owners

- Single-file AST observations: `:8095 /ast/chunk` and `scripts/atlas/plan-current-structural-edge-artifact-v2.mjs`.
- Existing read-only LSP probes: `scripts/atlas/prove-typescript-lsp-readonly.mjs`, `scripts/atlas/prove-svelte-language-server-readonly.mjs`.
- Task ledger & gates: `openspec/changes/parent-atlas-compiler-semantic-graph-resolution/tasks.md` (`CSGR-1`..`N`, feeding `RF4` and `SymbolFeatureAlignmentV1`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Cross-file resolution | Reusable LSP/compiler-semantic pass (`CSGR-1`) | Widening per-file `byNativeId` map (0/10,506 recoverable) |
| External imports | Keep `syntax_only` edges explicitly non-repo | Treating `node:` / external packages as missing declarations |
| Authority boundary | Emit revision-bound `CompilerSemanticGraphRevisionV1` before `RF4` | Promoting `:8095` single-file guesses directly to Neo4j |

## Constraints & Risks

- **Measured baseline (111-file cohort):** `10,506` unresolved (`9,730` `unresolved_target`, `776` `syntax_only`) vs `1,334` resolved.
- **Falsified hypothesis preserved:** Per-file `byNativeId` is consistent with single-file sidecar input and is not the bottleneck.

## Verification

- Re-run bounded cohort audit and confirm `resolved` edge delta with exact source spans and revision hashes.
- `openspec validate parent-atlas-compiler-semantic-graph-resolution --type change --strict --no-interactive`.
