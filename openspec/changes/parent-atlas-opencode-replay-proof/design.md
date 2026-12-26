# Design: Parent Atlas OpenCode Replay Proof

## Objective & Scope Boundary

Unblock and prove OpenCode's multi-turn tool-call replay path against a live Ornith agent session by keeping tool listings within the 65,536-token context budget.

- **In scope:** Query-hint-scoped tool subset selection on `GET /api/acp/tools` (mirroring `selectMcpToolSubset()`), turn-2 Ornith replay verification, Phase 3–5 graph sync artifacts, and bounded Phase 6 simulator proofs.
- **Non-goals:** Treating payload-size mitigation as an end-to-end replay pass, or blocking this lane on soft dependencies (`:8101` Topology Search, `:8792` TurboVec MCP).

## Canonical Owners

- Tool listing fix: `GET /api/acp/tools` (query-hint subset selector).
- Rules seed: `valkey-seed-opencode-rules.mjs` (package-script path fixed).
- Task sequence: `openspec/changes/parent-atlas-opencode-replay-proof/tasks.md` (`P0` → `P1` → `P2`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| ACP tool payload | Query-hint-scoped tool subset (~1.2 MB unfiltered fix) | Returning all ~108 full schemas on every turn |
| Soft dependencies | Keep `:8101` and `:8792` optional | Blocking turn-2 replay proof on optional services |

## Constraints & Risks

- **Open proof:** Turn-2 Ornith replay has not yet been re-run against the subset-selector fix to confirm context stays under 65,536 tokens.

## Verification

- Re-run live turn-2 Ornith replay against `GET /api/acp/tools` and verify token budget margin.
- `openspec validate parent-atlas-opencode-replay-proof --type change --strict --no-interactive`.
