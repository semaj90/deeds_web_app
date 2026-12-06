# Parent Atlas: Completion Status & Next Steps

**Status date:** 2026-12-05
**Overall:** **Package contracts and adapters exist; the package retrieval facade is not production-ready.** It must not be treated as a second production fusion owner or as proof that the current SvelteKit SearchRuntime → ACE path is complete.

## Status vocabulary

- **CREATED** — a contract or implementation exists.
- **WIRED** — a caller invokes it in the intended path.
- **PROVEN** — a scoped test or independently read-back receipt supports the claim.
- **DONE** — the applicable live, authorization, and acceptance gates have passed.

A package-level implementation or fixture test does not establish live service integration.

## Current package status

| Area | Current finding | Status |
| --- | --- | --- |
| `@deeds/parent-atlas-core` | Retrieval, policy, context, packet, and provenance contracts exist under `packages/parent-atlas-core/src`. Their existence does not prove that production callers use these contracts. | CREATED |
| PostgreSQL lexical retrieval | The facade calls `searchPostgresBM25`, a deprecated compatibility wrapper over PostgreSQL full-text search using `ts_rank_cd`. This is not BM25. Name and report this lane as PostgreSQL FTS unless an actual BM25 implementation is selected and verified. | WIRED in package facade; terminology mismatch |
| Qdrant adapter | The adapter exists, but the facade currently sets Qdrant candidates to an empty array and leaves query embedding/search as a TODO. | CREATED; NOT WIRED in facade |
| Identity resolution | Candidate deduplication exists before RRF. `validatePacketLineage` still has a TODO for its PostgreSQL check, so canonical lineage is not proven by that function. | Partial WIRED; lineage NOT PROVEN |
| RRF | The package facade invokes RRF. The current facade then labels every result `retrievedVia: 'bm25'` and copies the fused RRF score into semantic, BM25, topology, and XGBoost score fields. Those fields do not represent observed lane scores and must not be consumed as such. | WIRED; output provenance invalid |
| Graph expansion and reranking | Graph expansion and XGBoost/CrossEncoder stages are placeholders in the facade. | NOT WIRED |
| Source validation | The facade checks for a nonempty `source_ref`; it does not establish a current source binding, source/workspace revision, byte span, or independent canonical readback. | Shallow check only |
| Context assembly | Package ACE/RLM assembly returns placeholder context objects. It is not the production ContextManifest admission and canonicalization path. | Placeholder |
| Health | Facade health returns `true` without probing its dependencies. | Placeholder |
| HTTP client | Search and health HTTP client methods exist, but this pass found no matching Parent Atlas service application or SvelteKit caller for these package methods. | CREATED; endpoint integration NOT PROVEN |
| gRPC client | A client implementation exists. The repository contains a mock-transport test; this is not proof of a live gRPC server or interoperability. | CREATED; fixture-only evidence |
| MCP client | A client implementation exists. No live Parent Atlas package service/tool registration was established in this review. | CREATED; live integration NOT PROVEN |
| A2A client | Discovery/task client code exists. No matching production A2A server endpoint was established in this review. | CREATED; live integration NOT PROVEN |
| ACP runtime and service app | The old plan’s `packages/acp-runtime/` and `apps/parent-atlas-service/` targets were not present in the inspected repository paths. | NOT FOUND in inspected paths |
| SvelteKit integration | No caller of this package facade/client was found under `sveltekit-frontend/src`. The app has separate retrieval and ACE owners. | NOT WIRED to this package |
| Architecture ownership | The current app architecture assigns cross-lane normalization and fusion to SearchRuntime. This package’s separate RRF facade must not become a competing production fusion owner. | Existing boundary |

## Corrected architecture

Keep the current ownership chain:

```text
PostgreSQL canonical identity and source bindings
  → existing retrieval executors (FTS, qualified dense, structural)
  → SearchRuntime (normalization, deduplication, single fusion owner)
  → source/revision/evidence admission
  → ACE ContextManifest and bounded synthesis
```

PostgreSQL remains canonical for identity and provenance. Qdrant, graph, and numerical results are derived retrieval inputs. A lane may contribute only its actual qualified result and score; unavailable or unqueried lanes remain explicitly unavailable/null.

The package facade is currently a prototype/alternate implementation. Reconcile it with the existing SearchRuntime and ACE owners before connecting it to application routes. Do not create another service, RRF owner, registry, or canonical writer to make the old plan appear complete.

## Remaining gates, in order

1. **Choose the package’s role.** Either retire it from the production path or adapt it as a thin client/contract package over the existing SearchRuntime owner. Do not expose the current facade as a production retrieval API.
2. **Correct score and lane provenance.** Remove fabricated per-lane values; preserve each executor’s observed score and availability state, with explicit lane identity.
3. **Qualify retrieval inputs.** Connect only existing embedding and Qdrant owners with compatible representation, model, query-recipe, source, and workspace revisions. Keep model families isolated.
4. **Complete canonical identity validation.** Replace the lineage placeholder with the existing source-binding/readback owner; reject stale, ambiguous, or unbound candidates.
5. **Use the production evidence path.** Require exact source references, revisions, byte spans, and content checksums, then route through the existing ACE ContextManifest admission and bridge.
6. **Prove actual callers and transports.** Identify an authenticated application caller and a real endpoint before claiming HTTP, gRPC, MCP, or A2A service integration.
7. **Run scoped regressions and a bounded live replay.** Record fixture tests separately from service tests, and capture identity/revision readback and final ContextManifest evidence.
8. **Update task ledgers only from receipts.** Do not mark package or end-to-end work DONE from source inspection, generated plans, or mock tests.

The old roadmap’s proposed nine-stage facade, new service application, and direct route replacement are not accepted completion criteria for the current architecture.

## Evidence reviewed

- `packages/parent-atlas-runtime/src/facade/retrieval-facade.ts`
- `packages/parent-atlas-runtime/src/adapters/postgres-bm25.adapter.ts`
- `packages/parent-atlas-runtime/src/adapters/postgres-fts.adapter.ts`
- `packages/parent-atlas-runtime/src/adapters/qdrant-recall.adapter.ts`
- `packages/parent-atlas-runtime/src/adapters/identity-resolver.ts`
- `packages/parent-atlas-client/src/http/client.ts`
- `packages/parent-atlas-client/src/grpc/client.ts`
- `packages/parent-atlas-client/src/mcp/client.ts`
- `packages/parent-atlas-client/src/a2a/client.ts`
- Existing app owners include `sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts` and the ACE ContextManifest bridges under `sveltekit-frontend/src/lib/server/atlas/context/`.

**Verification in this update:** read-only source and path inspection only. No tests were run; no database, service, GPU, cache, or network execution was performed. This report does not establish live readiness.