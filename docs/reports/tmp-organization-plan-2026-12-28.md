# .tmp organization plan (2026-12-28)

**Status**: PLAN ONLY | **Moves made**: 0 | **Deletes made**: 0 | **Date**: 2026-12-28

## TL;DR

`.tmp/` holds 357,604 files and 42.15 GB across 107 folders and 972 loose files. This plan sorts the folders into keep and archive-candidate groups. Per-file SHA-256 manifests for the archive candidates are in `deeds_labs/backfill-audit-2026-12-28/` (gitignored). Nothing has been moved or deleted. Each move needs its own approval.

## Scale

| Scope | Files | Size |
|---|---|---|
| `.tmp/` total | 357,604 | 42.15 GB |
| Files over 10 MB | 865 | — |
| Archive-candidate groups (hashed here) | 66,151 | ~2.5 GB |

## Groups

| Group | Folder | Files | Size | Proposal |
|---|---|---|---|---|
| Keep, searchable | `video-catalog/` | 101 | 4 MB | Keep. Backed up to `C:\Users\james\backups\deeds-video-catalog-2026-12-28` (hashes match). |
| Keep, evidence | `atlas/reports/` | 129 | 534 MB | Keep. Receipts. |
| Keep, canonical-related | `workspace-source-snapshots/` | 175,921 | 2.8 GB | Keep. Revision snapshots; do not prune. |
| Keep, large exports | `mapreduce-full-v5.ndjson`, `addressable-packets.ndjson`, `source-tuples-all.ndjson`, `qdrant-v2-missing-points.jsonl`, `simd-adaptive-parser.json` | 5 | ~1.5 GB | Keep for now. Confirm each producer before archiving. |
| Review first | `review/pr147-hardening-worktree/` | 40,235 | 1.3 GB | Do not move. Full repo copy, not registered in `git worktree list`. Confirm owner first. |
| Owner unclear | `blender-mcp-workspace/`, `colab-parent-atlas/`, `gpu-som-checkpoint/` | 319 | 1.2 GB | Hashed. Check owner and live use before any decision. |
| Archive candidate, regenerable | `toolchains/` | 30,405 | 302 MB | Node 22 zip and CLI tools. Confirm re-download source. |
| Archive candidate, regenerable | `sites/` | 18,985 | 340 MB | Captured doc sites. Confirm re-capture path. |
| Archive candidate, probe output | `langextract-1.6-probe/` | 10,212 | 196 MB | Archive once its change is closed. |
| Archive candidate, probe output | `atlas/treesitter-chunker-proof-20261218/` | 6,003 | 335 MB | Archive once its change is closed. |
| Archive candidate, probe output | `route-sweep/` | 227 | 103 MB | Archive once its change is closed. |

## Manifests

| File | Contents |
|---|---|
| `deeds_labs/backfill-audit-2026-12-28/<group>.sha256.txt` | `sha256sum` output, one line per file |
| `deeds_labs/backfill-audit-2026-12-28/<group>.sizes.tsv` | size in bytes and relative path, one line per file |

Groups hashed: `toolchains`, `sites`, `langextract-1.6-probe`, `treesitter-chunker-proof-20261218`, `route-sweep`, `blender-mcp-workspace`, `colab-parent-atlas`, `gpu-som-checkpoint`.

## Rules applied

- Archive, do not delete. Move to a dated archive with a SHA-256 manifest before any removal.
- Do not touch registered or locked git worktrees.
- Do not prune `workspace-source-snapshots/`.
- Verify before any disk cleanup.

## Next steps (each needs approval)

1. Confirm owners for `blender-mcp-workspace/`, `colab-parent-atlas/` and `gpu-som-checkpoint/`.
2. Confirm the re-download or re-capture path for `toolchains/` and `sites/`.
3. Decide whether `review/pr147-hardening-worktree/` is still needed.
4. After 1–3, archive the confirmed candidates with their manifests.
