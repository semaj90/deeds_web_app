# parent-atlas-runtime-ownership-precall

Runtime ownership + pre-call validation roadmap for Parent Atlas. Corrects the Phase 4 MCP audit's static-only status vocabulary, confirms LangGraph (not Mastra) as the current orchestration owner, and lays out the ordered path to one canonical Zod pre-call layer shared by MCP/tRPC/LangGraph/gRPC instead of per-transport schema drift.

## Open item: TurboVec transport owner (2026-12-19)

- Three live transports, no declared canonical owner in `docs/architecture/runtime-ownership-registry.json`:
  - gRPC: `sveltekit-frontend/src/lib/server/grpc/turbovec-cuda-client.ts`
  - HTTP `:8791`: `sveltekit-frontend/src/lib/server/retrieval/search-lanes.ts` and other callers
  - N-API: `sveltekit-frontend/src/lib/server/search/rust-napi-search-backend.ts` → `gpu/turbovec-napi/index.js`
- Status: candidate `NEW_CONFLICT`, unconfirmed. Needs an operator decision on the canonical owner; the other two would become `ADAPTER`/`BACKEND`.
- `retrieval/turbovec-rerank.ts` is `UNCLASSIFIED` in the registry.
- Audit: `node scripts/atlas/audit-runtime-ownership.mjs` from the repo root exits 0, `status: PASS`, and does not mention TurboVec, so it does not close this item.
- No code changed.
