# Design: Svelte 5 Accessibility & Style Warning Remediation

## Objective & Scope Boundary

Systematically clear **291 compiler warnings** across 100 Svelte 5 component and page files (recorded offline in `docs/reports/svelte-check-all-warnings-errors-2026-10-13.txt`) in five non-breaking batches without altering runtime behavior.

- **In scope:** Phase 1 `a11y_label_has_associated_control` (`121`), Phase 2 `css_unused_selector` (`58`), Phase 3 `a11y_click_events_have_key_events` (`48`) + `a11y_no_static_element_interactions` (`34`), Phase 4 `a11y_consider_explicit_label` (`20`) + `a11y_interactive_supports_focus` (`9`), and Phase 5 `a11y_no_interactive_element_to_noninteractive_role` (`1`).
- **Non-goals:** Changing Svelte 5 rune state (`$state`, `$derived`, `$props`), component APIs, layout/styling behavior, or backend/DB/Qdrant code.

## Canonical Owners

- Baseline ledger: `docs/reports/svelte-check-all-warnings-errors-2026-10-13.txt`.
- Validation owner: `cd sveltekit-frontend && npx svelte-check --threshold warning`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Batching | Fix by warning rule from offline ledger | Full rebuild iteration per single file |
| Static click handlers | Replace with `<button type="button">` or add `role` + `onkeydown` | Silencing warnings with `svelte-ignore` comments |

## Constraints & Risks

- **Active sibling edits:** Skip any `.svelte` file currently dirty in another session until clean.

## Verification

- `cd sveltekit-frontend && npx svelte-check --threshold warning` → 0 errors, 0 warnings.
- `openspec validate svelte-a11y-warning-remediation --type change --strict --no-interactive`.
