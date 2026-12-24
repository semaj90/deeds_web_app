# REL-01A8 — Independent Source-Span/Revision Validation

**Read-only.** Zero Postgres/Qdrant/Neo4j/Valkey writes. Generated: 2026-12-24T22:02:30.010Z
Repository HEAD: `f6a72624bba34cfe2d9da36bd889b535b32406fc`
Input receipt workspace revision: `sha256:cc11863abedab66c0bedae960039c5df23457020cb80d9419607704d288f582e`

## Status: **ALL_SOURCE_REVISIONS_CURRENT**

Next gate: `HUMAN_REVIEW_AND_GROUNDED_SEMANTIC_VALIDATION_BEFORE_REL_01B`

## Per-source revision check (6 sources, 289 candidates)

| Source | Verdict | Candidates | Claimed revision | Live revision |
|---|---|---|---|---|
| `sveltekit-frontend/src/lib/server/ai/langgraph-research.ts` | SOURCE_REVISION_CURRENT | 54 | `sha256:73299f8bc02d95075697fb9df5f4faf56eac2ce97c4adb38de993e2c621f4b1a` | `sha256:73299f8bc02d95075697fb9df5f4faf56eac2ce97c4adb38de993e2c621f4b1a` |
| `sveltekit-frontend/src/lib/server/retrieval/cross-encoder-reranker.ts` | SOURCE_REVISION_CURRENT | 52 | `sha256:642aefad40d76229964af139845601ed72e88ff26682d5cbbb97c0dfee44b404` | `sha256:642aefad40d76229964af139845601ed72e88ff26682d5cbbb97c0dfee44b404` |
| `sveltekit-frontend/src/lib/server/ai/langgraph-dag.ts` | SOURCE_REVISION_CURRENT | 43 | `sha256:1840825b32ee43669794fb4f8647ca6468e2033304d39a3019a224b7dc49f215` | `sha256:1840825b32ee43669794fb4f8647ca6468e2033304d39a3019a224b7dc49f215` |
| `sveltekit-frontend/src/lib/server/retrieval/langextract-reranker.ts` | SOURCE_REVISION_CURRENT | 51 | `sha256:e2421bd70077b7b52c75d3a7ff706eec5227c3a2cd0719a34cd386ca2e4e6ada` | `sha256:e2421bd70077b7b52c75d3a7ff706eec5227c3a2cd0719a34cd386ca2e4e6ada` |
| `sveltekit-frontend/src/lib/server/ai/langgraph-client.ts` | SOURCE_REVISION_CURRENT | 53 | `sha256:3688b09229e0d996127e0f1a99ac58001c43ff1a2adcacbd5332911eab46b449` | `sha256:3688b09229e0d996127e0f1a99ac58001c43ff1a2adcacbd5332911eab46b449` |
| `sveltekit-frontend/src/lib/server/ai/trace-reranker.ts` | SOURCE_REVISION_CURRENT | 36 | `sha256:7b66d055795759d206838ab1ba320296099edf0ee09b354cf365f550a90964f3` | `sha256:7b66d055795759d206838ab1ba320296099edf0ee09b354cf365f550a90964f3` |

## Span verdict counts

- `NO_SPAN_CLAIMED`: 268
- `SPAN_IN_BOUNDS`: 21

## Source revision verdict counts

- `SOURCE_REVISION_CURRENT`: 6
