---
name: reference_llama_turboquant_copies
description: "Which llama.cpp TurboQuant copies exist on this machine, their lineage, commit and binary hashes. Use before choosing a llama-server build for Gemma 4."
metadata:
  node_type: memory
  type: reference
  originSessionId: 5ea688c7-589b-4858-862c-dd087eb78663
  modified: 2026-12-20T03:17:15.745Z
---

| Location | Upstream | Commit | Binary (size / SHA-256 first 16) |
|---|---|---|---|
| `deeds-web-app\llama-cpp-turboquant-gemma4` (repo, source only, gitignored by `llama*/`) | test1111 fork `llama-cpp-turboquant-gemma4` | e93b7c56f (2026-04-04), clean | none built here |
| `Desktop\llama-turboquant-gemma4` (built) | same fork, same commit | e93b7c56f | 8,416,768 B / 3dc2e454203f4458 |
| `Videos\llama-cpp-turboquant` (outside repo) | TheTom `llama-cpp-turboquant` | 8590cbff9 (2026-04-09), clean | 8,418,304 B / e4ac8cd47e9dbb5f |
| `Desktop\llama-server-cuda\llama-server.exe` | unknown (not checked) | n/a | 16,751,616 B / 4552b1215b0fe5db |
| `Desktop\llama.cpp` | upstream ggerganov | 7538246e (2025-04-08), 2 dirty | stock, not TurboQuant |

- Gemma 4 head sizes 256/512 need the test1111 fork; TheTom D=128 builds are noted as crashing or producing garbage on Gemma 4 (CLAUDE.md, legacy reference).
- The live `:8090` server's build is NOT verified. Check the running process before any archive or replacement.
- Related: [[project_session_2026-12-19_disk_and_llama_handoff]]
