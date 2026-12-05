#!/usr/bin/env node
/**
 * Build & verify a categorized `[]` retrieval lookup manifest covering:
 *  - DiskANN / Vamana
 *  - TurboVec (Python sidecar, gRPC, Rust N-API)
 *  - halfvec(768) / MRL / EG2
 *  - Document recommendation, indexing, retrieval/search, ranking, and 4D topology manifold
 *
 * Read-only: verifies every path exists on disk and writes `.tmp/atlas/retrieval-diskann-turbovec-mrl-lookup-v1.json`.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outPath = path.resolve(root, '.tmp/atlas/retrieval-diskann-turbovec-mrl-lookup-v1.json');

const entries = [
  // DiskANN / Vamana
  { category: 'diskann_vamana', role: 'PG18 HNSW / IVFFlat / DiskANN index audit', path: 'scripts/atlas/audit_pgvector_hnsw_ivfflat_diskann_v1.py' },
  { category: 'diskann_vamana', role: 'PG18 vector index audit unit tests', path: 'python/tests/test_pgvector_index_audit_v1.py' },

  // TurboVec: Rust N-API, gRPC, Python sidecar, TS clients
  { category: 'turbovec_grpc_python_rust', role: 'Rust N-API TurboVec crate (lib.rs)', path: 'crates/turbovec-napi/src/lib.rs' },
  { category: 'turbovec_grpc_python_rust', role: 'Rust N-API JS/TS wrapper', path: 'crates/turbovec-napi/wrapper.js' },
  { category: 'turbovec_grpc_python_rust', role: 'Rust N-API search backend', path: 'sveltekit-frontend/src/lib/server/search/rust-napi-search-backend.ts' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec gRPC CUDA client (:50062)', path: 'sveltekit-frontend/src/lib/server/grpc/turbovec-cuda-client.ts' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec gRPC proto definitions', path: 'scripts/atlas/proto/active/turbovec.proto' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec CUDA gRPC proto definitions', path: 'scripts/atlas/proto/active/turbovec_cuda.proto' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec TS contract & client', path: 'sveltekit-frontend/src/lib/server/vector/turbovec-contract.ts' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec HTTP/sidecar client', path: 'sveltekit-frontend/src/lib/server/vector/turbovec-client.ts' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec ANN gRPC proof script', path: 'scripts/atlas/prove-turbovec-ann-grpc.mjs' },
  { category: 'turbovec_grpc_python_rust', role: 'TurboVec AE quantized Python benchmark', path: 'scripts/atlas/turbovec-ae-quantized-benchmark-v1.py' },

  // halfvec(768) / MRL / EG2
  { category: 'halfvec_768_mrl_eg2', role: 'PG18 halfvec(768) HNSW DDL', path: 'drizzle/manual/20261017_reconcile_summary_768_and_vector_io_cleanup.sql' },
  { category: 'halfvec_768_mrl_eg2', role: 'PG18 codebase_chunk_index HNSW DDL', path: 'drizzle/manual/20261017_codebase_chunk_index_hnsw.sql' },
  { category: 'halfvec_768_mrl_eg2', role: 'Go Retrieval EG2 MRL query executor (:8100)', path: 'services/go-retrieval-service/eg2_mrl_query.go' },
  { category: 'halfvec_768_mrl_eg2', role: 'EG2 MRL canary projection script', path: 'scripts/atlas/project-eg2-mrl-canary-v1.mjs' },
  { category: 'halfvec_768_mrl_eg2', role: 'EmbeddingGemma contracts', path: 'sveltekit-frontend/src/lib/server/vector/embeddinggemma-contracts.ts' },
  { category: 'halfvec_768_mrl_eg2', role: 'E8 interleaved HNSW vs exact cosine benchmark', path: 'scripts/atlas/benchmark-e8-hnsw-interleaved-v1.mjs' },

  // Indexing
  { category: 'indexing', role: 'Vector index registry', path: 'sveltekit-frontend/src/lib/server/vector/vector-index-registry.ts' },
  { category: 'indexing', role: 'Qdrant schemas & turbo8/16 contracts', path: 'sveltekit-frontend/src/lib/server/vector/qdrant-schemas.ts' },
  { category: 'indexing', role: 'PG18 to Qdrant turbo16 projection', path: 'scripts/atlas/project_pg18_to_qdrant_turbo16_v1.py' },
  { category: 'indexing', role: 'Rust index advisor service', path: 'services/rust-index-advisor/src/main.rs' },
  { category: 'indexing', role: 'EG2 batch indexer', path: 'scripts/atlas/build-eg2-index-batch-v1.mts' },

  // Retrieval & Search
  { category: 'retrieval_search', role: 'Unified search orchestrator (RF6)', path: 'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts' },
  { category: 'retrieval_search', role: 'SearchRuntime fusion & lane normalization', path: 'sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts' },
  { category: 'retrieval_search', role: 'Codebase ANN backend selector', path: 'sveltekit-frontend/src/lib/server/search/codebase-ann-backend.ts' },
  { category: 'retrieval_search', role: 'TurboVec search adapter', path: 'sveltekit-frontend/src/lib/server/search/turbovec-search.ts' },
  { category: 'retrieval_search', role: 'Qdrant search adapter', path: 'sveltekit-frontend/src/lib/server/search/qdrant-search.ts' },
  { category: 'retrieval_search', role: 'Postgres FTS adapter', path: 'sveltekit-frontend/src/lib/server/search/postgres-fts.ts' },
  { category: 'retrieval_search', role: 'AVX2-aware agentic dense retrieval E2E', path: 'scripts/atlas/run-avx2-agentic-dense-retrieval-e2e-v1.mts' },

  // Ranking & Document Recommendation
  { category: 'ranking', role: 'Top-K algorithm tournament', path: 'sveltekit-frontend/src/lib/server/atlas/retrieval/topk-algorithm-tournament.ts' },
  { category: 'ranking', role: 'TurboVec reranker', path: 'sveltekit-frontend/src/lib/server/retrieval/turbovec-rerank.ts' },
  { category: 'ranking', role: 'RRF combiner utils (FusionCoreV1)', path: 'sveltekit-frontend/src/lib/server/retrieval/rrf-combiner-utils.ts' },
  { category: 'document_recommendation', role: 'Adaptive MLP + Elman RNN + Linear Regression recommender', path: 'scripts/atlas/recommend-adaptive-mlp-rnn-v1.mts' },
  { category: 'document_recommendation', role: 'Firecrawl lexical API recommender', path: 'python/atlas_graph_runtime/firecrawl_lexical_api_recommender_v1.py' },
  { category: 'document_recommendation', role: 'LDR + SearXNG + BS4 + N-API radixSort ingestor', path: 'scripts/atlas/ingest-ldr-searxng-radix-v1.mts' },

  // 4D Topology Manifold
  { category: '4d_topology_manifold', role: 'Topology GPU FastAPI service (app.py)', path: 'services/topology-gpu/app.py' },
  { category: '4d_topology_manifold', role: 'Topology GPU 4D manifold builder', path: 'services/topology-gpu/manifold.py' },
  { category: '4d_topology_manifold', role: 'Quaternion 4D manifold search helper', path: 'sveltekit-frontend/src/lib/server/search/quaternion-manifold.ts' },
  { category: '4d_topology_manifold', role: 'TurboVec 4D/interpolation helper', path: 'sveltekit-frontend/src/lib/server/ace/vector/turbovec-interpolation.ts' },
  { category: '4d_topology_manifold', role: 'Stage 4 PageRank/CheiRank + PyTorch SVD + 20x20 SOM', path: 'scripts/atlas/run-stage4-pagerank-cheirank-svd-e2e-v1.py' },
];

const verified = entries.map((e) => ({
  ...e,
  exists: fs.existsSync(path.resolve(root, e.path)),
}));

const missing = verified.filter((e) => !e.exists);
const report = {
  schema: 'atlas.retrieval-lookup-manifest.v1',
  canonicalAuthority: false,
  writesPerformed: false,
  totalEntries: verified.length,
  existingCount: verified.length - missing.length,
  missingCount: missing.length,
  missingPaths: missing.map((m) => m.path),
  lookupArray: verified,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ totalEntries: report.totalEntries, existingCount: report.existingCount, missingCount: report.missingCount, outPath: path.relative(root, outPath) }, null, 2));
