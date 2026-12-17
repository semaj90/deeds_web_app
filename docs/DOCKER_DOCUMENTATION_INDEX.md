# Docker Documentation Index
**Last Updated**: June 28, 2026

## Master TOC (snapshot of 2026-12-17)

- [Containers, ports, volumes](#containers-ports-volumes)
- [Qdrant: 55 verified snapshots](#qdrant-55-verified-snapshots)
- [Qdrant: 5 collections with no fresh snapshot](#qdrant-5-collections-with-no-fresh-snapshot)
- [Restore and safety](#restore-and-safety)
- Older guides: the sections below this TOC (June 28, 2026; not re-verified)

### Containers, ports, volumes

Ports: **all** = published on every interface (LAN-reachable unless a firewall blocks it); local = 127.0.0.1 only. Anonymous volumes omitted.

| Container | Image | State | Host ports | Named volumes |
|---|---|---|---|---|
| `atlas-dspy-repair-worker` | `atlas-dspy-repair-worker:local` | exited | local 8122 | - |
| `atlas-gemma2-onnx-embed` | `atlas-gemma2-onnx-embed:v1` | running | local 8094 | - |
| `atlas-gpu-8098` | `atlas-gpu-8098:26.08-cuda12-py3.13` | running | **all** 8098 | - |
| `atlas-neural-decoder` | `atlas-neural-decoder:torch2.13.0-cu132` | running | **all** 8121 | - |
| `langfuse-clickhouse` | `fa394da808cc` | exited | - | `deeds-web-app_langfuse_clickhouse_data`<br>`deeds-web-app_langfuse_clickhouse_logs` |
| `langfuse-server` | `langfuse/langfuse:3` | exited | - | - |
| `langfuse-worker` | `langfuse/langfuse-worker:3` | exited | - | - |
| `ldr-local-deep-research-1` | `localdeepresearch/local-deep-research:1.10.1` | exited | - | `ldr_ldr_data`<br>`ldr_ldr_scripts` |
| `legal-ai-bifrost` | `legal-ai-bifrost:git` | running | **all** 3040 | `deeds-web-app_bifrost_data` |
| `legal-ai-caddy` | `caddy:2.8-alpine` | running | **all** 5178 | `deeds-web-app_caddy_config`<br>`deeds-web-app_caddy_data` |
| `legal-ai-couchdb` | `couchdb:3.3` | running | **all** 5984 | `deeds-web-app_couchdb_data`<br>`deeds-web-app_couchdb_config` |
| `legal-ai-go-embedding` | `deeds-web-app-go-embedding-service` | running | **all** 8097, **all** 50051 | - |
| `legal-ai-go-retrieval` | `deeds-web-app-go-retrieval-service` | running | **all** 8100, local 50053 | - |
| `legal-ai-langgraph` | `deeds-web-app-langgraph-synthesis` | running | local 8091 | - |
| `legal-ai-nats` | `nats:latest` | running | **all** 4222, **all** 8222 | `deeds-web-app_nats_data` |
| `legal-ai-neo4j` | `neo4j:5-community` | running | **all** 7474, **all** 7687 | `deeds-web-app_neo4j_data`<br>`deeds-web-app_neo4j_logs` |
| `legal-ai-postgres` | `pgvector-pgsearch:pg18-local` | running | **all** 5434 | `deeds-web-app_postgres_data` |
| `legal-ai-qdrant` | `qdrant/qdrant:v1.20.2` | running | **all** 6333-6334 | `deeds_qdrant_production_data`<br>`deeds_qdrant_snapshots` |
| `legal-ai-rabbitmq` | `rabbitmq:3-management-alpine` | running | **all** 5673, **all** 15673, **all** 15693 | `deeds-web-app_rabbitmq_data` |
| `legal-ai-searxng` | `searxng/searxng:latest` | running | **all** 8889 | - |
| `legal-ai-seaweed-filer` | `chrislusf/seaweedfs:latest` | running | **all** 8888 | - |
| `legal-ai-seaweed-master` | `chrislusf/seaweedfs:latest` | running | **all** 9333 | `deeds-web-app_seaweed_master_data` |
| `legal-ai-seaweed-s3` | `chrislusf/seaweedfs:latest` | running | **all** 8333 | - |
| `legal-ai-seaweed-volume` | `chrislusf/seaweedfs:latest` | running | **all** 8080 | `deeds-web-app_seaweed_volume_data` |
| `legal-ai-valkey` | `valkey/valkey-bundle:8.1.1` | running | local 6379 | `deeds-web-app_valkey_data` |
| `miniforge-nlp-sidecar` | `deeds-miniforge-nlp-sidecar:latest` | running | **all** 8095 | - |
| `searxng` | `searxng/searxng:latest` | exited | - | `ldr_searxng_data` |

### Qdrant: 55 verified snapshots

Qdrant 1.20.2, taken 2026-12-17. Each file's SHA-256 was recomputed in the container and matched the checksum Qdrant returned. A restore has not been tested. Files are in volume `deeds_qdrant_snapshots` at `/qdrant/snapshots/<collection>/`. Full hashes: `.tmp/atlas/qdrant-localhost-bind-20261217/snapshots-59.json`.

| Collection | Points | Size | File | SHA-256 (first 16) |
|---|---:|---:|---|---|
| `agent_memory_observations` | 0 | 345 KB | `agent_memory_observations-3660490336087530-2026-12-17-14-30-22-33.snapshot` | `2b28aeaa70d81db2` |
| `atlas_code_text_bm25_canary_v1` | 64 | 337 KB | `atlas_code_text_bm25_canary_v1-3660490336087530-2026-12-17-14-30-15-0.snapshot` | `488067223e4bbdef` |
| `atlas_codebase_eg2_mrl_turbo8_challenger` | 0 | 118 KB | `atlas_codebase_eg2_mrl_turbo8_challenger-3660490336087530-2026-12-17-14-30-15-1.snapshot` | `499db0bc8f3e7bf2` |
| `atlas_scratch_content_768_v1` | 1,020 | 7.6 MB | `atlas_scratch_content_768_v1-3660490336087530-2026-12-17-14-30-26-42.snapshot` | `d055ccd3b8fc8a29` |
| `audio_segments` | 0 | 72 KB | `audio_segments-3660490336087530-2026-12-17-14-30-15-2.snapshot` | `b11d3c3f99253a46` |
| `BifrostSemanticCachePlugin` | 56 | 2.7 MB | `BifrostSemanticCachePlugin-3660490336087530-2026-12-17-14-30-24-38.snapshot` | `9c058364ef5fff0f` |
| `case_chunks` | 0 | 72 KB | `case_chunks-3660490336087530-2026-12-17-14-30-15-3.snapshot` | `6073c951902aeb82` |
| `chat_messages` | 104 | 1.1 MB | `chat_messages-3660490336087530-2026-12-17-14-30-23-34.snapshot` | `fdaeb7bfa3c43f77` |
| `chunks_web_search` | 11 | 625 KB | `chunks_web_search-3660490336087530-2026-12-17-14-30-23-35.snapshot` | `4c396d059a10cac9` |
| `cluster_narratives` | 18 | 303 KB | `cluster_narratives-3660490336087530-2026-12-17-14-30-16-4.snapshot` | `c031e66be9b6c4ff` |
| `code_llm_outputs` | 0 | 72 KB | `code_llm_outputs-3660490336087530-2026-12-17-14-30-16-5.snapshot` | `16a51b8661cdc75d` |
| `codebase_chunks_384` | 0 | 72 KB | `codebase_chunks_384-3660490336087530-2026-12-17-14-30-16-6.snapshot` | `0b534bb905264aa9` |
| `codebase_chunks_384_hybrid` | 0 | 106 KB | `codebase_chunks_384_hybrid-3660490336087530-2026-12-17-14-30-16-7.snapshot` | `3289f05097df66eb` |
| `codebase_chunks_512` | 53,380 | 209.6 MB | `codebase_chunks_512-3660490336087530-2026-12-17-14-30-34-53.snapshot` | `84a0a902f75b500a` |
| `codebase_chunks_768_turbo8` | 5,000 | 35.1 MB | `codebase_chunks_768_turbo8-3660490336087530-2026-12-17-14-30-28-48.snapshot` | `861ad92800f3e8df` |
| `codebase_chunks_eg2_768_q8` | 1,271 | 9.6 MB | `codebase_chunks_eg2_768_q8-3660490336087530-2026-12-17-14-30-26-43.snapshot` | `04b6bcbe81155100` |
| `codebase_chunks_eg2_mrl128_turbo8` | 15,404 | 66.1 MB | `codebase_chunks_eg2_mrl128_turbo8-3660490336087530-2026-12-17-14-30-30-50.snapshot` | `4250cf7e9c863877` |
| `codebase_chunks_eg2_mrl512_turbo8` | 135,287 | 473.8 MB | `codebase_chunks_eg2_mrl512_turbo8-3660490336087530-2026-12-17-14-30-35-54.snapshot` | `c8899caa1fe3558a` |
| `codebase_chunks_eg2_trt_rtx_canary_100` | 100 | 771 KB | `codebase_chunks_eg2_trt_rtx_canary_100-3660490336087530-2026-12-17-14-30-16-8.snapshot` | `59f78271b2f08925` |
| `codebase_chunks_eg2_trt_rtx_canary_100_turbo8` | 100 | 855 KB | `codebase_chunks_eg2_trt_rtx_canary_100_turbo8-3660490336087530-2026-12-17-14-30-23-36.snapshot` | `e29bf3703854d1ef` |
| `codebase_chunks_latent256` | 55,169 | 148.6 MB | `codebase_chunks_latent256-3660490336087530-2026-12-17-14-30-30-51.snapshot` | `6b1f2a09484b0def` |
| `codebase_topology_128` | 0 | 72 KB | `codebase_topology_128-3660490336087530-2026-12-17-14-30-16-9.snapshot` | `f10c4e6f77d266d3` |
| `codebase_topology_64` | 105,761 | 171.0 MB | `codebase_topology_64-3660490336087530-2026-12-17-14-30-32-52.snapshot` | `6214096563d6a097` |
| `court_opinions` | 0 | 72 KB | `court_opinions-3660490336087530-2026-12-17-14-30-17-10.snapshot` | `58fc92ffe4c343ec` |
| `diagnosis_embeddings` | 2 | 120 KB | `diagnosis_embeddings-3660490336087530-2026-12-17-14-30-17-11.snapshot` | `151901f1d0eee47e` |
| `document_knowledge_768` | 0 | 385 KB | `document_knowledge_768-3660490336087530-2026-12-17-14-30-24-37.snapshot` | `7e101673c941a300` |
| `document_tags` | 0 | 72 KB | `document_tags-3660490336087530-2026-12-17-14-30-17-12.snapshot` | `49e62bc7cbc6b970` |
| `embedding_cache` | 0 | 183 KB | `embedding_cache-3660490336087530-2026-12-17-14-30-17-13.snapshot` | `7d9c4301c44e7340` |
| `error_embedding_mrl_128` | 20 | 120 KB | `error_embedding_mrl_128-3660490336087530-2026-12-17-14-30-18-14.snapshot` | `6e02b45b9cca308c` |
| `error_embedding_mrl_256` | 20 | 140 KB | `error_embedding_mrl_256-3660490336087530-2026-12-17-14-30-18-15.snapshot` | `835b85d94a53a872` |
| `error_embedding_mrl_512` | 20 | 252 KB | `error_embedding_mrl_512-3660490336087530-2026-12-17-14-30-18-16.snapshot` | `0fdbdb6d2744546d` |
| `error_embeddings` | 336 | 6.3 MB | `error_embeddings-3660490336087530-2026-12-17-14-30-25-41.snapshot` | `ce6ac090ec180c0e` |
| `evidence_items` | 394 | 3.6 MB | `evidence_items-3660490336087530-2026-12-17-14-30-25-39.snapshot` | `f4f81122d8cc1969` |
| `evidence_multimodal_semantic_768` | 0 | 269 KB | `evidence_multimodal_semantic_768-3660490336087530-2026-12-17-14-30-19-17.snapshot` | `a47667caeae89062` |
| `evidence_vectors` | 0 | 72 KB | `evidence_vectors-3660490336087530-2026-12-17-14-30-19-18.snapshot` | `e69036f61c465002` |
| `external_programming_docs_768` | 852 | 15.7 MB | `external_programming_docs_768-3660490336087530-2026-12-17-14-30-27-46.snapshot` | `76a2f2580ebafda7` |
| `feature_maps` | 0 | 191 KB | `feature_maps-3660490336087530-2026-12-17-14-30-19-19.snapshot` | `66e69ec69dd01e22` |
| `fictional_case_chunks` | 0 | 191 KB | `fictional_case_chunks-3660490336087530-2026-12-17-14-30-20-20.snapshot` | `23eefd4b18ec12d7` |
| `knowledge_base` | 58 | 663 KB | `knowledge_base-3660490336087530-2026-12-17-14-30-20-21.snapshot` | `c2004dbfbca8dd23` |
| `legal_canon_chunks` | 0 | 229 KB | `legal_canon_chunks-3660490336087530-2026-12-17-14-30-20-22.snapshot` | `9df089b125160252` |
| `legal_cases` | 1 | 404 KB | `legal_cases-3660490336087530-2026-12-17-14-30-20-23.snapshot` | `4eef6fed4fe5ff64` |
| `legal_documents` | 8 | 415 KB | `legal_documents-3660490336087530-2026-12-17-14-30-21-24.snapshot` | `b62da03969e832f1` |
| `legal_glossary` | 0 | 72 KB | `legal_glossary-3660490336087530-2026-12-17-14-30-21-25.snapshot` | `006452aa5a7da66b` |
| `llm_response_cache` | 14 | 14.5 MB | `llm_response_cache-3660490336087530-2026-12-17-14-30-27-45.snapshot` | `0a6a73fd1f8626d5` |
| `phase110_baseline_768` | 2,467 | 16.9 MB | `phase110_baseline_768-3660490336087530-2026-12-17-14-30-28-47.snapshot` | `6ab751f10c3d2789` |
| `phase76_knowledge_base` | 0 | 72 KB | `phase76_knowledge_base-3660490336087530-2026-12-17-14-30-21-26.snapshot` | `831583f6cfb30b24` |
| `phase79_codebase` | 537 | 4.2 MB | `phase79_codebase-3660490336087530-2026-12-17-14-30-25-40.snapshot` | `4d372f61a541bc18` |
| `poi_profiles` | 0 | 72 KB | `poi_profiles-3660490336087530-2026-12-17-14-30-21-27.snapshot` | `68f83c412ee2c878` |
| `research_memory_768` | 0 | 72 KB | `research_memory_768-3660490336087530-2026-12-17-14-30-21-28.snapshot` | `c219882a029d9951` |
| `sc_deedscodebase_deeds-web-app` | 1,025 | 13.2 MB | `sc_deedscodebase_deeds-web-app-3660490336087530-2026-12-17-14-30-26-44.snapshot` | `68736a58557379d4` |
| `sc_deedssocraticode_metadata` | 1 | 241 KB | `sc_deedssocraticode_metadata-3660490336087530-2026-12-17-14-30-21-29.snapshot` | `ba519801314cc4da` |
| `summary_lenses_768` | 0 | 151 KB | `summary_lenses_768-3660490336087530-2026-12-17-14-30-22-30.snapshot` | `1b79971652fe237b` |
| `synthesis_memory_768` | 8 | 431 KB | `synthesis_memory_768-3660490336087530-2026-12-17-14-30-22-31.snapshot` | `9e80d9b9f485ac4c` |
| `taxonomy_nodes_768` | 5,527 | 42.7 MB | `taxonomy_nodes_768-3660490336087530-2026-12-17-14-30-29-49.snapshot` | `5ff17b97c8ac42ae` |
| `topic_clusters` | 0 | 72 KB | `topic_clusters-3660490336087530-2026-12-17-14-30-22-32.snapshot` | `88cdb9223ed87402` |

### Qdrant: 5 collections with no fresh snapshot

Not taken: C: had under 2.5 GB free. Older snapshots of some exist in the same volume and are stale.

| Collection | Points |
|---|---:|
| `atlas_codebase_eg2_mrl_v1` | 135,287 |
| `codebase_chunks_768` | 338,908 |
| `codebase_chunks_768_turbo16` | 76,000 |
| `codebase_chunks_768_v2` | 52,816 |
| `codebase_chunks_eg2_768_turbo8` | 135,287 |

### Restore and safety

- Restore one collection (overwrites it): `PUT http://127.0.0.1:6333/collections/<collection>/snapshots/recover` with body `{"location":"file:///qdrant/snapshots/<collection>/<file>","checksum":"<sha256>"}`
- These snapshots live in a Docker volume on the same disk as the data. They do not protect against losing that disk or the Docker VHDX.
- Never run `docker compose down -v`, `docker volume prune` or `docker system prune --volumes`.
- Pending localhost-bind change and its rollback: `.tmp/atlas/qdrant-localhost-bind-20261217/receipt.md`

---

This directory contains comprehensive documentation for the Docker container stack used in the Legal AI Deeds Web App.

---

## 📖 Quick Reference Guides

### 1. **DOCKER_STARTUP_GUIDE.md** — How to Start Services
**When to read**: First time setup, troubleshooting startup

**Contains**:
- TL;DR startup commands
- Profile explanations (seaweedfs, full, gpu)
- Service inventory by profile
- Recommended startup commands by environment (dev, staging, production)
- Troubleshooting (port conflicts, container exits, GPU issues)

**Key Takeaway**:
```bash
docker-compose --profile full --profile seaweedfs up -d  # Full stack
```

---

### 2. **ENVIRONMENT_CONNECTION_REFERENCE.md** — Credentials & Connection Strings
**When to read**: Connecting to services from scripts or apps

**Contains**:
- Environment variable precedence (which .env file wins)
- Connection defaults for each service
- How to connect from Node.js, CLI, Docker, Python
- `.env` template with all required variables
- Verification script to test all connections

**Key Takeaway**:
```javascript
const postgres = new Pool({ connectionString: process.env.DATABASE_URL });
const redis = new Redis(process.env.REDIS_URL);
const qdrant = new QdrantClient({ url: process.env.QDRANT_URL });
```

---

### 3. **DOCKER_CONTAINER_STACK_2026-06-28.md** — Detailed Service Docs
**When to read**: Understanding service roles and health checks

**Contains**:
- Detailed docs for each of 5 core services (postgres, valkey, qdrant, rabbitmq, caddy)
- Port mappings and connection strings
- Health check commands for each service
- Data flow diagram
- Recovery procedures

**Services Documented**:
- ✅ PostgreSQL 18 + pgvector
- ✅ Valkey (Redis-compatible cache)
- ✅ Qdrant (vector database)
- ✅ RabbitMQ (message broker)
- ✅ Caddy (reverse proxy)

---

## 🛡️ Production Hardening

See: **memory/docker-production-hardening.md**

**Contains**:
- Audit trail setup (docker events, shell history)
- Prevention strategies (health checks, git hooks, backups)
- Monitoring & alerting
- Windows WSL2 specific hardening

---

## 📋 Incident Audit

See: **memory/docker-incident-audit-june-27.md**

**What happened**: 21 of 24 Docker services were not running on June 27, 2026

**Root Cause**: Most likely Docker Desktop auto-restart (no command history found)

**Recovery**: `docker-compose --profile full --profile seaweedfs up -d`

**Prevention**: Implemented git hooks, docker events logging, backup procedures

---

## 🚀 Startup Profiles Explained

The root `docker-compose.yml` uses **3 independent profiles**:

### Default (No Profile Needed)
- postgres (5434)
- valkey (6379)
- qdrant (6333-6334)
- rabbitmq (5672, 15672)
- caddy (5178)

**Start with**:
```bash
docker-compose up -d
```

### Full Profile (`--profile full`)
Adds 14 services:
- couchdb, searxng, nats, bifrost, docling-vlm, image-synthesis
- langfuse (clickhouse, worker, web)
- go-services (search, embedding, retrieval)

**Start with**:
```bash
docker-compose --profile full up -d
```

### SeaweedFS Profile (`--profile seaweedfs`)
Adds 4 services:
- seaweedfs-master, seaweedfs-volume, seaweedfs-filer, seaweedfs-s3

**Start with**:
```bash
docker-compose --profile seaweedfs up -d
```

### GPU Profile (`--profile gpu`)
Adds 2 services:
- tensorrt-llm (8099)
- langgraph-synthesis

**Start with**:
```bash
docker-compose --profile gpu up -d
```

### Combined
```bash
docker-compose --profile full --profile seaweedfs --profile gpu up -d  # Everything
```

---

## 🔌 Connection Precedence

**Environment Loading** (highest to lowest priority):
1. System environment variables (`process.env`)
2. `.env.local` in sveltekit-frontend (gitignored)
3. `.env` in sveltekit-frontend
4. `.env.local` in repo root (gitignored)
5. `.env` in repo root
6. Built-in defaults (in connection-config.mjs)

**Loader Function**: `loadRepoEnv()` from `scripts/atlas/connection-config.mjs`

**Used By**:
- All scripts in `scripts/atlas/`
- SvelteKit app (via vite.config.ts)
- Daily startup wrapper (`run-graphify-daily-startup.mjs`)

---

## 📊 Service Roles (Data Flow)

```
┌───────────────────────────────────┐
│ Application (SvelteKit 5173)      │
└────────────────┬──────────────────┘
                 │
                 ↓
        ┌─────────────────┐
        │ Caddy (5178)    │ ← Reverse proxy
        └────────┬────────┘
                 │
        ┌────────┴────────────────────┐
        │   Core Data Services        │
        │ (All running by default)    │
        │                             │
        ├─ Postgres (5434) ← Truth   │
        ├─ Valkey (6379) ← Cache     │
        ├─ Qdrant (6333) ← Vectors   │
        ├─ RabbitMQ (5672) ← Queue   │
        └────────────────────────────┘
                 │
        ┌────────┴────────────────────┐
        │ Enhanced Services (full)    │
        │                             │
        ├─ Neo4j (7687) ← Graph      │
        ├─ NATS (4222) ← Events      │
        ├─ Bifrost (3040) ← Cache    │
        ├─ Go Services (8096+)       │
        └────────────────────────────┘
```

---

## 🔧 Troubleshooting Flowchart

**Q: Only 5 containers started?**
A: Run `docker-compose --profile full --profile seaweedfs up -d`

**Q: Port already allocated error?**
A: Another service using the port. Kill the process or check `lsof -i :PORT`

**Q: Container exits immediately?**
A: Check logs: `docker logs legal-ai-postgres`

**Q: Can't connect to Postgres?**
A: Verify: `docker exec legal-ai-postgres pg_isready`

**Q: Redis connection refused?**
A: Check password: `docker exec legal-ai-valkey valkey-cli ping`

**Q: GPU container won't start?**
A: Check NVIDIA runtime: `docker run --rm --gpus all nvidia/cuda:12.1.1-runtime-ubuntu22.04 nvidia-smi`

---

## ✅ Verification Checklist

```bash
# 1. All containers running
docker ps | wc -l  # Should be 5+

# 2. Postgres
psql $DATABASE_URL -c "SELECT 1;"

# 3. Redis
redis-cli -u $REDIS_URL ping  # PONG

# 4. Qdrant
curl http://localhost:6333/health  # {"ok": true}

# 5. RabbitMQ
curl http://localhost:15672/api/overview -u legal_admin:secret123

# 6. Run smoke test
npm run smoke:graphify
```

---

## 📦 Directory Structure

```
docs/
├── DOCKER_DOCUMENTATION_INDEX.md     ← You are here
├── DOCKER_STARTUP_GUIDE.md           ← How to start services
├── ENVIRONMENT_CONNECTION_REFERENCE.md ← Credentials & connection strings
└── DOCKER_CONTAINER_STACK_2026-06-28.md ← Detailed service docs

memory/
├── docker-production-hardening.md    ← Prevention strategies
└── docker-incident-audit-june-27.md  ← Root cause analysis
```

---

## 🚀 Quick Start (Copy-Paste)

### First Time
```bash
cd c:\Users\james\Videos\deeds-web-app

# Start essential 5 services
docker-compose up -d

# Verify
docker ps
```

### For Full Stack
```bash
docker-compose --profile full --profile seaweedfs up -d

# Wait 30 seconds for all services to start
sleep 30

# Verify
docker ps | grep legal-ai | wc -l  # Should be 20+
```

### Connection Test
```bash
psql postgresql://legal_admin:123456@localhost:5434/legal_ai_db -c "SELECT 1;"
```

---

## 📚 External References

- Root compose file: `docker-compose.yml` (source of truth)
- Config loader: `scripts/atlas/connection-config.mjs`
- Startup wrapper: `sveltekit-frontend/scripts/startup/run-graphify-daily-startup.mjs`
- Hardening guide: `memory/docker-production-hardening.md`
- Incident audit: `memory/docker-incident-audit-june-27.md`

---

**Last Updated**: June 28, 2026 @ 06:43 UTC  
**Status**: All 5 core containers running ✅  
**Full Stack**: Ready to start with `docker-compose --profile full --profile seaweedfs up -d`