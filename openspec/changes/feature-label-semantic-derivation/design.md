# Design: Feature Label Semantic Derivation

## Objective & Scope Boundary

Stop collapsing distinct routes/modules onto bare filenames (`+page.svelte`, `server.ts`) in `docs/reports/summary-index-ranker.json` by separating immutable identity (`title_id`) from semantic labels (`feature_id`, `feature_label`) and physical filenames (`source_basename`).

- **In scope:** Deterministic 6-step derivation priority (OpenSpec feature title → route/component identity → `title_id` tokens → summary noun phrase → canonical path tokens → basename fallback) and non-mutating audit reporting (`feature_label_derived`, `feature_label_status`, `feature_label_source`, `feature_label_confidence`).
- **Non-goals:** Mutating `title_id`, overwriting `feature_label`/`feature_id` during the audit pass (deferred to Phase 5 apply after collision checks), or requiring an LLM call for the common case.

## Canonical Owners

- Audit report: `docs/reports/summary-index-ranker.json` via `summary-index-ranker.mjs`.
- Task ledger: `openspec/changes/feature-label-semantic-derivation/tasks.md` (`Phase 2` regex chain, `Phase 5` gated apply).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Identity vs display | Separate `title_id`, `feature_id`, `feature_label`, `source_basename` | Baking `title_id` or bare basename into `feature_label` |
| Derivation engine | Deterministic regex/path/title_id priority chain | Calling an LLM for every row |
| Audit mutation rule | Emit `feature_label_derived` side fields only | Overwriting canonical labels in-place during audit |

## Constraints & Risks

- **Collision risk:** Apply step must validate derived slugs against existing OpenSpec feature mappings before any write.

## Verification

- Verify audit output leaves `title_id` and existing `feature_label` unchanged while emitting valid `feature_label_status` enum values.
- `openspec validate feature-label-semantic-derivation --type change --strict --no-interactive`.
