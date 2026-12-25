# NVIDIA cuVS & RAFT Vector Search and Clustering Reference (26.6.0)

> Verified local WSL2 runtime (`/home/james/miniforge3/envs/atlas-rapids-cu13`):
> `cuvs 26.6.0`, `pylibraft 26.6.0`, `cuml 26.6.0`, `cugraph 26.6.0`, `cudf 26.6.1`, `polars 1.39.3`, `torch 2.13.0`.
> Source reference: https://docs.nvidia.com/cuvs/ and https://github.com/NVIDIA/raft

## Where NVIDIA cuVS is Used

NVIDIA cuVS provides GPU-accelerated vector search, clustering, and k-NN graph construction primitives:

- Semantic search and Generative AI (RAG & Agentic AI)
- Recommender systems, image search, text search, audio search, molecular search
- Data mining, clustering algorithms (K-means, soft K-means, balanced K-means), sampling, and ensemble methods
- k-NN graph construction and CAGRA graph-based approximate nearest-neighbor (ANN) indexing

## Why NVIDIA cuVS & RAFT

- **Fast index build:** Builds CAGRA, IVF-Flat, and IVF-PQ indexes rapidly on GPU.
- **Interoperability (build on GPU, deploy on CPU):** Build graph/ANN indexes on GPU under an explicit GPU lease, then convert or serve deterministically on CPU (e.g. HNSW / CPU oracle parity).
- **NVIDIA RAFT foundation:** Built on top of NVIDIA RAFT high-performance machine learning primitives for GPU distance metrics, clustering, and vector search.

## Parent Atlas Integration Contract (`:8098` & Task 6.5)

- `:8098` (`atlas-gpu-8098`) is an `executionOnly: true` GPU executor lane (`writes: {postgres: false, qdrant: false, valkey: false}`).
- PostgreSQL 18 `codebase_chunk_eg2_embeddings.embedding_fp32` remains canonical truth; CPU reference / NetworkX remains the correctness oracle.
- GPU jobs on the 8 GiB RTX 3060 Ti require idle `:8090` `/slots` and an explicit VRAM lease before execution.

```python
from cuvs.neighbors import cagra
from cuvs.cluster import kmeans

def build_cuvs_cagra_and_kmeans_v1(vectors_fp32, n_clusters: int = 64):
    """Build GPU CAGRA ANN index and K-means centroids from canonical FP32 vectors."""
    index_params = cagra.IndexParams(intermediate_graph_degree=64, graph_degree=32)
    cagra_index = cagra.build(index_params, vectors_fp32)
    km_params = kmeans.KMeansParams(n_clusters=n_clusters)
    centroids, inertia, n_iter = kmeans.fit(km_params, vectors_fp32)
    return cagra_index, centroids
```
