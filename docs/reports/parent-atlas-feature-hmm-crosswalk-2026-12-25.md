# Feature ABI and HMM state crosswalk (2026-12-25)

Read-only analysis. `canonicalAuthority: false`. No database, projection or policy change.

## 8 historical columns to 13D `atlas-rank-features-v1`

Sources: `scripts/atlas/prove-p13-p17-stratified-feature-cohort-v1.mjs` (8 columns, one row per file);
`python/atlas_compute/qualified_rank_feature_projection_v1.py` (13D).

| 8D column | Definition | 13D slot |
|---|---|---|
| normalizedByteLength | min(file KiB / 64, 1) | none; `byte_span_log_norm` is min(ln(1+span bytes)/10, 1) of a symbol span |
| symbolDensity | min(symbols / 25, 1) | none |
| importDensity | min(imports / 20, 1) | none |
| callEdgeDensity | min(calls / 50, 1) | none |
| runeDensity | min(runes / 15, 1) | none |
| handlerDensity | min(handlers / 15, 1) | none |
| elementDensity | min(elements / 80, 1) | none |
| stratumWeight | sampling-stratum constant | none |

- Result: **0 of 13 slots can be filled** from the 8D matrix. All 13 availability bits are false for this cohort.
- `ast_depth_norm` is not covered: the 8D matrix holds no depth.
- Defect in the 8D producer: `presenceMask` sets a bit only when the value is `> 0`, so an observed zero reads as missing. Do not reuse that mask.

## HMM state sets

| Set | Where | States |
|---|---|---|
| Policy replay (December receipt `p14-p15-p19`) | `p19PolicyBaseline.stateDecisions` | LOCATE, UNDERSTAND, TRACE, REPAIR, VALIDATE, RECOVER |
| Repair advisory (rule-based) | `REPAIR_HMM_STATES_V1` | IDENTITY_, STRUCTURE_, LEXICAL_, SEMANTIC_, TOPOLOGY_, RETRIEVAL_ERROR |
| Belief states | `HMM_STATES_V1` | KNOWN_SYMBOL, KNOWN_DOMAIN, AMBIGUOUS_DOMAIN, MISSING_IMPLEMENTATION, STALE_SOURCE, INSUFFICIENT_EVIDENCE, BLOCKED, RESOLVED |

- **No 6 to 8 mapping is recorded here.** The first set names intents or actions, the second names error classes, the third names evidence states. A mapping is a policy decision for the P19 owner.
- The 6-state replay does not prove any behavior of the 8 states.

## Checks

- `py -3.13 -m pytest` over 6 files (community parity and projection, spectral contract, Hilbert/HMM, contextual 25 to 13, qualified rank projection): 34 passed.
- 8-state replay added later in `python/tests/test_qualified_rank_feature_projection_v1.py`: that file has 17 passed. Repeated runs match. With no candidates the top state is INSUFFICIENT_EVIDENCE, not MISSING_IMPLEMENTATION.
- Not run: live cuGraph parity, any comparison against the current workspace revision.
- Fixed: with `separate_execution_policy`, a denied grant plus strong evidence returned RESOLVED. `update_cognitive_hmm_belief_posterior_v1` now also requires the grant not to be denied for RESOLVED. 10 related test files: 69 passed.
- Operator decision (2026-12-25): the eight-state set `HMM_STATES_V1` is the intended policy schema. This does not approve transition or emission values, which are hand-set and untrained, or any mapping from the six-state sets.
- Added later (2026-12-25): `implementation_files_found: false` makes MISSING_IMPLEMENTATION the top state in both emission functions, below BLOCKED and STALE_SOURCE. No caller sets the flag yet. 11 related test files: 78 passed.
