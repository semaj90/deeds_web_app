# Design: Deep Audit Code Gates Snapshot (Aug 22)

## Objective & Scope Boundary

Preserve the report-only `/deep-audit` G1–G26 snapshot against `sveltekit-frontend/docs/graph/codebase-graph.json` (`18,412` live files after excluding `5,739` vendor/backup entries) and track the index-hygiene and `G5` schema-drift findings before any automated fixes run.

- **In scope:** Recording vendor/backup noise exclusions (`scripts/api-cleanup/`, `llama-cpp-turboquant-gemma4/`, `tools/agentic-research/`, `scripts/phase104-backups/`, `granite-docling-258M/`), `G5` schema drift (`f.parsesBody` missing; `47` heuristic fails vs `gateStats.routesWithoutZod: 23`), and gate counts (`G4`, `G8`, `G11`, `G14–G16`, `G20–G26`).
- **Non-goals:** Fixing flagged files in this change, deleting `fanIn=0` files without `npm run audit:d9`, or claiming current HEAD matches a 33.9h-stale graph snapshot.

## Canonical Owners

- Graph snapshot: `sveltekit-frontend/docs/graph/codebase-graph.json`.
- Audit suites remaining to append: `data` (`G10–G12`), `infra` (`G27–G47`), `tier-h` (`G48–G55`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Vendor/backup noise | Filter `5,739` excluded entries before scoring gates | Acting on raw `24,151`-entry counts |
| `G5` discrepancy | Resolve `f.parsesBody` vs `routesWithoutZod` schema before fixing | Blindly trusting either `47` or `23` |

## Constraints & Risks

- **Stale snapshot caveat:** Graph JSON was 33.9h old (>24h threshold) at audit time.

## Verification

- Re-run after refreshing `codebase-graph.json` and reconciling `G5` field definition.
- `openspec validate deep-audit-code-gates-aug22 --type change --strict --no-interactive`.
