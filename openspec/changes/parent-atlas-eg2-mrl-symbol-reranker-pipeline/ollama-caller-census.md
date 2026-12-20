# Ollama embedding caller census (OLLAMA-RETIRE-01)

Static text and import-graph scan of `sveltekit-frontend/src`, tests excluded. "Reachable" means an import chain from a route, hook or MCP entry exists. It does not prove the line runs. "Writes" means the file also contains an insert/update/upsert, not that the vector is what gets written. Calls built from other URL variable shapes can be missed.

- Files with a call line: 99. Reachable: 82. Not reachable: 17.
- Reachable direct callers: 28 in files that write, 47 in files that do not.
- Reachable callers that go through `/api/embed`: 7.

## Shared helpers (number of reachable files that import each)

| Helper | Importers |
|---|---|
| `lib/server/embedding/embed.ts` | 8 |
| `lib/server/grpc/embedding-client.ts` | 99 |
| `lib/server/ollama.js` | 129 |
| `lib/server/ollama.ts` | 1 |
| `lib/server/embedding/ollama-embed.ts` | 0 |
| `lib/server/embedding/canonical-embed.ts` | 11 |
| `lib/server/retrieval/embedding-service.ts` | 6 |
| `lib/server/embeddings/ollama.ts` | 0 |
| `lib/server/atlas/docs/semantic-768-client.ts` | 0 |

## Call sites

