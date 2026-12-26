# Design: AST-grep Chunk → Symbol → Summary Lineage Pipeline

## Objective & Scope Boundary

Build an exact, ordered lineage pipeline linking native chunks (`:8095 /ast/chunk`) → extracted symbols → LSP facts → canonical `sourceRef` + `sourceRevision` payloads → tuple-keyed hyperparameter index → Ornith (`:8090`) summaries admitted through the summary gate (raising summary coverage from 14.7% only with full provenance).

- **In scope:** Six ordered stages reusing existing owners (`:8095 /ast/chunk`, `ast-grep-symbol-extraction.mjs`, `ast-chunk-source-path-v1.mjs`, `indexed-source-lsp-v1.mjs`, canonical payload keyed by `sourceRef` + `sourceRevision`, Python tuple-keyed hyperparameter index, and `:8090` Ornith grounded summarization).
- **Non-goals:** Generating summaries with LangExtract (entity/span extraction only), writing to PG18/Qdrant/Redis/Neo4j before a separate apply gate is approved, introducing a new embedding dimension (stays `semantic_768`), or fuzzy-matching canonical IDs.

## Canonical Owners

- Chunking & spans: `:8095 /ast/chunk` (Tree-sitter / ast-grep).
- Symbol & LSP extraction: `scripts/atlas/lib/ast-grep-symbol-extraction.mjs`, `ast-chunk-source-path-v1.mjs`, `indexed-source-lsp-v1.mjs`.
- Summarization model: Ornith on `:8090` (currently `VERIFIED_STOPPED` for VRAM unless operator-restored).
- Registry check: `docs/architecture/runtime-ownership-registry.json`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Summary grounding | Require stages 1–4 lineage before `:8090` summarization | Generating ungrounded summaries from raw text or LangExtract |
| Hyperparameter index | Python tuple-keyed dict; linked list only where order matters | Ad-hoc nested mutable maps |
| Persistence gate | Read-only until separate apply gate is approved | Auto-writing summaries into PG18/Qdrant/Neo4j |

## Constraints & Risks

- **Coverage baseline:** Only 14.7% of `codebase_chunk_index` rows have summaries; do not backfill without exact chunk/symbol/`sourceRef` lineage.
- **Model boundary:** `:8090` must be inspected via `GET :8090/props` before running stage 6.

## Verification

- Verify lineage key completeness (`chunk → symbol → feature_label`, `sourceRef` + `sourceRevision`) prior to any apply gate.
- `openspec validate parent-atlas-ast-summary-lineage-pipeline --type change --strict --no-interactive`.
