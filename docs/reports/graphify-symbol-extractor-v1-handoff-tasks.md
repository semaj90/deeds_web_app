# Graphify Symbol Extractor v1 — Handoff Tasks

**Source Receipt:** [graphify-symbol-extractor-v1-1797311346031.json](file:///c:/Users/james/Videos/deeds-web-app/docs/reports/graphify-symbol-extractor-v1-1797311346031.json)
**Generated At:** `2026-12-15T05:09:06.031Z`
**Status:** `SHARD_INCOMPLETE` (`apply: false`, `shardCompletionProven: false`)

## 1. Receipt Summary
- **Workspace Revision Filter:** `sha256:5fbcf543d38997375135bc2b0495e9848fce0e1c1cf57a79391bac704f734499`
- **Graphify Workspace Revision (stored):** `sha256:f5f859b01542e13a3cd8ba9056d0dbbcddc99ecf6b7da954f60b76d182906408` (`graphifyWorkspaceRevisionMismatchCount: 25`)
- **Candidate Pool:** `29,648` total (`25,957` supported, `3,691` skipped unsupported: `2,574` `ROUTED`, `1,107` `EXCLUDED_BY_SCOPE_POLICY`, `10` `NO_PARSER_RULE`)
- **25-File Dry-Run Outcome:** `24` `COMPLETE` (`local:markdown: 16`, `local:ts_js: 7`, `local:json: 1`), `1` `PARSE_FAILED` (`atlas_docs_graph_audit.py` — `error: "fetch failed"` for `sidecar_code`)
- **Precheck Integrity:** `sourceRevisionMismatchCount: 0`, `precheckMissingSourceRows: 0`, `precheckReadErrorRows: 0`

## 2. Ordered Handoff Checklist
- [ ] **P0 — Re-stage `graphify_files.workspace_revision`:** Align `graphify_files.workspace_revision` from `sha256:f5f859b0...` to `sha256:5fbcf543d38997375135bc2b0495e9848fce0e1c1cf57a79391bac704f734499` so `graphifyWorkspaceRevisionMismatchCount` drops from `25` to `0`.
- [ ] **P0 — Run extractor with `:8095` NLP/AST sidecar:** Ensure `MINIFORGE_SIDECAR_URL=http://127.0.0.1:8095` is set so `sidecar_code` files (`.py`, e.g. `atlas_docs_graph_audit.py`) do not fail with `fetch failed`.
- [ ] **P1 — Authorized sharded apply (`maxFilesPerRun: 250`):** Run `graphify-symbol-extractor-v1.mts --limit 250 --apply` with frozen manifest checksums to prove shard completion.
- [ ] **P1 — Reconcile symbols (`SYMBOLS_RESOLVED`):** Run `symbol-reconciliation-writer-v1.mts --allow-create --apply`, then extract qualified `CALLS` and `IMPORTS` edges for `atlas_hyperedges`.
- [x] **Completed in this session (pre-handoff):**
  - `BRIDGE-05` adversarial rejection tests (`nary-fact-proposal-v1.spec.ts` + `ontology-tuple-nary-proposal-v1.spec.ts`: `15/15` passed).
  - `TILE-05` evidence & taxonomy binding (`bindEvidenceToCandidateFeatureTileV1` in `candidate-feature-tile-v1.ts`: `4/4` passed).
  - `kag-quick-hop-v1.ts` 4D topology manifold + workstation `file_path`/`source_ref` alignment (`alignKagQuickHopWithManifold4V1`: `11/11` passed).
  - VS Code sidecar startup fix (`opencode.json` + `.vscode/tasks.json` `:8792` TurboVec MCP port).
