## Sidecar start and TurboVec variants (2026-12-13)

Operator asked for the XGBoost and TurboVec sidecars to be started. Both run under Windows `py -3.13`, logs in `.tmp/atlas/`. Nothing else was started, installed or written.

| Sidecar | Command | Verified `/health` | Notes |
|---|---|---|---|
| XGBoost reranker `:8765` | `py -3.13 scripts/atlas/serve-xgboost-reranker.py --port=8765` | ok; `reg:squarederror`, 16-feature schema, `calibrated:false`, model sha `607792af…` (`models/xgboost-reranker.ubj`, dated 2026-06-24) | Not the 13D FourHead ABI. No `lgbm-reranker.txt` exists. Scores are uncalibrated regression scores. |
| TurboVec `:8791` | `py -3.13 scripts/ingest/turbovec-sidecar.py --port=8791` | ok; dim 768, 2-bit, `indexed: 0`, backend python | Empty until `/build`; the index lives in sidecar memory only. `CHALLENGER_ONLY`. |

- **Two TurboVec variants exist.** This sidecar (768-d, 2-bit) is not the 128-d 4-bit MRL index described in the 2026-10-18 section. Operator view (2026-12-13): the 128-d setup was a quantization test. `scripts/atlas/turbovec-ae-quantized-benchmark-v1.py` builds its own in-process TurboVec 128-d and 64-d 4-bit indexes (read-only, CPU-only, `diagnosticOnly`) and uses `:8791` only for a roundtrip-latency check. No launcher for a persistent 128-d sidecar was found.
- **Svelte tree-sitter:** `packages/atlas-svelte-grammar/dist/linux-x64/tree-sitter-svelte-e36b60c.so` (Linux only; no Windows DLL). Root `sgconfig.yml` still parses `*.svelte` with the HTML grammar. ABI load check not run; WSL `Ubuntu` was stopped, and `:8095`/`:8098` are Docker containers, not WSL processes.
- Stop these by port, not by process name. The PID files in `.tmp/atlas/` came from Git Bash and may not be Windows PIDs.


