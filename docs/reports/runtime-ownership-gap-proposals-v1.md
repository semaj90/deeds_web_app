# Runtime ownership gap proposals (P2)
**Status**: PROPOSAL_ONLY | **Registry edited**: no | **Generator**: `scripts/atlas/runtime-ownership-gap-proposals-v1.mjs`

## TL;DR
Owner proposals for the 11 pipeline stages missing from `docs/architecture/runtime-ownership-registry.json`: 6 with one clear owner, 1 already covered by an existing capability, 4 needing an operator decision. Adding any of them to the registry is your call.

| Stage | Verdict | Proposed owner | Note |
|---|---|---|---|
| kmeans_som_clustering | UNRESOLVED | `python/atlas_compute/cluster_softmax.py` | Recommendation: split into kmeans_clustering (one executor: cuVS run_cuvs_soft_kmeans, proposable owner) and som_routing (no owner yet). A 2026-12-10 multiline search for UPDATE ... SET som_* found at least 20 writer scripts under scripts/atlas (search hit its time limit, so the count is a floor), including Qdrant-sourced and heuristic backfills (phase-1b-sync-som-from-qdrant, phase-1b-som-backfill-heuristic). SOM stays routing-only; name a single SOM writer before registering it. |
| recommendations | PROPOSED_OWNER | `sveltekit-frontend/src/lib/server/atlas/recommendations/contextual-candidate-ranker-v1.ts` | One ranker plus its evidence bundle. Low-rank sampling inside the bundle stays challenger evidence. |
| fsm_hmm_mapping | UNRESOLVED | `scripts/atlas/runtime-mcp-tool-selector.mjs` | Recommendation: owner = scripts/atlas/runtime-mcp-tool-selector.mjs, loaded at runtime by src/mcp/server.ts and routes/api/acp/tools. Finding: routes/api/tools/search imports selectTool from hmm-tool-selector.ts, so the HMM selector that CLAUDE.md calls CHALLENGER_ONLY (DEFER-VIBRETI-01) is also served by a live route: a second tool-selection path. Decide whether that route is demo-only or must route through the canonical selector. XState machines are UI orchestration, not this stage. |
| couchdb_storage | PROPOSED_OWNER | `sveltekit-frontend/src/lib/server/config/couchdb-config.ts` | Recommendation: register couchdb_storage as an optional, non-authoritative store whose owner is the config resolver resolveCouchDbConfigV1 (couchdb-config.ts); CouchDB is never the registry or truth (CLAUDE.md storage decision tree). 2026-12-10 count: 30 non-test files in sveltekit-frontend/src touch CouchDB (COUCHDB_URL, :5984 or the config module) but only 14 import the resolver, so about 16 build their own connection: consolidation candidates. CouchDB 3.3.3 is live on :5984. |
| openai_facade | PROPOSED_OWNER | `sveltekit-frontend/src/lib/server/ai/openai-facade.ts` | One route and one implementation, documented in CLAUDE.md "OpenAI-Compatible v1 Facade". |
| materializer | UNRESOLVED | - | Two different jobs that share the export name materializePacket: ace-materializer projects validated packets to Qdrant/Redis mirrors; packet-materializer-pipeline is the Postgres-first truth flow (write, invalidate, emit). Neither has a runtime caller (tests and audit scripts only; audit-dormant-writer-admission-v1.mjs lists the ACP one as dormant). Recommendation: two capabilities (mirror projection vs truth-flow writer); register neither as owner until a caller is admitted. |
| indexing | PROPOSED_OWNER | `scripts/atlas/build-eg2-index-batch-v1.mts` | Analyzed 2026-12-10 from docs/reports/semantic-768-writer-ownership-followup-20261003.json (18 writers, verdict OWNER_NOT_PROVEN; it predates the EG2 decision). Per surface: (1) EG2 target table codebase_chunk_eg2_embeddings has exactly one grant-guarded writer, build-eg2-index-batch-v1.mts: propose it as CANONICAL_OWNER for the EG2 representation; it never writes content_embedding_768. (2) EG1 content_embedding_768: 2 writers (1 guarded 15-row lineage backfill, 1 unguarded); frozen legacy, no promotion. (3) Legacy content_embedding (halfvec): 4 writers, 3 unguarded; historical. (4) atlas_packets.embedding: 11 unguarded writers, but that column is legacy and not the embedding source (CLAUDE.md schema split); classify all 11 COMPATIBILITY/DEAD in one sweep, never as owners. mirror-qdrant-to-postgres.ts writes Postgres FROM the Qdrant mirror (reverse truth direction), has no dry-run or apply flag, and no npm/task invoker: DEAD, archive candidate, must not be run. |
| concat_synthesis | COVERED_BY_EXISTING | `sveltekit-frontend/src/lib/server/features/ai/ace/context-assembler.ts` | Concatenation is ace_context_assembler (context-assembler.ts); answer synthesis is the facade calling llama-server :8090. Finding: a second exported assembleACEContext exists in wiki/encyclopedia.ts with a different signature. |
| qlora_training | UNRESOLVED | - | Training is not authorized (plan rules). No trainer owner should be named until a training-artifact registry is approved. Checked 2026-12-10: the 2026-12-07 change (0ed0713fafc) CLOSED the routes rather than opening training. Every durable-write/export surface returns 409/503 QLORA_PERSISTED_VALIDATION_RECEIPT_REQUIRED with writesPerformed:false. The gate is a hard-coded `hasPersistedValidationReceiptOwnerV1() { return false }`, duplicated in the analytics route and rabbitmq-manager-fixed.ts; the missing piece is one immutable validation-receipt reader, which would replace both copies. |
| gan_validation | PROPOSED_OWNER | `packages/atlas-core/src/validation/gan-audit-integration.ts` | CLAUDE.md names the GAN audit orchestrator (Postgres -> validate -> Postgres -> Redis invalidate -> NATS). The hooks are advisory and never authorize. |
| golden_labels_eval | PROPOSED_OWNER | `python/atlas_graph_runtime/golden_label_workbench_v1.py` | One workbench; P7 fixes its queue floor and synthetic-key fallback before it can be promoted. |

