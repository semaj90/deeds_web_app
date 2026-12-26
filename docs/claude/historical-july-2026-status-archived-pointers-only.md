## Historical July 2026 status — archived (pointers only)

Dated July 2026 status (OpenCode bash-permission fix, MCP/LSP status, `.mcp.json` history, Phase 7 summary-queue snapshot, "three weak areas") moved verbatim to `docs/archive/claude-md-stale-status-and-bitfrost-audit-2026-10-03.md`. Do not use it as current health evidence. Still-true facts:
- `.opencode/opencode.jsonc` is the single OpenCode config (bash: explicit denylist for `rm`/`del`/`rmdir`/`Remove-Item`, `"*": "allow"`); ignore the global `~/.config/opencode/opencode.jsonc`. MCP servers: `trace` (remote `:8788/mcp`), `atlas-tools`, `engram-embed`, `gemma4-offload`, `ldr-research`, `playwright`; `turbovec` is called from code, not MCP. LSP: typescript, svelte, json, css via local `node_modules`.
- `/api/retrieval/unified` 307-redirects to `/api/retrieval/search-unified` (call it directly); `provenance.retrievalSources` shows which lanes contributed. Historical 6-signal blend: `0.30 qdrant + 0.20 turbovec + 0.20 rg_lexical + 0.15 ast + 0.10 postgres + 0.05 freshness` (verify in `retrieval/unified-orchestrator.ts` before citing).
- Graphify startup gate: `npm run graphify:validate` (embedding, llama-server `:8090`, Go retrieval `:8100`, TurboVec `:8791` critical; Qdrant/Postgres/Valkey optional).

