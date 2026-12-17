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
- [ ] **P0 — Obtain a Graphify run at the admitted revision (do NOT hand-`UPDATE` `graphify_files`):** `graphifyWorkspaceRevisionMismatchCount` is still `25` (re-verified 2026-12-16 via receipt `graphify-symbol-extractor-v1-1797438523290.json`). `--apply` is hard-blocked by `requireWorkspaceAlignedGraphifyFileApplyV1` (`SYMBOL_APPLY_GRAPHIFY_WORKSPACE_REVISION_MISMATCH`). The graphify revision belongs to a Graphify run, so the supported path is a `graphify:daily` run that passes canonical projection admission (currently `NOT_SAFE_TO_PROJECT`), or the content-reconciled binding flow in `scripts/atlas/apply-admitted-workspace-source-bindings-content-reconciled-v1.mjs` (default dry-run, `--apply` needs admission). Read-only check: `scripts/atlas/audit-graphify-run-file-binding-v1.mjs`.
- [x] **Sidecar URL fix verified:** with `MINIFORGE_SIDECAR_URL=http://127.0.0.1:8095` the 25-file dry run is `COMPLETE 25/25` (python file included), `491` symbols would be extracted, `datastoreWriteAttempted: false`.
- [ ] **P1 — Authorized sharded apply (`maxFilesPerRun: 250`):** Run `graphify-symbol-extractor-v1.mts --limit 250 --apply` with frozen manifest checksums to prove shard completion.
- [ ] **P1 — Reconcile symbols (`SYMBOLS_RESOLVED`):** Run `symbol-reconciliation-writer-v1.mts --allow-create --apply`, then extract qualified `CALLS` and `IMPORTS` edges for `atlas_hyperedges`.
- [x] **Completed in this session (pre-handoff):**
  - `BRIDGE-05` adversarial rejection tests (`nary-fact-proposal-v1.spec.ts` + `ontology-tuple-nary-proposal-v1.spec.ts`: `15/15` passed).
  - `TILE-05` evidence & taxonomy binding (`bindEvidenceToCandidateFeatureTileV1` in `candidate-feature-tile-v1.ts`: `4/4` passed).
  - `kag-quick-hop-v1.ts` 4D topology manifold + workstation `file_path`/`source_ref` alignment (`alignKagQuickHopWithManifold4V1`: `11/11` passed).
  - VS Code sidecar startup fix (`opencode.json` + `.vscode/tasks.json` `:8792` TurboVec MCP port).
