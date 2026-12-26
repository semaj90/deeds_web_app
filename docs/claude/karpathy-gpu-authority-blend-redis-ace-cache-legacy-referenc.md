## Karpathy GPU Authority Blend + Redis ACE Cache (LEGACY / REFERENCE ONLY) — condensed (full text archived 2026-10-03)

Verbatim original (pipeline, Redis key table, embed cascade, auto-fire policy, verification commands): `docs/archive/claude-md-legacy-reference-2026-10-03.md`. Historical blend only; current retrieval ownership is elsewhere.
- **Pipeline** `scripts/atlas/karpathy-gpu-enrich.mjs`: Neo4j top-N → Qdrant 768-d embeddings → `/api/embed` risk probe → `attentionScoreGPU` on raw 768-d → blend `0.4·PR + 0.3·attn + 0.3·authority` → Redis `gpu:karpathy:{scores,summary}` (+ `encoded` only with trained AE weights; the AE is bypassed for attention scoring because untrained Xavier weights saturate tanh).
- **Correct entry point (2026-09-28):** bare `karpathy:gpu` was broken (needs `ATLAS_WORKSPACE_REVISION` + `ATLAS_SOURCE_COHORT_CHECKSUM`). Use `karpathy:gpu:admitted` (`scripts/atlas/run-karpathy-gpu-admitted-v1.mjs`, derives both from the latest COMPLETED `graphify_runs` row and the real candidate set; fails closed with `NO_ADMITTED_WORKSPACE_REVISION`); `karpathy:gpu:dirty`/`:top200` route through it, `karpathy:gpu:dry` is read-only. Live: `gpu:karpathy:scores` 0→190→390 (verified by `HLEN`). Trail: `openspec/changes/parent-atlas-ace-rlm-bitfrost-integration/tasks.md` (`STARTUP-BITFROST-WARM-DIAGNOSIS-01`).
- **Embeddings never via llama-server `:8090`** (chat-only; returns 501 without `--embeddings`, which OOMs on 8 GB). Cascade: SvelteKit `/api/embed` → direct Ollama.
- **Startup tasks:** `npm run atlas:audit:startup-tasks` finds `.vscode/tasks.json` tasks whose `npm run X` does not exist (4 silent `runOn: folderOpen` failures found then; `startup:ace:detached` and `ace:hit-demand` were later wired — see the current-status note at the top).

---

