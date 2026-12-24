## Why

Daily Graphify runs require all 11 checks in `scripts/atlas/audit-canonical-projection-fabric.mjs` to pass. Five have no code path to `PASS`, so ordinary runs can never be admitted. Three of those five need proof that seems to exist only after a projection or cache write, which this gate holds back.

Audit on 2026-12-24: `NOT_SAFE_TO_PROJECT`, 10 of 11 below `PASS` (`docs/reports/atlas-canonical-projection-fabric-audit-2026-12-24.json`).

## What Changes

Proposal only. No check is edited until the operator chooses.

| Check | Highest result today | Options | Recommended |
|---|---|---|---|
| `SEMANTIC_OWNER_PROVEN` | PARTIAL | A: prove EG1. B: prove EG2. C: prove the owner of the representation being projected | C: it works during the EG1 to EG2 move and never mixes them |
| `LATENT_FAMILY_PROVEN` | PARTIAL | A: always required. B: required only when a latent lane is projected | B: the stored latents come from a legacy checkpoint and are optional routing data |
| `PROJECTIONS_CHECKSUM_ALIGNED` | NOT_PROVEN (fixed) | A: before projection. B: after projection, before promotion | B: it compares finished projections |
| `BITFROST_KEYS_DERIVABLE` | PARTIAL | A: before projection. B: before cache promotion | B: it needs a cache write and readback |
| `ACE_EVIDENCE_GROUNDED` | NOT_PROVEN (fixed) | A: before projection. B: before ACE promotion | B: it needs a live retrieval receipt |

**Trade-off:** the recommended split lets a projection run with fewer checks in front of it. Its output would stay unpromoted, and not served as current, until the second gate passes.

The other six checks stay in front of projection: `IDENTITY_ALIGNED`, `REVISION_QUALIFIED`, `SYMBOLS_RESOLVED`, `GRAPH_MANIFEST_SEALED`, `ORDINAL_MAP_SEALED` and the one that passes today. Splitting the gate does not make them pass.

## Impact

- Would affect `audit-canonical-projection-fabric.mjs`, `require-canonical-projection-admission-v1.mjs` and callers that expect one verdict
- No database, Qdrant, Valkey or service change
