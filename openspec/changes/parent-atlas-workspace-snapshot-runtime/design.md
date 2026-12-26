# Design: Parent Atlas Workspace Snapshot Runtime

## Objective & Scope Boundary

Make workspace source snapshotting incremental and resilient to concurrent multi-agent edits while keeping `OBSERVED != SEALED != ADMITTED` strictly separated across immutable snapshots.

- **In scope:** Per-file digest cache (path + size + mtime ns with racy-mtime guard) feeding `capture-workspace-source-snapshot-v1.mts`, independent full-byte readback oracle, immutable candidate snapshots with independent `valid`/`current`/`admitted` states, and append-only operator-authorized admission binding exact `workspaceRevision` + manifest checksum.
- **Non-goals:** Graphify runs, semantic backfill, ordinal completion, ACE/BitFrost writes, unreviewed DDL migrations, or granting admission authority from SSE/SSR/scheduling surfaces.

## Canonical Owners

- Existing capture owner: `capture-workspace-source-snapshot-v1.mts` and `docs/architecture/runtime-ownership-registry.json`.
- Admission blocker addressed: `parent-atlas-gate2-chunk-lineage-convergence` (`WORKSPACE-RESEAL-01`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Snapshot hashing | Incremental digest cache + independent byte-readback oracle | Re-hashing ~27,900 files 2–3× inside one 5–6 min window |
| State machine | Separate `OBSERVED`, `SEALED`, and `ADMITTED` flags | Conflating capture completion with operator admission |
| Mutation model | Append-only admission with explicit operator phrase | Silent overwrite or SSE-triggered auto-admission |

## Constraints & Risks

- **Multi-agent contention:** Files edited mid-capture must fail closed against sealing/admission rather than silently mixing revisions.
- **Racy-mtime hazard:** Cache must include a racy-mtime guard backed by full byte readback before sealing.

## Verification

- Verify incremental capture + racy-mtime guard + independent readback parity on a bounded workspace fixture.
- `openspec validate parent-atlas-workspace-snapshot-runtime --type change --strict --no-interactive`.
