## Sessions 82–84 summary — archived (pointers only)

Verbatim in `docs/archive/claude-md-stale-status-and-bitfrost-audit-2026-10-03.md`. Standing facts: LangGraph is loop controller only (`packages/atlas-core/src/langgraph/{worker,clients}.ts`; no datastore ownership); telemetry in `packages/atlas-core/src/telemetry/acp-mcp-telemetry.ts`; GAN audit orchestrator wired Postgres→validate→Postgres→Redis invalidate→NATS (`atlas_packets.ganValidated/ganValidationError/ganWarnings`); Go retrieval bridge `src/lib/server/retrieval/go-search-bridge.ts` (HTTP `:8100`/`:8096` primary; gRPC `:50055` collides with chr97 — HTTP is sufficient); admin routes `/api/admin/retrieval/{search,clusters,clusters/[id]}`, UI `/command-center/retrieval`.

