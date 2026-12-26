# Design: Branch Merge & Consolidation Audit (Aug 20)

## Objective & Scope Boundary

Record the completed branch-merge audit (17 remote branches vs `origin/main`), the Merkle-identity-pack consolidation into `sveltekit-frontend/src/lib/server/atlas/{merkle,identity,graph,daily}/`, and the corrected triage of the repo-root `src/` mini-package.

- **In scope:** Preserving the audit record for PR #6/#7/#8 vs 14 unmerged branches, the live `buildAnalyticsCheckpoint()` Postgres + Redis Streams proof (`scripts/atlas/merkle-checkpoint-demo.mts`), and the correction preventing accidental archival of internal root `src/` dependents.
- **Non-goals:** Applying unreviewed SQL migration templates from the archived scaffold pack, or stubbing `runParentAtlasDailyCompiler` without real GPU-feature/recommendation ports.

## Canonical Owners

- Ported Merkle/identity/graph/daily modules: `sveltekit-frontend/src/lib/server/atlas/{merkle,identity,graph,daily}/`.
- Live proof script: `scripts/atlas/merkle-checkpoint-demo.mts` (`analytics_events` → `event-fabric-analytics-projection.ts` → `analytics-sink.ts`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Pack consolidation | Reuse existing `event-fabric.ts` contracts; port only real gaps | Blindly importing duplicate envelope/contract types |
| Root `src/` triage | Check internal dependents before archiving | Relying solely on cross-tree importer scans |
| Compiler wiring | Leave `runParentAtlasDailyCompiler` unwired until ports exist | Stubbing missing GPU/recommendation ports |

## Constraints & Risks

- **Divergent siblings:** `aug16` and `aug18` branches are divergent siblings, not sequential.

## Verification

- Verify the 5 Merkle-pack spec files (`19/19` tests) and live `psql` checkpoint row readback stay intact.
- `openspec validate parent-atlas-branch-merge-consolidation-aug20 --type change --strict --no-interactive`.
