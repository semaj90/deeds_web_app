# Offline OpenSpec task tiers

Run from the repository root in PowerShell. The runner creates a new output directory and refuses to overwrite one. It uses the existing Node DuckDB binding for ZSTD Parquet and an in-memory database. Python SciPy is needed for graph diffusion.

```powershell
$env:PYTHONPATH = 'python'
.\.venv\Scripts\python.exe -m atlas_compute.offline_task_tiers_v1 --input docs/reports/openspec-all-tasks-export-v1.ndjson --workspace-root . --output .tmp/review/task-tiers-next --as-of 2026-12-20T00:00:00Z
```

`HOT` and `WARM` use `lastAccessAt` and default windows of 7 and 30 days. A current source without an access time is `COLD`. A changed source is `STALE`; absent source evidence is `UNKNOWN_FRESHNESS`. Explicit `supersededBy` links produce `SUPERSEDED` and must resolve without cycles. These are independent of GPU residency. Local source hashing proves byte equality only, not workspace admission or task completion.

Optional graph inputs use `--edges edges.ndjson --graph-revision REV --graph-receipt graph.json`. Each edge contains `sourceTaskId`, `targetTaskId`, and a positive `weight`. The receipt contains `graphRevision`, `edgeSha256`, and `ordinalMapSha256` from the baseline run. Input seed rows need `reviewedLabel` and `labelReviewReceipt`. Supply independently reviewed evidence; the runner checks its presence, not reviewer authority. Stale, superseded and unknown-freshness nodes are excluded from diffusion. The existing sparse CPU solver proposes top labels for unseeded nodes. Scores are uncalibrated. No graph or seeds means no label proposals.

The optional `--gpu-config` invokes an experimental CuPy sparse solve for parity with the CPU result. Its JSON requires `path` (current lease file), `owner`, `worker`, `generation`, `gpu` (GPU UUID), and `max_bytes` (authorized allocation ceiling). The existing lease validator checks the descriptor and the runner compares the supplied worker and device identity, expiry and memory headroom. Obtain a genuine, independently authorized worker-bound lease first. This runner cannot establish the worker's live ownership or acquire a lease. GPU execution requires a compatible CuPy environment; it has not been validated on this workstation. Do not use a fabricated lease. No GPU call occurs by default.

Outputs are `task-tier-proposals.ndjson`, `task-tier-proposals.parquet`, and `receipt.json`. The receipt binds input bytes, ordinal order, output hashes and execution status. Outputs remain proposal-only. No PostgreSQL, Qdrant, graph, cache or task-ledger writes occur.

## Source-grouped comparison

The existing taxonomy can supply silver proposed-domain labels for a diagnostic comparison. The runner checks input hashes and current local source bytes, selects single-label rows and holds out entire source files. It compares TF-IDF centroid cosine against sparse graph diffusion. The graph uses text from all rows, including held-out rows, without their labels. This is a transductive evaluation. Its results do not establish reviewed relevance or production quality.

```powershell
$env:PYTHONPATH = 'python'
$env:OPENBLAS_NUM_THREADS = '2'
$env:OMP_NUM_THREADS = '2'
.\.venv\Scripts\python.exe -m atlas_compute.offline_task_rank_comparison_v1 --source docs/reports/openspec-all-tasks-export-v1.ndjson --taxonomy .tmp/review/openspec-task-clusters-v2/taxonomy-bindings.ndjson --audit .tmp/review/openspec-task-clusters-v2/taxonomy-audit.json --workspace . --output .tmp/review/task-rank-next.json --limit 2000
```

The comparison writes a new receipt and refuses to replace an existing file. Multi-label tasks are excluded. Reviewed labels and independent query relevance judgments remain necessary for ranking admission.
