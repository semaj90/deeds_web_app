# Polars GPU Engine: RTX / CUDA 13 Reference

**Status:** `DRAFT / AUTHORITY_NONE`  
**Checked:** 2026-12-06  
**Purpose:** Record the official Polars GPU API and the local integration boundary. This is reference material, not an installation request, runtime admission, or proof of GPU execution.

## Official documentation

- [NVIDIA/cuDF GitHub](https://github.com/NVIDIA/cudf)
- [cuDF Python GPU backend (`branch-26.06/python/cudf_polars`)](https://github.com/NVIDIA/cudf/tree/branch-26.06/python/cudf_polars)
- [NVIDIA Polars GPU Engine Docs](https://docs.nvidia.com/cudf/latest/cudf_polars/)
- [Polars GPU support guide](https://docs.pola.rs/user-guide/gpu-support/)
- [RAPIDS MPF streaming backend](https://pola.rs/posts/gpu-streaming-backend/)
- [RAPIDS `cudf-polars` Conda package (`prefix.dev`)](https://prefix.dev/channels/rapidsai/packages/cudf-polars)
- [CUDA 13 PyPI package (`cudf-polars-cu13`)](https://pypi.org/project/cudf-polars-cu13/)
- [Polars LazyFrame API](https://docs.pola.rs/api/python/stable/reference/lazyframe/)
- [Polars execution engine API](https://docs.pola.rs/api/python/stable/reference/lazyframe/engines.html)
- [NVIDIA CUDA compute capabilities](https://docs.nvidia.com/cuda/cuda-programming-guide/05-appendices/compute-capabilities.html)

Polars' GPU engine dispatches supported Python LazyFrame query plans through RAPIDS cuDF. The guide lists NVIDIA Volta or newer (compute capability 7.0+), CUDA 12 or 13, and Linux or WSL2. It is Open Beta; query support is operation- and dtype-dependent.

## API pattern

Use a lazy scan and request the GPU engine at execution. For a verification run, set `raise_on_fail=True` so an unsupported query fails instead of silently falling back to CPU:

```python
import polars as pl

query = (
    pl.scan_parquet("eligible-candidates.parquet")
    .filter(pl.col("workspace_revision") == pinned_revision)
    .group_by("domain")
    .agg(pl.len().alias("candidate_count"))
)

result = query.collect(engine=pl.GPUEngine(raise_on_fail=True))
```

The regular `engine="gpu"` request may fall back to CPU for unsupported plans. `POLARS_VERBOSE=1` helps diagnose fallback. GPU execution is for the Lazy API; the returned Polars DataFrame is CPU-backed. The docs identify grouped aggregations and joins as likely workloads for speedups and note that I/O-bound queries may see little benefit.

## CUDA 13 packaging

The Polars guide documents `pip install polars cudf-polars-cu13` for CUDA 13. Pin a compatible Polars/cuDF-Polars pair: the NVIDIA `cudf-polars-cu13==26.6.0` package metadata requires `polars>=1.35,<1.40` and RAPIDS 26.6 components. The generic `polars[gpu]` extra currently selects the CUDA 12 plugin according to the guide.

The existing WSL RAPIDS environment was updated on 2026-12-06 using its RAPIDS/conda-forge channels, with the exact solved pins `cudf-polars=26.06.01` and `polars=1.39.3`. Conda added the matching RAPIDS plugin and required runtime packages (61.9 MB downloaded) and updated `ca-certificates` and `openssl`; it did not change the existing cuDF 26.06.01 package. This was a targeted setup for the existing probe, not a GPU execution.

## Parent Atlas boundary and observed status

- Candidate use: bounded offline columnar filters, joins, and aggregations over qualified Parquet/Arrow artifacts.
- Not an owner for canonical identity, embeddings, KNN, retrieval fusion, or ranking. SearchRuntime remains the fusion owner; use existing cuVS/PG18/Qdrant owners for their respective operations.
- The existing strict probe is `scripts/atlas/verify-colab-v4-rapids-challenger.py`; it scans Parquet, groups by `domain`, and calls `pl.GPUEngine(raise_on_fail=True)`.
- The WSL2 `atlas-rapids-cu13` environment now reports cuDF `26.6.1`, Polars `1.39.3`, and `cudf-polars` `26.06.01`; imports and the `GPUEngine` API were verified without dispatching a GPU query.
- The strict GPU probe remains blocked: on 2026-12-06 21:49 UTC, GPU admission reported `admissible=false`, `EXISTING_LEASE_ACTIVE:eg2-trt-rtx-18094`, and `:8090/slots` unreachable. The lease was generation `42`, expiring at 22:30:44 UTC. Free VRAM was 4,889 MiB, but free memory does not override the lease gate.
- The OpenSpec entry recording `BLOCKED_CUDF_POLARS_NOT_INSTALLED` is historical. It should be followed by a separate probe result after the lease and service gates clear; this reference does not claim GPU execution.
- A separate `docker/atlas-gpu-8098` pin file lists Polars `1.42.1` and cuDF-Polars `26.8.0`; that is a dependency pin, not live execution evidence for the WSL environment.

## Verification needed before claiming GPU execution

1. Confirm the actual interpreter, CUDA/cuDF versions, and compatible Polars/cuDF-Polars versions in the target environment.
2. Run the existing strict probe on a bounded, revision-qualified fixture under the established GPU lease/preflight rules.
3. Record whether the query executed, the backend, result parity against the CPU reference, latency, and peak memory. Keep the result advisory until evaluated against a workload where GPU execution is useful.
