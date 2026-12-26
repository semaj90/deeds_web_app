# Design: Parent Atlas Graph Validation Fabric (`GRAPH_SNAPSHOT_PARITY`)

## Objective & Scope Boundary

Provide a single bounded graph *validation* fabric kept strictly outside canonical identity ownership, where NetworkX (CPU oracle), `nx-parallel`, `nx-cugraph`, and direct `cugraph` all consume the same frozen `graph_snapshot` (`nodes.parquet` + `edges.parquet` + `manifest.json`).

- **In scope:** Extending the existing canonical GPU benchmark worker (`scripts/atlas/gpu/` / `run_fabric_benchmark.py`) with `graph_snapshot_validate`, `graph_backend_probe`, PageRank/Louvain/Leiden/HITS/BFS/SSSP parity modes, and `graph_snapshot_parity` receipts.
- **Non-goals:** Creating separate standalone `pagerank_gpu.py`/`louvain_gpu.py` scripts, querying Neo4j live during parity comparisons, manufacturing `source_revision`/`packet_key`/`symbol_id`, or comparing numeric Louvain community labels directly.

## Canonical Owners

- Execution owner: `scripts/atlas/gpu/` / `run_fabric_benchmark.py`.
- Live graph projection owner: Neo4j.
- CPU correctness oracle: NetworkX.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Snapshot discipline | One frozen `graph_revision` (`nodes.parquet` + `edges.parquet` + `manifest.json`) | Live Neo4j queries per backend during parity |
| Community parity | Compare modularity, ARI, NMI, size distribution | Comparing arbitrary numeric community IDs |
| Script surface | Add modes to existing `run_fabric_benchmark.py` | Spawning parallel per-algorithm GPU scripts |

## Constraints & Risks

- **Known backend caveat:** NetworkX's cuGraph Louvain backend documents that `seed` is ignored and self-loops are unsupported; surface this explicitly in parity receipts.

## Verification

- Verify `graph_snapshot_parity` and `graph_backend_probe` receipts record explicit `alpha`/`max_iter`/`tol` and `UNSUPPORTED` for unavailable backends.
- `openspec validate parent-atlas-graph-validation-fabric --type change --strict --no-interactive`.