## Candidate evidence
| Stage | File | Class | Token | Exists | Importers | Tests | Last commit |
|---|---|---|---|---|---|---|---|
| kmeans_som_clustering | `python/atlas_compute/cluster_softmax.py` (run_cuvs_soft_kmeans) | CANONICAL_OWNER | `run_cuvs_soft_kmeans` | yes | 7 | 1 | 2026-10-03 |
| kmeans_som_clustering | `python/atlas_compute/som.py` (SomReceipt) | BACKEND | `SomReceipt` | yes | 2 | 0 | 2026-10-26 |
| kmeans_som_clustering | `python/atlas_compute/gpu_mini_fabric/atlas_som_lite_v1.py` | EXPERIMENT | `atlas_som_lite_v1` | yes | 2 | 1 | 2026-09-15 |
| recommendations | `sveltekit-frontend/src/lib/server/atlas/recommendations/contextual-candidate-ranker-v1.ts` (recommendContextualCandidatesV1) | CANONICAL_OWNER | `recommendContextualCandidatesV1` | yes | 2 | 1 | 2026-10-16 |
| recommendations | `sveltekit-frontend/src/lib/server/atlas/recommendations/recommendation-evidence-bundle-v1.ts` | BACKEND | `recommendation-evidence-bundle-v1` | yes | 4 | 5 | 2026-11-07 |
| fsm_hmm_mapping | `sveltekit-frontend/src/lib/server/analysis/k-best-viterbi.ts` | OPTIONAL_CHALLENGER | `k-best-viterbi` | yes | 4 | 2 | 2026-08-16 |
| fsm_hmm_mapping | `sveltekit-frontend/src/lib/server/retrieval/hmm-tool-selector.ts` | OPTIONAL_CHALLENGER | `hmm-tool-selector` | yes | 5 | 4 | 2026-10-13 |
| fsm_hmm_mapping | `sveltekit-frontend/src/lib/server/retrieval/mcp-tool-viterbi-bridge-v1.ts` | OPTIONAL_CHALLENGER | `mcp-tool-viterbi-bridge-v1` | yes | 6 | 2 | 2026-09-02 |
| fsm_hmm_mapping | `scripts/atlas/runtime-mcp-tool-selector.mjs` | CANONICAL_OWNER | `runtime-mcp-tool-selector` | yes | 6 | 1 | 2026-11-01 |
| couchdb_storage | `sveltekit-frontend/src/lib/server/config/couchdb-config.ts` (resolveCouchDbConfigV1) | CANONICAL_OWNER | `resolveCouchDbConfigV1` | yes | 17 | 3 | 2026-10-24 |
| couchdb_storage | `sveltekit-frontend/src/lib/server/agents/regen/writers/couchdb-writer.ts` | ADAPTER | `couchdb-writer` | yes | 5 | 1 | 2026-10-28 |
| couchdb_storage | `sveltekit-frontend/src/lib/server/graph/couchdb-pagerank.ts` | ADAPTER | `couchdb-pagerank` | yes | 11 | 1 | 2026-04-24 |
| openai_facade | `sveltekit-frontend/src/lib/server/ai/openai-facade.ts` (runChatCompletion) | CANONICAL_OWNER | `runChatCompletion` | yes | 6 | 1 | 2026-10-19 |
| openai_facade | `sveltekit-frontend/src/routes/api/v1/chat/completions/+server.ts` (POST) | ADAPTER | `api/v1/chat/completions` | yes | 12 | 3 | 2026-07-28 |
| materializer | `sveltekit-frontend/src/lib/server/ace/ace-materializer.ts` (materializePacket) | EXPERIMENT | `ace/ace-materializer` | yes | 5 | 0 | 2026-09-13 |
| materializer | `sveltekit-frontend/src/lib/server/acp/packet-materializer-pipeline.ts` (materializePacket) | EXPERIMENT | `acp/packet-materializer-pipeline` | yes | 7 | 0 | 2026-09-15 |
| indexing | `scripts/atlas/build-eg2-index-batch-v1.mts` | CANONICAL_OWNER | `build-eg2-index-batch-v1` | yes | 7 | 1 | 2026-12-07 |
| indexing | `sveltekit-frontend/src/routes/api/codebase-index/index-stream/+server.ts` (POST) | COMPATIBILITY | `api/codebase-index/index-stream` | yes | 13 | 1 | 2026-10-21 |
| indexing | `scripts/atlas/index-full-repo-for-search.mjs` | COMPATIBILITY | `index-full-repo-for-search` | yes | 6 | 3 | 2026-12-09 |
| indexing | `sveltekit-frontend/scripts/batch-upsert-codeintel.mjs` | COMPATIBILITY | `batch-upsert-codeintel` | yes | 2 | 0 | 2026-04-23 |
| indexing | `sveltekit-frontend/scripts/mirror-qdrant-to-postgres.ts` | DEAD | `mirror-qdrant-to-postgres` | yes | 3 | 0 | 2026-08-04 |
| concat_synthesis | `sveltekit-frontend/src/lib/server/features/ai/ace/context-assembler.ts` (assembleACEContext) | CANONICAL_OWNER | `ace/context-assembler` | yes | 76 | 21 | 2026-12-06 |
| concat_synthesis | `sveltekit-frontend/src/lib/server/wiki/encyclopedia.ts` (assembleACEContext) | COMPATIBILITY | `wiki/encyclopedia` | yes | 7 | 0 | 2026-05-12 |
| qlora_training | `python/parent_atlas_learning/task_prefill_ace_qlora_packet_v1.py` | EXPERIMENT | `task_prefill_ace_qlora_packet_v1` | yes | 4 | 1 | 2026-12-02 |
| qlora_training | `python/atlas_corpus_lib/atlas_corpus_lib/schema_validator_qlora.py` | EXPERIMENT | `schema_validator_qlora` | yes | 3 | 0 | 2026-10-26 |
| qlora_training | `sveltekit-frontend/src/routes/api/qlora/generate/+server.ts` (GET) | COMPATIBILITY | `api/qlora/generate` | yes | 7 | 0 | 2026-12-07 |
| qlora_training | `sveltekit-frontend/src/routes/api/admin/qlora/+server.ts` (POST) | COMPATIBILITY | `api/admin/qlora` | yes | 11 | 0 | 2026-12-07 |
| qlora_training | `sveltekit-frontend/src/routes/api/analytics/qlora-dataset/+server.ts` (POST) | EXPERIMENT | `api/analytics/qlora-dataset` | yes | 9 | 2 | 2026-12-06 |
| qlora_training | `sveltekit-frontend/src/lib/server/queue/rabbitmq-manager-fixed.ts` (hasPersistedValidationReceiptOwnerV1) | EXPERIMENT | `hasPersistedValidationReceiptOwnerV1` | yes | 2 | 0 | 2026-12-06 |
| gan_validation | `packages/atlas-core/src/validation/gan-audit-integration.ts` | CANONICAL_OWNER | `gan-audit-integration` | yes | 8 | 1 | 2026-09-26 |
| gan_validation | `packages/atlas-core/src/validation/gan-deep-audit.ts` | BACKEND | `gan-deep-audit` | yes | 5 | 1 | 2026-08-23 |
| gan_validation | `scripts/atlas/gan-validation-hook.mjs` | ADAPTER | `gan-validation-hook` | yes | 5 | 2 | 2026-12-10 |
| golden_labels_eval | `python/atlas_graph_runtime/golden_label_workbench_v1.py` | CANONICAL_OWNER | `golden_label_workbench_v1` | yes | 3 | 1 | 2026-12-03 |
| golden_labels_eval | `scripts/atlas/build-golden-label-proposals-v1.mjs` | ADAPTER | `build-golden-label-proposals-v1` | yes | 1 | 0 | 2026-11-24 |

Importers and tests count non-test and test files that mention the search token (export name, route path, or module stem). A mention is not proof of a live call.
