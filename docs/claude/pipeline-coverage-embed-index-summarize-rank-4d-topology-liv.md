## Pipeline coverage: embed → index → summarize → rank → 4D topology (live, 2026-10-20)

Read-only counts from `legal-ai-postgres` (`legal_ai_db`) and the service health endpoints. Not a receipt for any gate.

| Stage | Live state | Owner |
|---|---|---|
| Embed (768-d, `embeddinggemma:latest`) | `codebase_chunk_index.content_embedding_768`: 274,428 of 274,465 chunks (2026-11-02; 284,905 rows by 2026-12-10). External docs: 852 of 852 chunks have `content_embedding` | Canonical semantic_768 (see Embedding Dimensions Policy) |
| Index, pgvector | HNSW on `content_embedding` (halfvec 768); the 768 vector column is the canonical dense owner | Postgres is truth |
| Index, TurboVec | `:8791` 128-d 4-bit MRL (`indexed: 274,428` on 2026-11-02; see "Sidecar start and TurboVec variants" for the 768-d variant) | Challenger (`CHALLENGER_ONLY`) |
| Index, Qdrant | `codebase_chunks_768_v2`: 52,816 points, `green`. Mirror is partial versus the Postgres vectors | Rebuildable mirror |
| AST | `atlas_ast_nodes`: 523,271 rows with `source_revision` and `grammar_version`. ast-grep 0.45.3 on PATH; `:8095` reports `ast_grep: true` and `tree_sitter: true` | AST truth (native parser) |
| NLP extraction | `:8095` `status: ok`; `langextract: true` (1.6.0), spaCy and BeautifulSoup loaded | Evidence-only proposals; no identity |
| Summarize | `codebase_chunk_index.summary` non-blank on 40,306 chunks (14.7%) | Summaries are derived, not canonical |
| Embed + summarize together | About 40,269 chunks have both (derived from the 2026-11-02 counts: 274,428 embedded, 234,159 of them unsummarized) | Gap: ranking that uses summaries cannot cover the corpus yet |
| Rank | SearchRuntime owns fusion (not re-verified in this pass) | `SearchRuntime` (single fusion owner) |
| 4D topology | `atlas_topology_index`: 67,189 rows, all four coordinates populated: `x_cosine`, `y_graph`, `z_som`, `w_authority` | Derived projection; cannot create identity |
| "Manifold" | No table named `manifold`. The 4D topology above is the manifold-shaped artifact | — |

**MCP tool calling.** The dense-search tool is `atlas.packet_dense_search`, registered in the TRACE server (`sveltekit-frontend/src/mcp/trace-mcp-server.ts`), which combines a Postgres prefilter with a Qdrant dense rerank. A read-only probe on 2026-10-20 returned TRACE `:8788` health 200 with MCP, Postgres, and Redis healthy; this proves service health only, not that this Atlas tool returns revision-qualified results. The `$app/environment` alias is resolved in `scripts/node-ts-loader.mjs`. `atlas_embedding_tools.ts` uses `qdrant_dense_search`, which is the mirror path, not Postgres. A model calling tools never reaches Postgres or Qdrant directly; it calls the named tool.

**Summary lineage caveat (2026-10-20).** A current read-only count found 40,306 nonblank `codebase_chunk_index.summary` values (newer vector counts are in the table above). `updated_at` is a row-level timestamp and does not prove when or by whom a summary was written. The historical July provenance receipt (`docs/reports/july-summary-provenance-reconciliation-v1.json`, generated 2026-09-25) found July 4 summary-layer rows and July 20–21 packet embedding timestamps, but explicitly did not prove the exact summary writer or embedding input. Treat summaries as derived, revision-sensitive features; do not use them as a corpus-wide rank signal until coverage and provenance are qualified.

**Recommendation for consolidation editing.** Before using summaries to rank or to recommend edits, backfill summaries only for chunks that already have a 768-d embedding, under an explicit write authorization, with pre-image and readback. Rankings that mix summarized and unsummarized chunks will be biased toward the 14.7% that have summaries.

