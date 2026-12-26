# Design: NLP Sidecar to OKF Schema Alignment

## Objective & Scope Boundary

Align the NLP sidecar output models (`python/miniforge_nlp_sidecar_v2.py` AST, `python/miniforge_nlp_sidecar.py` analyze/extract) with `docs/.okf/schema.yaml` without changing runtime behavior or adding new SQL tables.

- **In scope:** Explicit identity mapping (`upstream_node_id` → syntax-coordinate `tree_node_id`, `upstream_symbol_id` → `symbol_version_id` only if versioned), draft `atlas.nlp.lexical-feature.v1` requiring `start_byte`/`end_byte` + `source_revision`, and draft `atlas.nlp.analyze.v1` enforcing `canonical_authority: false` and top-level `source_revision`.
- **Non-goals:** Runtime sidecar changes, new SQL tables, promoting `upstream_chunk_id`/`upstream_file_id`, or treating unverified schemas as canonical authority.

## Canonical Owners

- Sidecar owners: `python/miniforge_nlp_sidecar_v2.py`, `python/miniforge_nlp_sidecar.py` (`Feature` L313, `AnalyzeResponse` L494).
- Target schema: `docs/.okf/schema.yaml`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| `upstream_node_id` | Syntax coordinate only (`tree_node_id`) | Promoting Tree-sitter node IDs to canonical identity |
| Byte spans | Require `start_byte`/`end_byte` + `source_revision` for evidence | Admitting `rawText` or `lineNumber` alone |
| Authority flag | Constant `canonical_authority: false` on response & classification | Implicit promotion of sidecar proposals |

## Constraints & Risks

- **Open decision (`DEC-NLP-01`):** Derivation of `upstream_symbol_id` is unverified; bare symbol names must remain unmapped as `symbol_name`.

## Verification

- Verify schema unit tests fail closed when `start_byte`, `end_byte`, or `source_revision` is missing.
- `openspec validate parent-atlas-nlp-sidecar-okf-alignment --type change --strict --no-interactive`.
