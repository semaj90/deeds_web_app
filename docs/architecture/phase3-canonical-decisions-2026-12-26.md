# Phase 3 Canonical Decisions Record (2026-12-26)

**Status:** `OPERATOR_APPROVED (2026-12-26)` — operator approved locking these 3 cross-repo canonical decisions identified by the 140-change EGM OpenSpec audit. No runtime code or schema is mutated by this document.

---

## 1. `PacketIdentityV1` — Canonical `packet_key` Format

- **Recommended canonical format:** `ace:packet:<id>`
- **Verified live owner references:**
  - `sveltekit-frontend/src/lib/server/ace/ace-packet-store.ts:7-8, 134, 176, 225` (`ace:packet:${id}`, `ace:packet:latest`)
  - `sveltekit-frontend/src/lib/server/ace/identity.ts:21`
  - `sveltekit-frontend/src/lib/server/cache/cache-keys.ts:633`
  - `sveltekit-frontend/src/lib/server/ace/ace-builder.ts:98`
- **Legacy/alternate formats to alias (not mint as new canonical IDs):**
  - `pkt:<workspaceId>:<32hex>`
  - bare `<64hex>`
- **Operator lock required:** Confirm whether alternate formats remain read-only aliases or enter a deprecation migration window.

---

## 2. `feature_abi_revision` — Keep Distinct Feature ABIs Separate

Do **not** collapse these vectors or bitmasks into one ambiguous `feature_vector` name:

| ABI Width | Name / Owner | Role |
|---|---|---|
| `13D` | `feature_mask_u16` (`0x1fff`, `readonly_lineage_mask_v1.py`) | Ranking feature presence bitmask (**separate** from `qualification_mask_u16` in `python/atlas_compute/validation_receipt_kernel_v1.py`) |
| `16D` | `XGBOOST_SIDECAR_FEATURES` | XGBoost reranker sidecar feature contract |
| `12D` | `CANDIDATE_SCALAR_FEATURES` / `gpu_resident_executor.py` | GPU resident candidate scalar features |
| `9D` | `PACKET_FEATURE_COUNT` | Compact packet-level feature count |
| `5D` | Legacy summary/route scalar subsets | Historical; do not alias to `13D` or `16D` |

- **Fail-closed rule:** Missing or drifted `feature_abi_revision` must refuse scoring (`buildXgboostScoreRowsV1` all-or-nothing contract) rather than zero-imputing.

---

## 3. `mastra-agent` Ownership Boundary

- **Verified live execution path:** All three SvelteKit inference routes (`mastra-agent/+server.ts`, `hermes-run/+server.ts`, `ace/stream/+server.ts`) execute **`VerifiedContextServiceV1`** + **`getGemma4Invoker(ENV.LLAMA_SERVER_URL)`** (model resolved live via `:8090/props` / `:8090/v1/models`).
- **Package declaration vs. live callers:** `packages/atlas-orchestrator/package.json:34, 38` declares `@mastra/core: 1.71.0` and `deepagents: 1.14.1`, but `executeMastraPromptPlanV1` has **zero** `sveltekit-frontend/` route callers.
- **Operator lock required:** Keep `VerifiedContextServiceV1` + `getGemma4Invoker` as the sole live route owner and record `@mastra/core` / `deepagents` as an optional orchestrator package (not active route middleware).

---

## Remediation Ledger Status (Phases 1–5)

| Phase | Status | Evidence |
|---|---|---|
| Phase 1 — Truth-sync 6 doc falsehoods | **DONE** | Commits `16204258c57`, `64dbf79a8a3`, `1962cf3ce70` |
| Phase 2 — Fix 3 broken `drizzle/manual/*.sql` paths | **DONE** | Commit `64dbf79a8a3` |
| Phase 3 — Lock 3 cross-repo canonical decisions | **DONE (OPERATOR_APPROVED)** | This file (`OPERATOR_APPROVED (2026-12-26)`) |
| Phase 4 — Triage 45 changes without `design.md` | **DONE** | `28/28` high-priority + standard `design.md` contracts (`77af2fc9322`, `fcd1497abe0`, `972311a2687`, `bd882988c45`, `7311005a5a2`, `4dc84d414c2`) + `eg2-mrl-symbol-reranker-pipeline` proposal/spec (`ef8f8f6cef9`) + `10/10` low-residue audit |
| Phase 5 — Selective `gan-validation-hook.mjs` re-audit | **BASELINE RUN** | `census`: `total=1335, done=488, partial=123, open=724`; `DONE_WITHOUT_EVIDENCE_REF=348`; `missingConfigScripts=0`; `RECEIPT_MISSING_CHECKSUM` |
