# Vitest shards 2-4, 2026-12-25 (guarded run: service addresses pointed at a closed port)

Shard 1 crashed (`ERR_IPC_CHANNEL_CLOSED`) and is not listed. `connection` is a message-text heuristic, not a triage verdict.

| kind | failed | file | first message |
|---|---|---|---|
| other | 44 | `tests/ai-routes-comprehensive.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 27 | `tests/infra-ollama-cache-routes.spec.ts` | TypeError: Cannot read properties of undefined (reading 'user') |
| other | 18 | `tests/reports-embed-chat-routes.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 15 | `tests/routes/codeintel-fix-recommender.test.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 13 | `tests/recommend.spec.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 13 | `tests/yorha-v1-routes.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 11 | `tests/graph-detective-search-routes.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 11 | `tests/rrf-fuse.spec.ts` | AssertionError: expected 'a' to be 'b' // Object.is equality |
| other | 9 | `tests/routes/codeintel-clusters-post.test.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 8 | `tests/routes/ace-wiki-graph-index.test.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 7 | `tests/agents-regen-cli.spec.ts` | AssertionError: expected null not to be null |
| other | 7 | `tests/gemma4-tool-controller.spec.ts` | Error: [vitest] No "validateToolArgsAgainstSchemaV1" export is defined on the "$lib/server/ai/mcp-to |
| other | 6 | `tests/agents-regen-section-builders.spec.ts` | TypeError: Cannot read properties of undefined (reading 'packets') |
| other | 5 | `tests/admin-observability.spec.ts` | AssertionError: expected undefined to be true // Object.is equality |
| other | 5 | `tests/atlas/phase109-stage1-integration.spec.ts` | AssertionError: expected 'FAIL' to be 'PASS' // Object.is equality |
| other | 5 | `tests/hnsw-ef-profiles.spec.ts` | Error: Vector dimension mismatch for semantic_embedding: expected 768, received 384. Ensure embeddin |
| other | 5 | `tests/retrieval-path-wiring.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 5 | `tests/routes/all-routes-page-server.test.ts` | AssertionError: expected [] to have a length of 3 but got +0 |
| other | 5 | `tests/telemetry/dispatcher-telemetry-wrapper.spec.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 5 | `tests/unit/chat-memory.test.ts` | AssertionError: expected [] to have a length of 1 but got +0 |
| other | 4 | `tests/agents-cache-cli.spec.ts` | AssertionError: expected null not to be null |
| other | 4 | `tests/atlas-retrieval-leaf-adapters.spec.ts` | AssertionError: expected "spy" to be called 1 times, but got 0 times |
| other | 4 | `tests/okf-loader.spec.ts` | AssertionError: expected 2 to be 1 // Object.is equality |
| other | 3 | `src/lib/server/atlas/gpu/gpu-residency-budget.test.ts` | AssertionError: expected 'GPU_RESIDENCY_TELEMETRY_UNAVAILABLE' to be 'ALLOW' // Object.is equality |
| other | 3 | `tests/atlas/phase108e-step5-payload-indexes.spec.ts` | AssertionError: expected [Function] to throw an error |
| other | 3 | `tests/contextual-knowledge-web-routes.spec.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 3 | `tests/evidence-detail-route.test.ts` | AssertionError: expected 200 to be 404 // Object.is equality |
| other | 3 | `tests/gpu/tensorrt-integration.spec.ts` | DataCloneError: Cannot transfer object of unsupported type. |
| other | 3 | `tests/routes/auto/api/evidence/upload.test.ts` | AssertionError: expected 500 to be 201 // Object.is equality |
| other | 3 | `tests/telemetry/dispatcher-mcp-tool-integration.spec.ts` | AssertionError: expected 0 to be greater than 0 |
| other | 2 | `src/lib/agent/bounded-tool-caller.spec.ts` | AssertionError: expected undefined to be 'BLOCK' // Object.is equality |
| other | 2 | `src/lib/agent/tools/embedding-trainer.spec.ts` | AssertionError: expected 1 to be close to 0.95, received difference is 0.050000000000000044, but exp |
| other | 2 | `src/lib/agent/tools/label-generator.tool.spec.ts` | AssertionError: expected [ …(3) ] to include 'Too few hard negatives' |
| other | 2 | `src/lib/server/atlas/gpu/vram-cagra-pipeline-fsm-v1.spec.ts` | AssertionError: expected 'FAILED_SAFE_RESTORED' to be 'COMPLETED' // Object.is equality |
| other | 2 | `src/routes/api/cases/[id]/scenes/[sceneKey]/markers/[markerId]/markers.route.spec.ts` | AssertionError: expected 500 to be 200 // Object.is equality |
| other | 2 | `src/routes/api/worker/autotag/trigger/trigger.spec.ts` | AssertionError: expected 500 to be 202 // Object.is equality |
| other | 2 | `tests/agents-smoke-all-cli.spec.ts` | AssertionError: expected 1 to be +0 // Object.is equality |
| other | 2 | `tests/analytics-tags-nlp-prefs-routes.spec.ts` | AssertionError: expected [] to have a length of 2 but got +0 |
| other | 2 | `tests/atlas/identity/feature-document-evidence.test.ts` | TypeError: default.opendirSync is not a function |
| other | 2 | `tests/atlas/identity/feature-evidence-tuples.test.ts` | Error: [vitest] No "readFeatureDocumentManifestFile" export is defined on the "../../../src/lib/serv |
| other | 2 | `tests/atlas/identity/indexed-source-packet.test.ts` | Error: Failed query: select "packet_key", "source_ref", "feature_id", "tree_node_id", "sha256", "met |
| other | 2 | `tests/bitmap-optimization.spec.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 2 | `tests/kag-cluster-source.spec.ts` | AssertionError: expected '#!/usr/bin/env node\r\n/**\r\n * som-…' to match /index\.json/ |
| other | 2 | `tests/karpathy-persistence.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 2 | `tests/mini-active-cache.spec.ts` | AssertionError: expected '#!/usr/bin/env node\r\n/**\r\n * buil…' to match /agents-dag/ |
| other | 2 | `tests/research-pipeline-smoke.spec.ts` | AssertionError: expected [ 'plan', 'merging', 'complete' ] to include 'worker' |
| other | 2 | `tests/rg-cluster-pivot.spec.ts` | AssertionError: expected +0 to be 1 // Object.is equality |
| other | 2 | `tests/routes/auto/api/acp/execute.test.ts` | AssertionError: expected 403 to be 200 // Object.is equality |
| other | 2 | `tests/routes/cases-canvas.test.ts` | AssertionError: expected 500 to be 200 // Object.is equality |
| other | 2 | `tests/runes/svelte5-rune-compliance.test.ts` | AssertionError: rune calls found in plain .ts files: expected [ Array(1) ] to deeply equal [] |
| other | 2 | `tests/unit/context-cache-planner.test.ts` | AssertionError: expected null not to be null |
| other | 1 | `src/lib/server/agentic/opencode-event-logger-v1.spec.ts` | Error: Failed query: insert into "agent_os_events" ("id", "trace_id", "event_type", "source", "title |
| other | 1 | `src/lib/server/ai/gemma-chat-model-literals.guard.spec.ts` | AssertionError: New Gemma chat model literal(s). Resolve the model via llama-server-model-resolver.t |
| other | 1 | `src/lib/server/ai/tool-shim-temporal-closed-loop.spec.ts` | ZodError: [ |
| other | 1 | `src/lib/server/analysis/code-evidence-synthesizer.spec.ts` | Error: WORKSPACE_REVISION_REQUIRED |
| other | 1 | `src/lib/server/analysis/duckdb-registry.test.ts` | TypeError: (0 , profileRegistryRowsWithDuckDb) is not a function |
| other | 1 | `src/lib/server/analysis/k-best-viterbi.spec.ts` | AssertionError: expected [ 'other:r0', 'local-best:r1', …(1) ] to deeply equal [ 'foo:processUser',  |
| other | 1 | `src/lib/server/analysis/source-pos-concept-packet.spec.ts` | Error: WORKSPACE_REVISION_REQUIRED |
| other | 1 | `src/lib/server/atlas/agentic-file-compiler/search-runtime-taxonomy-shadow.spec.ts` | Error: INERT_RETRIEVAL_LANE_RETURNED_CANDIDATES:sparse |
| other | 1 | `src/lib/server/atlas/embedding-384-writers.guard.spec.ts` | AssertionError: expected [ …(4) ] to deeply equal [ …(3) ] |
| other | 1 | `src/lib/server/atlas/retrieval/hamming128-proposal-v1.spec.ts` | AssertionError: expected 'AVX512' to be 'SCALAR' // Object.is equality |
| other | 1 | `src/lib/server/gpu/task-vector-texture-adapter.spec.ts` | TypeError: Invalid input type: expected ArrayBuffer or ArrayBufferView |
| other | 1 | `src/lib/server/ml/phase17-integration.spec.ts` | AssertionError: expected 0.6900000000000001 to be 0.67 // Object.is equality |
| other | 1 | `src/lib/server/queue/task-outbox-confirm-channel-live.spec.ts` | Error: Failed query:  |
| other | 1 | `src/routes/api/ldr/research/research.test.ts` | AssertionError: expected 'parent-atlas-domain-taxonomy-v1' to be 'domain-classifier-v1' // Object.is |
| other | 1 | `src/routes/api/rag/search/server.route.test.ts` | AssertionError: expected 307 to be 200 // Object.is equality |
| other | 1 | `src/routes/api/retrieval/canonical-rerank/server.route.test.ts` | TypeError: Cannot read properties of undefined (reading 'user') |
| other | 1 | `tests/ai-canon-routes.spec.ts` | AssertionError: expected [] to have a length of 5 but got +0 |
| other | 1 | `tests/atlas/identity/feature-doc-ingestion.test.ts` | Error: [vitest] No "readFeatureDocumentManifestFile" export is defined on the "../../../src/lib/serv |
| other | 1 | `tests/atlas/qdrant-768-reconciliation-audit.spec.ts` | AssertionError: expected '\n    SELECT id::text AS id, qdrant_i…' to contain 'WHERE content_embeddin |
| other | 1 | `tests/atlas/retrieve-evidence-service.test.ts` | AssertionError: expected { candidateId: 'chunk-1', …(6) } to match object { packetKey: 'chunk-1', …( |
| other | 1 | `tests/cache-recommendations-ml-sys-routes.spec.ts` | AssertionError: expected null to be truthy |
| other | 1 | `tests/cases-sub-routes.spec.ts` | AssertionError: expected 500 to be 200 // Object.is equality |
| other | 1 | `tests/codebase-index-postgres-fallback.spec.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 1 | `tests/evidence-workflow-integration.test.ts` | AssertionError: expected 'minio_storage' to be 'idle' // Object.is equality |
| other | 1 | `tests/kv-context-controller.spec.ts` | AssertionError: expected 'object' to be 'number' // Object.is equality |
| other | 1 | `tests/opencode-mcp-config.spec.ts` | AssertionError: expected { type: 'remote', …(3) } to match object { type: 'remote', …(2) } |
| other | 1 | `tests/pass-fabric-proof-route.spec.ts` | AssertionError: expected 'proven' to be 'wired' // Object.is equality |
| other | 1 | `tests/rg-atlas.spec.ts` | AssertionError: expected 1 to be greater than 1 |
| other | 1 | `tests/routes/auto/api/health.test.ts` | AssertionError: expected false to be true // Object.is equality |
| other | 1 | `tests/routes/auto/evidence.test.ts` | AssertionError: expected [ 200, 400, 401, 403, 404, 405, …(3) ] to include 307 |
| other | 1 | `tests/trace-memory-gain.spec.ts` | Error: [llm-runtime-contract] ROTORQUANT_MODEL_PATH is required (deprecated alias: TURBO_MODEL_PATH) |
| other | 1 | `tests/unit/ensure-dev-runtime.test.ts` | AssertionError: expected 1 to be +0 // Object.is equality |
| other | 0 | `src/lib/ai/gemma4-rmsnorm-oracle-v1.test.ts` | The URL must be of scheme file |
| other | 0 | `src/lib/ai/gemma4-wgsl-kernel-oracle-v1.test.ts` | The URL must be of scheme file |
| other | 0 | `src/lib/server/atlas/agentic/agent-execution-spine-v1.spec.ts` | FEATURE_ROW_IDENTITY_REVISION_MISMATCH:0:representationBindings |
| other | 0 | `src/lib/server/evidence/canary-live-outbox-qdrant-e2e.spec.ts` |  |
| other | 0 | `src/routes/(app)/admin/atlas/governance-page-server.spec.ts` | The URL must be of scheme file |
| other | 0 | `src/routes/api/cases/[id]/scenes/[sceneId]/assets/sog/sog-pg18.integration.spec.ts` |  |
| other | 0 | `src/routes/api/cases/[id]/scenes/[sceneId]/revisions/revisions.pg18.integration.spec.ts` |  |
| mixed | 13 | `tests/autoencoder-encoded64.spec.ts` | Error: AUTOENCODER_CHECKPOINT_NOT_ADMITTED: no immutable checkpoint descriptor and retrieval qualifi |
| connection | 10 | `tests/agent-memory-schema-matching.spec.ts` | NOAUTH Authentication required. Error: connect ECONNREFUSED 127.0.0.1:9 |
| connection | 3 | `src/lib/server/retrieval/__tests__/live-retrieve-bm25-fts.test.ts` | Error: connect ECONNREFUSED 127.0.0.1:9 |
| connection | 1 | `src/lib/server/atlas/graph/pagerank-parity.spec.ts` | Error: Command failed: node C:\Users\james\Videos\deeds-web-app\scripts\atlas\compute-pagerank-neo4j |
| connection | 1 | `src/lib/server/ldr/ldr-orchestrator.spec.ts` | AssertionError: expected '\n\n[Error: fetch failed]' to be 'Error: fetch failed' // Object.is equali |
