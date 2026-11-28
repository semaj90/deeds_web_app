# External Integrations

**Analysis Date:** 2026-11-28

## APIs & External Services

**Local LLM / Inference:**
- llama-server `:8090` - chat/synthesis/tool calls (`gemma4-legal-iq4xs-direct.gguf`); launched by `scripts/launch-turboquant.ps1`
  - Client: OpenAI-compatible (`@ai-sdk/openai-compatible`, `@langchain/openai`); resolver `llama-server-model-resolver.ts`, ids `src/lib/ai/model-ids.ts`
  - Config: `LLAMA_SERVER_URL`, `LLAMA_SERVER_MODEL`, `LOCAL_OPENAI_BASE_URL`
- Ollama `:11434` - embeddings `embeddinggemma:latest` (768-d)
  - Client: `ollama` npm; Config: `OLLAMA_BASE_URL`, `OLLAMA_EMBED_BASE_URL`, `OLLAMA_EMBED_MODEL`
- Bifrost gateway `:3040` (`go-microservice/cmd/bifrost/`) - inference/semantic cache; `BIFROST_URL`, `BIFROST_OPENAI_BASE_URL`, `BIFROST_ENABLED`
- VLM `:8085`, neural decoder `:8121` (`NEURAL_DECODER_URL`), gemma-rank, reranker (`RERANK_URL`, `RERANKER_SIDECAR_URL`)
- Google GenAI (`@google/genai`) - optional cloud client

**Internal microservices:**
- Go Retrieval `:8100` / gRPC `:50053` (`services/go-retrieval-service`) - `GO_RETRIEVAL_HTTP_URL`, `RETRIEVAL_GRPC_URL`
- Go Embedding `:8097` / gRPC `:50051` - `EMBEDDING_BASE_URL`, `EMBEDDING_GRPC_URL`
- Go Search `:8096`, CHR97 gRPC `:50055` (`GO_SEARCH_URL`, `GO_SEARCH_GRPC_URL`), codeintel (`CODEINTEL_GRPC_URL`), GraphML `:50056` (`GRAPH_ML_GRPC_URL`)
- Python NLP/OAK sidecar `:8095` (`python/miniforge_nlp_sidecar_v2.py`) - `NLP_SIDECAR_URL`, `MINIFORGE_SIDECAR_URL`, `LANGEXTRACT_URL`
- GPU graph sidecar `:8098` (`services/atlas-gpu-8098`) - `ATLAS_RAPIDS_SIDECAR_URL`, `CUVS_SIDECAR_URL`
- TurboVec `:8791` - CPU 4-bit ANN challenger
- TRACE MCP `:8788` (`sveltekit-frontend/src/mcp/trace-mcp-server.ts`)
- Local Deep Research (LDR) - `scripts/mcp/ldr-mcp.mjs`; `LDR_BASE_URL`, `LDR_USERNAME`, `LDR_PASSWORD` (`.env.ldr.local`)

**Third-party web:**
- Firecrawl (`FIRECRAWL_API_KEY`), GitHub (`GITHUB_TOKEN`), Reddit (`REDDIT_CLIENT_*`), YouTube transcripts (`youtube-transcript`), SearXNG (port 8889), Obsidian (`OBSIDIAN_URL`, `OBSIDIAN_API_KEY`), ntfy (`NTFY_URL`, `NTFY_TOPIC`), web-push, nodemailer (SMTP)

## Data Storage

**Databases:**
- PostgreSQL 18.4 + pgvector 0.8.3 + pg_search 0.25.1 (image `pgvector-pgsearch:pg18-local`, host `:5434`) - canonical truth
  - Connection: `DATABASE_URL` (or `POSTGRES_HOST/PORT/USER/PASSWORD/DB`)
  - Client: Drizzle ORM (`src/lib/server/db/client`), `pg` Pool in scripts, pgx in Go
- Qdrant v1.20.2 (`:6333` HTTP / `:6334` gRPC) - vector mirror; `QDRANT_URL`, `QDRANT_API_KEY`
- Neo4j (`:7687`/`:7474`) - topology mirror; `neo4j-driver`
- CouchDB (optional) - `COUCHDB_URL`, `COUCHDB_USER`, `COUCHDB_PASSWORD`
- DuckDB - offline analytics (`packages/atlas-duckdb`)

**File Storage:**
- SeaweedFS S3 gateway `:8333` (filer `:8382`, master `:9333`), bucket `legal-evidence`; accessed via `MINIO_*` vars (mapped from `SEAWEED_*` in `env.server.ts`). `minio/minio` image still in `docker-compose.yml` (deprecated)

**Caching:**
- Valkey 8.1 (`valkey/valkey-bundle`) `:6379`, password-protected - `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`; client `ioredis`, accessor `src/lib/server/redis.ts`
- Browser: IndexedDB (Dexie/idb), LokiJS

## Authentication & Identity

**Auth Provider:**
- Custom Lucia-style sessions (integer `users.id`, `sessions` table), `bcryptjs`; `JWT_SECRET`
  - Route gating: `api-route-access.ts`, `requireAdmin(event)`; `DEV_BYPASS_AUTH` for dev
- MCP operator token: `TRACE_MCP_OPERATOR_TOKEN` via `verifyMcpOperatorToken`

## Monitoring & Observability

**Error Tracking:**
- In-app `error_logs` table; no SaaS tracker detected

**Logs:**
- OpenTelemetry (OTLP HTTP exporter); Langfuse `:3030` (`docker/langfuse.yml`; `LANGFUSE_HOST`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`); `scripts/audit/backend-infrastructure-audit.sh`

## CI/CD & Deployment

**Hosting:**
- Self-hosted Docker Compose (`docker-compose.yml`, `docker/docker-compose.gpu.yml`, `docker-compose.production.yml`) + Node adapter

**CI Pipeline:**
- GitHub Actions: only `.github/workflows/openwiki-update.yml` (wiki refresh); no test CI

## Environment Configuration

**Required env vars:**
- `DATABASE_URL`, `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD`, `QDRANT_URL`, `RABBITMQ_URL`, `LLAMA_SERVER_URL`, `OLLAMA_BASE_URL`, `MINIO_ENDPOINT`/`MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY`, `JWT_SECRET`

**Secrets location:**
- Gitignored `.env`/`.env.local` (root and `sveltekit-frontend/`), `.env.ldr.local`, `etc/seaweedfs/s3.json`

## Webhooks & Callbacks

**Incoming:**
- None detected (A2A card `/.well-known/agent.json`, `/api/agent/rpc`, `/api/v1/chat/completions`, `/api/acp/*` are API surfaces, not webhooks)

**Outgoing:**
- web-push notifications, ntfy, SMTP via nodemailer; async events via RabbitMQ (`RABBITMQ_URL`, queues `cache.invalidate`, `document.embed`, `evidence.process`, `vector.index`, ...) and NATS (`NATS_URL`)

---

*Integration audit: 2026-11-28*