| File | Lines | Kind | Writes | Reached from |
|---|---|---|---|---|
| `hooks.server.ts` | 621 | direct | no | `hooks.server.ts` |
| `lib/ai/ollama-config.ts` | 32 | direct | no | `routes/(app)/admin/ai-dashboard/operator/+page.svelte` |
| `lib/components/evidence/CaseEvidenceOrganizer.svelte` | 258 | direct | no | `routes/(app)/cases/[id]/+page.svelte` |
| `lib/gpu/gpu-embedding-bridge.ts` | 134 | direct | no | `routes/api/gpu/compute/+server.ts` |
| `lib/server/ace/ace-agent.ts` | 47,260 | via /api/embed | no | `routes/api/ace/agent/+server.ts` |
| `lib/server/ace/ace-error-kag.ts` | 128 | via /api/embed | yes | `routes/api/ace/error-kag/+server.ts` |
| `lib/server/ace/auto-tagger.ts` | 46 | via /api/embed | no | `mcp/server.ts` |
| `lib/server/ace/chat-memory.ts` | 301 | via /api/embed | no | `routes/api/chat/memory/backfill/+server.ts` |
| `lib/server/adapters/service-integrations.ts` | 139,176,622 | direct | yes | `routes/api/health/services/+server.ts` |
| `lib/server/ai/langgraph-research.ts` | 297 | direct | no | `mcp/server.ts` |
| `lib/server/ai/multimodal-fusion.ts` | 101 | direct | no | `routes/api/persons-of-interest/[id]/photos/+server.ts` |
| `lib/server/ai/ollama-client.ts` | 138 | direct | no | `routes/api/case-theory/+server.ts` |
| `lib/server/ai/onnx-server.ts` | 361 | direct | no | `routes/api/embed/+server.ts` |
| `lib/server/ai/prompt-router.ts` | 30,51 | direct | no | none found |
| `lib/server/ai/scenario-cache.ts` | 168 | direct | yes | `routes/api/ai/scenario/+server.ts` |
| `lib/server/ai/tool-dispatcher.ts` | 39 | direct | no | `routes/api/ai/chat/stream/+server.ts` |
| `lib/server/atlas/docs/semantic-768-client.ts` | 28 | direct | no | none found |
| `lib/server/atlas/embedding/document-embedding-executor-v1.ts` | 142 | direct | no | none found |
| `lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.ts` | 154 | direct | no | `routes/api/ace/ask/+server.ts` |
| `lib/server/atlas/embedding/ollama-embedding-runtime-v1.ts` | 27 | direct | no | none found |
| `lib/server/audit/gemma-tool-router.ts` | 288 | direct | no | `routes/api/audit/planner/+server.ts` |
| `lib/server/cache/cluster-summary-forest.ts` | 95 | direct | no | none found |
| `lib/server/cache/code-llm-index.ts` | 483 | direct | yes | `mcp/server.ts` |
| `lib/server/cache/semantic-cache.ts` | 203 | via /api/embed | yes | `routes/api/ai/chat/stream/+server.ts` |
| `lib/server/config/ollama.ts` | 42 | direct | no | none found |
| `lib/server/embedding/canonical-embed.ts` | 199 | direct | no | `routes/(app)/admin/knowledge-search/+page.server.ts` |
| `lib/server/embedding/embedding-backend-resolution.ts` | 169 | direct | no | `routes/api/embed/+server.ts` |
| `lib/server/embedding/embedding-contract.ts` | 72 | direct | no | `mcp/atlas_embedding_tools.ts` |
| `lib/server/embedding/embedding-provider-executor-v1.ts` | 56 | direct | no | `routes/api/retrieval/dual-lane/+server.ts` |
| `lib/server/embedding/ollama-embed.ts` | 150,159 | direct | no | none found |
| `lib/server/embeddings/ollama.ts` | 38 | direct | no | none found |
| `lib/server/embeddings/representation-contract-validator.ts` | 106 | direct | no | none found |
| `lib/server/error-brain/knowledge-base.ts` | 134 | direct | yes | none found |
| `lib/server/evidence/video/vision-service.ts` | 270 | direct | yes | `hooks.server.ts` |
| `lib/server/features/ai/ace/context-assembler.ts` | 5383,5542 | direct | yes | `mcp/server.ts` |
| `lib/server/features/ai/ace/error-kag-writer.ts` | 86 | direct | yes | `routes/api/v1/agentic/tool-loop/+server.ts` |
| `lib/server/features/cases/external-research-agent.ts` | 96 | direct | yes | `routes/api/research/external-deep/+server.ts` |
| `lib/server/features/feature-map-store.ts` | 60 | direct | yes | none found |
| `lib/server/features/observability/search-analytics.ts` | 624 | direct | yes | `routes/api/agents/chat/+server.ts` |
| `lib/server/ff1/agent/gemma4-repair-planner.ts` | 62 | direct | no | none found |
| `lib/server/ff1/agent/tool-registry.ts` | 64 | direct | no | none found |
| `lib/server/gpu/mapreduce-worker.mjs` | 37 | direct | yes | none found |
| `lib/server/grpc/embedding-client.ts` | 528,615,616 | direct | no | `mcp/new_tools.ts` |
| `lib/server/indexer/gpu-karpathy-tagger.ts` | 72 | direct | no | `routes/api/codebase-index/index-stream/+server.ts` |
| `lib/server/indexer/karpathy-search-loop.ts` | 116 | direct | yes | none found |
| `lib/server/memory/claude-mem-ingest.ts` | 48 | direct | yes | `routes/api/internal/index-memory/+server.ts` |
| `lib/server/rag/uiComplianceRag.ts` | 8 | direct | no | none found |
| `lib/server/representations/representation-registry-service.ts` | 157 | direct | yes | `mcp/new_tools.ts` |
| `lib/server/retrieval/auto-backfill.ts` | 88 | direct | yes | `routes/api/knowledge/backfill/+server.ts` |
| `lib/server/retrieval/embedding-models.ts` | 46,274 | direct | no | `routes/api/embedding-lanes/test/+server.ts` |
| `lib/server/retrieval/embedding-service.ts` | 373 | direct | no | `mcp/trace-mcp-server.ts` |
| `lib/server/retrieval/go-retrieval-facade.ts` | 500 | via /api/embed | no | `routes/api/retrieval/go/+server.ts` |
| `lib/server/services/error-analysis/OllamaService.ts` | 134 | direct | no | `routes/api/acp/execute/+server.ts` |
| `lib/server/services/knowledge-search/KnowledgeIndexer.ts` | 207 | direct | no | none found |
| `lib/server/streaming/chunked-response.ts` | 233 | direct | no | `routes/api/stream/+server.ts` |
| `lib/server/tools/handlers/chunkEmbed.ts` | 94 | direct | yes | `routes/api/tools/execute/+server.ts` |
| `lib/server/tools/handlers/kbSearch.ts` | 23 | direct | no | `routes/api/tools/execute/+server.ts` |
| `lib/server/unified/legal-ai-service.ts` | 152 | direct | yes | `routes/(app)/command-center/+page.server.ts` |
| `lib/server/vector/image-search.ts` | 74 | direct | no | `mcp/trace-mcp-server.ts` |
| `lib/server/workers/audio-processor.ts` | 366,533 | direct | yes | `hooks.server.ts` |
| `lib/server/workers/document-embed-consumer.ts` | 95 | direct | yes | `hooks.server.ts` |
| `lib/utils/ollama.ts` | 57 | direct | no | `routes/(app)/admin/ai-dashboard/operator/+page.svelte` |
| `mcp/bifrost_tools.ts` | 52 | direct | no | `mcp/bifrost_tools.ts` |
| `mcp/server.ts` | 2768 | direct | no | `mcp/server.ts` |
| `mcp/tools/legal-skills.tool.ts` | 611,712 | via /api/embed | no | `mcp/tools/legal-skills.tool.ts` |
| `routes/api/ace/health/+server.ts` | 80 | direct | no | `routes/api/ace/health/+server.ts` |
| `routes/api/admin/agent/fix/+server.ts` | 28 | direct | no | `routes/api/admin/agent/fix/+server.ts` |
| `routes/api/admin/atlas/cluster-search/+server.ts` | 17 | direct | no | `routes/api/admin/atlas/cluster-search/+server.ts` |
| `routes/api/admin/atlas/turbovec-prefilter/+server.ts` | 34 | direct | no | `routes/api/admin/atlas/turbovec-prefilter/+server.ts` |
| `routes/api/admin/seed-knowledge/+server.ts` | 33 | direct | yes | `routes/api/admin/seed-knowledge/+server.ts` |
| `routes/api/analyze-file/+server.ts` | 267 | direct | yes | `routes/api/analyze-file/+server.ts` |
| `routes/api/analyze-tag/+server.ts` | 45 | direct | yes | `routes/api/analyze-tag/+server.ts` |
| `routes/api/audio/search/+server.ts` | 76,174 | direct | no | `routes/api/audio/search/+server.ts` |
| `routes/api/cases/[id]/similar/+server.ts` | 372 | direct | no | `routes/api/cases/[id]/similar/+server.ts` |
| `routes/api/chat/memory/backfill/+server.ts` | 187 | direct | no | `routes/api/chat/memory/backfill/+server.ts` |
| `routes/api/chat/memory/search/+server.ts` | 85 | direct | no | `routes/api/chat/memory/search/+server.ts` |
| `routes/api/codebase-index/+server.ts` | 164 | direct | no | `routes/api/codebase-index/+server.ts` |
| `routes/api/codebase-index/batch-gpu/+server.ts` | 110 | direct | no | `routes/api/codebase-index/batch-gpu/+server.ts` |
| `routes/api/codebase-index/gpu-pipeline/+server.ts` | 141 | direct | yes | `routes/api/codebase-index/gpu-pipeline/+server.ts` |
| `routes/api/codebase-index/index-stream/+server.ts` | 81 | direct | yes | `routes/api/codebase-index/index-stream/+server.ts` |
| `routes/api/codebase/analyze/+server.ts` | 268 | direct | no | `routes/api/codebase/analyze/+server.ts` |
| `routes/api/codebase/auto-research/+server.ts` | 57 | direct | yes | `routes/api/codebase/auto-research/+server.ts` |
| `routes/api/codeintel/clusters/[id]/+server.ts` | 126 | direct | yes | `routes/api/codeintel/clusters/[id]/+server.ts` |
| `routes/api/codeintel/semantic-health/+server.ts` | 226 | direct | no | `routes/api/codeintel/semantic-health/+server.ts` |
| `routes/api/generate-cluster-summaries/+server.ts` | 238 | direct | yes | `routes/api/generate-cluster-summaries/+server.ts` |
| `routes/api/glossary/search/+server.ts` | 51 | direct | no | `routes/api/glossary/search/+server.ts` |
| `routes/api/health/+server.ts` | 350,354 | direct | yes | `routes/api/health/+server.ts` |
| `routes/api/indexing/+server.ts` | 46 | direct | yes | `routes/api/indexing/+server.ts` |
| `routes/api/knowledge/+server.ts` | 95 | direct | yes | `routes/api/knowledge/+server.ts` |
| `routes/api/knowledge/youtube/+server.ts` | 55 | direct | yes | `routes/api/knowledge/youtube/+server.ts` |
| `routes/api/persons-of-interest/[id]/photos/+server.ts` | 404 | direct | yes | `routes/api/persons-of-interest/[id]/photos/+server.ts` |
| `routes/api/phase89/node/[id]/docs/+server.ts` | 22 | direct | no | `routes/api/phase89/node/[id]/docs/+server.ts` |
| `routes/api/phase89/vector-search/+server.ts` | 13 | direct | no | `routes/api/phase89/vector-search/+server.ts` |
| `routes/api/precedents/search/+server.ts` | 52 | direct | no | `routes/api/precedents/search/+server.ts` |
| `routes/api/recommendations/[userId]/+server.ts` | 55 | direct | no | `routes/api/recommendations/[userId]/+server.ts` |
| `routes/api/retrieval/reranked-search/+server.ts` | 61 | direct | no | `routes/api/retrieval/reranked-search/+server.ts` |
| `routes/api/statutes/search/+server.ts` | 37 | direct | no | `routes/api/statutes/search/+server.ts` |
| `routes/api/tags/search/+server.ts` | 31 | direct | no | `routes/api/tags/search/+server.ts` |
| `routes/api/v1/agentic/tool-loop/+server.ts` | 115 | direct | no | `routes/api/v1/agentic/tool-loop/+server.ts` |
